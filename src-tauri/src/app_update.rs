//! Public, signed application releases. No Xiaomi session or device data is sent.
use crate::{
    app_runtime::Runtime,
    error::{AppError, Result},
};
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

pub mod portable;
pub mod result;
const REPOSITORY: &str = "chuYL666/MiHome-win";
const MAX_PACKAGE: u64 = 256 * 1024 * 1024;
/// GitHub's asset CDN can stall for minutes in mainland China while the mirror
/// keeps serving. A source that stops sending data for this long is abandoned
/// in favour of the other mirror instead of leaving the user on a frozen bar.
const STALL: Duration = Duration::from_secs(10);
/// 检查更新先走码云镜像，最多等这么久；镜像失败或版本落后时立刻回退 GitHub 直链。
const MIRROR_FALLBACK_DELAY: Duration = Duration::from_secs(8);
/// 码云镜像：`downloads` 分支只放小清单 latest.json；安装包放在码云发行版附件，
/// 因为码云 raw 下载大文件会要求登录。清单里的包地址统一改写为发行版附件地址。
const GITEE_REPOSITORY: &str = "CHUYONGLIN/mihome-wins";
const GITEE_MIRROR_REF: &str = "downloads";
const GITEE_HOST: &str = "gitee.com";
const GITEE_RAW_HOST: &str = "raw.giteeusercontent.com";
const GITEE_CDN_HOST: &str = "foruda.gitee.com";
fn gitee_url(name: &str) -> String {
    format!("https://{GITEE_HOST}/{GITEE_REPOSITORY}/raw/{GITEE_MIRROR_REF}/{name}")
}
/// 码云 raw 对大文件要求登录，安装包必须走发行版附件（公开可匿名下载）。
fn gitee_release_url(version: &str, name: &str) -> String {
    format!("https://{GITEE_HOST}/{GITEE_REPOSITORY}/releases/download/v{version}/{name}")
}
fn gitee_asset(url: &url::Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some(GITEE_HOST)
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && url.query().is_none()
        && (url.path().starts_with(&format!(
            "/{GITEE_REPOSITORY}/raw/{GITEE_MIRROR_REF}/"
        )) || url
            .path()
            .starts_with(&format!("/{GITEE_REPOSITORY}/releases/download/")))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub revision: u64,
    pub state: &'static str,
    pub current_version: String,
    pub latest_version: Option<String>,
    /// 没有签名更新包时给出的官方下载地址，仍然只指向固定仓库。
    pub download_url: Option<String>,
    pub notes: Option<String>,
    pub checked_at: Option<String>,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    /// 当前实际使用的下载源：`码云` 或 `GitHub`，未开始下载时为空。
    pub source: Option<String>,
    /// 最近一次测得的下载速度（字节/秒），下载结束或失败后清空。
    pub speed: Option<u64>,
    pub message: String,
    pub package_kind: &'static str,
    pub supported: bool,
    pub can_install: bool,
    pub can_download: bool,
}
struct Ready {
    update: Update,
    bytes: Vec<u8>,
}
/// 新版本要么带签名清单可应用内更新，要么只提供官方下载包。
enum Discovery {
    Signed(Update),
    Release {
        version: String,
        notes: Option<String>,
        url: String,
    },
}
pub struct Updates {
    status: Mutex<Status>,
    candidate: Mutex<Option<Update>>,
    ready: Mutex<Option<Ready>>,
    operation: tokio::sync::Mutex<()>,
    client: reqwest::Client,
}
fn issue(message: &str) -> AppError {
    AppError::new("appUpdate", message, true)
}
fn package_kind() -> &'static str {
    if std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_owned()))
        .is_some_and(|p| {
            !p.join(".mijia-desktop-portable").exists() && p.join("uninstall.exe").is_file()
        })
    {
        "installer"
    } else {
        "portable"
    }
}
fn client() -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent(concat!("mijia-desktop/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(300))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let url = attempt.url();
            if attempt.previous().len() < 6
                && url.scheme() == "https"
                && matches!(
                    url.host_str(),
                    Some(
                        "github.com"
                            | "api.github.com"
                            | "release-assets.githubusercontent.com"
                            | "objects.githubusercontent.com"
                            | GITEE_HOST
                            | GITEE_RAW_HOST
                            | GITEE_CDN_HOST
                    )
                )
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|_| issue("无法初始化更新服务。"))
}
#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    #[serde(default)]
    body: Option<String>,
    assets: Vec<Asset>,
}
#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    size: u64,
}

fn release_asset(url: &url::Url, tag: &str, name: &str) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("github.com")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path() == format!("/{REPOSITORY}/releases/download/{tag}/{name}")
}
async fn json_get<T: serde::de::DeserializeOwned>(
    client: &reqwest::Client,
    url: &str,
) -> Result<T> {
    let mut response = client
        .get(url)
        .timeout(Duration::from_secs(25))
        .send()
        .await
        .map_err(|_| issue("无法连接更新服务，请检查网络后重试。"))?;
    if response.status() == reqwest::StatusCode::FORBIDDEN
        || response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS
    {
        return Err(issue("更新服务暂时限制请求，请稍后再试。"));
    }
    if !response.status().is_success() {
        return Err(issue("更新信息暂时不可用，请稍后重试。"));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| issue("更新信息读取失败，请重试。"))?
    {
        if bytes.len() + chunk.len() > 1024 * 1024 {
            return Err(issue("更新信息超出允许大小。"));
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| issue("更新信息格式无效。"))
}

impl Updates {
    pub fn install(app: &tauri::AppHandle) -> Result<()> {
        let supported =
            cfg!(all(target_os = "windows", target_arch = "x86_64")) && !cfg!(debug_assertions);
        let status = Status {
            revision: 0,
            state: "idle",
            current_version: env!("CARGO_PKG_VERSION").into(),
            latest_version: None,
            download_url: None,
            notes: None,
            checked_at: None,
            downloaded_bytes: 0,
            total_bytes: None,
            source: None,
            speed: None,
            message: if supported {
                "尚未检查更新"
            } else {
                "此运行环境暂不支持应用内更新"
            }
            .into(),
            package_kind: package_kind(),
            supported,
            can_install: false,
            can_download: false,
        };
        let updates = Arc::new(Self {
            status: Mutex::new(status),
            candidate: Mutex::new(None),
            ready: Mutex::new(None),
            operation: tokio::sync::Mutex::new(()),
            client: client()?,
        });
        app.manage(updates.clone());
        if let Some(message) = portable::previous_failure() {
            updates.change(app, |s| {
                s.state = "error";
                s.message = message;
            });
        }
        Ok(())
    }
    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }
    fn change(&self, app: &tauri::AppHandle, change: impl FnOnce(&mut Status)) {
        let mut status = self.status.lock().unwrap();
        change(&mut status);
        status.revision += 1;
        let _ = app.emit("desktop-update-state", &*status);
    }
    fn failed(&self, app: &tauri::AppHandle, error: &AppError) {
        self.change(app, |s| {
            s.state = "error";
            s.message = error.message.clone();
        });
    }
    fn update_target(&self) -> &'static str {
        if self.status().package_kind == "portable" {
            "windows-x86_64-portable"
        } else {
            "windows-x86_64"
        }
    }
    fn package_name(&self, remote: &semver::Version) -> String {
        format!(
            "MiHome-win-v{remote}-windows-x64-{}",
            if self.status().package_kind == "portable" {
                "portable.zip"
            } else {
                "setup.exe"
            }
        )
    }
    /// 码云清单优先：命中新版本直接返回；镜像确认当前是最新版时仍做一次
    /// 有超时的 GitHub 直链检查防止镜像滞后，但 GitHub 不通不再算检查失败。
    async fn gitee_discover(&self, app: &tauri::AppHandle) -> Result<Option<Discovery>> {
        let manifest: serde_json::Value = json_get(&self.client, &gitee_url("latest.json")).await?;
        let remote = semver::Version::parse(
            manifest["version"]
                .as_str()
                .ok_or_else(|| issue("更新信息缺少版本号。"))?
                .trim_start_matches('v'),
        )
        .map_err(|_| issue("发布版本号无效。"))?;
        let local = semver::Version::parse(env!("CARGO_PKG_VERSION")).unwrap();
        if remote < local {
            // 镜像落后于当前版本，需要继续回退 GitHub 检查。
            return Err(issue("镜像更新信息落后于当前版本。"));
        }
        if remote == local {
            return Ok(None);
        }
        self.change(app, |s| {
            s.latest_version = Some(remote.to_string());
            s.download_url = None;
        });
        let mut update = app
            .updater_builder()
            .target(self.update_target())
            .build()
            .map_err(|_| issue("更新配置无效。"))?
            .restore_update(manifest)
            .map_err(|_| issue("更新清单或签名信息无效。"))?
            .ok_or_else(|| issue("更新版本信息不一致。"))?;
        let name = self.package_name(&remote);
        let tag = format!("v{remote}");
        let announced = &update.download_url;
        let trusted = gitee_asset(announced) || release_asset(announced, &tag, &name);
        if update.version.trim_start_matches('v') != remote.to_string()
            || !trusted
            || !announced.path().ends_with(&name)
        {
            return Err(issue("更新包与当前版本或平台不匹配。"));
        }
        // 包地址统一改写成码云发行版附件；下载失败时 download_bytes 会回退 GitHub。
        update.download_url = url::Url::parse(&gitee_release_url(&remote.to_string(), &name))
            .map_err(|_| issue("更新地址无效。"))?;
        Ok(Some(Discovery::Signed(update)))
    }
    /// GitHub 发布里的签名清单直链：不经过 api.github.com，不受匿名 API
    /// 限流影响，作为镜像落后/失败后的首选检查方式。
    async fn github_manifest_discover(
        &self,
        app: &tauri::AppHandle,
    ) -> Result<Option<Discovery>> {
        let manifest: serde_json::Value = json_get(
            &self.client,
            &format!("https://github.com/{REPOSITORY}/releases/latest/download/latest.json"),
        )
        .await?;
        let remote = semver::Version::parse(
            manifest["version"]
                .as_str()
                .ok_or_else(|| issue("更新信息缺少版本号。"))?
                .trim_start_matches('v'),
        )
        .map_err(|_| issue("发布版本号无效。"))?;
        let local = semver::Version::parse(env!("CARGO_PKG_VERSION")).unwrap();
        self.change(app, |s| {
            s.latest_version = Some(remote.to_string());
            s.download_url = None;
        });
        if remote <= local {
            return Ok(None);
        }
        let update = app
            .updater_builder()
            .target(self.update_target())
            .build()
            .map_err(|_| issue("更新配置无效。"))?
            .restore_update(manifest)
            .map_err(|_| issue("更新清单或签名信息无效。"))?
            .ok_or_else(|| issue("更新版本信息不一致。"))?;
        let name = self.package_name(&remote);
        let tag = format!("v{remote}");
        if update.version.trim_start_matches('v') != remote.to_string()
            || !release_asset(&update.download_url, &tag, &name)
        {
            return Err(issue("更新包与当前版本或平台不匹配。"));
        }
        Ok(Some(Discovery::Signed(update)))
    }
    async fn github_api_discover(
        &self,
        app: &tauri::AppHandle,
    ) -> Result<Option<Discovery>> {
        let release: Release = json_get(
            &self.client,
            &format!("https://api.github.com/repos/{REPOSITORY}/releases/latest"),
        )
        .await?;
        let remote = semver::Version::parse(release.tag_name.trim_start_matches('v'))
            .map_err(|_| issue("发布版本号无效。"))?;
        let local = semver::Version::parse(env!("CARGO_PKG_VERSION")).unwrap();
        if release.draft || release.prerelease || !remote.pre.is_empty() {
            return Err(issue("没有可用的稳定版更新信息。"));
        }
        self.change(app, |s| {
            s.latest_version = Some(remote.to_string());
            s.download_url = None;
        });
        if remote <= local {
            return Ok(None);
        }
        let tag = format!("v{remote}");
        if release.tag_name != tag {
            return Err(issue("更新标签与版本号不一致。"));
        }
        if let Some(update) = self.signed_update(app, &release, &remote).await? {
            return Ok(Some(Discovery::Signed(update)));
        }
        // 发布里没有签名清单时，仍然提示有新版本，并给出固定仓库的下载地址。
        let url = self.release_download(&release, &remote)?;
        Ok(Some(Discovery::Release {
            version: remote.to_string(),
            notes: release.body.clone(),
            url,
        }))
    }
    async fn discover(&self, app: &tauri::AppHandle) -> Result<Option<Discovery>> {
        // 检查顺序：码云镜像 → GitHub 发布直链 → GitHub API。
        // 码云返回错误、超时或版本落后时继续 GitHub；码云确认当前已是最新版时，
        // GitHub 只做有超时保护的最佳努力，不能把“已是最新”变成检查失败。
        match tokio::time::timeout(MIRROR_FALLBACK_DELAY, self.gitee_discover(app)).await {
            Ok(Ok(Some(found))) => return Ok(Some(found)),
            Ok(Ok(None)) => {
                if let Ok(Ok(Some(found))) = tokio::time::timeout(
                    MIRROR_FALLBACK_DELAY,
                    self.github_manifest_discover(app),
                )
                .await
                {
                    return Ok(Some(found));
                }
                return Ok(None);
            }
            Ok(Err(_)) | Err(_) => {}
        }
        if let Ok(found) = self.github_manifest_discover(app).await {
            return Ok(found);
        }
        self.github_api_discover(app).await
    }
    async fn signed_update(
        &self,
        app: &tauri::AppHandle,
        release: &Release,
        remote: &semver::Version,
    ) -> Result<Option<Update>> {
        let tag = format!("v{remote}");
        let Some(metadata) = release
            .assets
            .iter()
            .find(|a| a.name == "latest.json" && a.size <= 1024 * 1024)
        else {
            return Ok(None);
        };
        let manifest_url =
            url::Url::parse(&metadata.browser_download_url).map_err(|_| issue("更新地址无效。"))?;
        if !release_asset(&manifest_url, &tag, "latest.json") {
            return Err(issue("更新信息来源不可信。"));
        }
        let manifest: serde_json::Value = json_get(&self.client, manifest_url.as_str()).await?;
        let update = app
            .updater_builder()
            .target(self.update_target())
            .build()
            .map_err(|_| issue("更新配置无效。"))?
            .restore_update(manifest)
            .map_err(|_| issue("更新清单或签名信息无效。"))?
            .ok_or_else(|| issue("更新版本信息不一致。"))?;
        let name = self.package_name(remote);
        if update.version.trim_start_matches('v') != remote.to_string()
            || !release_asset(&update.download_url, &tag, &name)
            || !release.assets.iter().any(|a| {
                a.name == name
                    && a.size > 0
                    && a.size <= MAX_PACKAGE
                    && a.browser_download_url == update.download_url.as_str()
            })
        {
            return Err(issue("更新包与当前版本或平台不匹配。"));
        }
        Ok(Some(update))
    }
    /// 便携包与安装包的发布命名可能变化，只接受同一发布下、体积合规的附件。
    fn release_download(&self, release: &Release, remote: &semver::Version) -> Result<String> {
        let tag = format!("v{remote}");
        let suffix = if self.status().package_kind == "portable" {
            "portable.zip"
        } else {
            "setup.exe"
        };
        for asset in &release.assets {
            if asset.name.len() > 200
                || asset.size == 0
                || asset.size > MAX_PACKAGE
                || !asset.name.ends_with(suffix)
            {
                continue;
            }
            let Ok(url) = url::Url::parse(&asset.browser_download_url) else {
                continue;
            };
            if release_asset(&url, &tag, &asset.name) {
                return Ok(url.to_string());
            }
        }
        Err(issue("发现新版本，但发布中没有可下载的安装包。"))
    }
    pub async fn check(&self, app: &tauri::AppHandle) -> Result<Status> {
        let Ok(_guard) = self.operation.try_lock() else {
            return Ok(self.status());
        };
        if !self.status().supported {
            return Err(issue("此运行环境暂不支持应用内更新。"));
        }
        if self.ready.lock().unwrap().is_some() {
            return Ok(self.status());
        }
        self.change(app, |s| {
            s.state = "checking";
            s.message = "正在检查更新…".into();
            s.downloaded_bytes = 0;
            s.total_bytes = None;
            s.source = None;
            s.speed = None;
            s.can_download = false;
            s.latest_version = None;
            s.notes = None;
        });
        *self.candidate.lock().unwrap() = None;
        let found = match self.discover(app).await {
            Ok(found) => found,
            Err(error) => {
                self.failed(app, &error);
                return Err(error);
            }
        };
        self.change(app, |s| {
            s.checked_at = Some(chrono::Utc::now().to_rfc3339());
            s.download_url = None;
            match &found {
                Some(Discovery::Signed(update)) => {
                    s.state = "available";
                    s.can_download = true;
                    s.notes = update.body.clone().map(|v| v.chars().take(16000).collect());
                    s.message = format!("发现新版本 {}", update.version);
                }
                Some(Discovery::Release {
                    version,
                    notes,
                    url,
                }) => {
                    s.state = "available";
                    s.can_download = false;
                    s.can_install = false;
                    s.download_url = Some(url.clone());
                    s.notes = notes
                        .clone()
                        .map(|v| v.chars().take(16000).collect::<String>());
                    s.message = format!("发现新版本 {version}，可前往下载页更新");
                }
                None => {
                    s.state = "current";
                    s.notes = None;
                    s.message = "当前已是最新版本".into();
                }
            }
        });
        let candidate = match found {
            Some(Discovery::Signed(update)) => Some(update),
            _ => None,
        };
        *self.candidate.lock().unwrap() = candidate;
        Ok(self.status())
    }
    pub async fn download(&self, app: &tauri::AppHandle) -> Result<Status> {
        let Ok(_guard) = self.operation.try_lock() else {
            return Ok(self.status());
        };
        if self.ready.lock().unwrap().is_some() {
            return Ok(self.status());
        }
        let update = self
            .candidate
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| issue("请先检查更新。"))?;
        self.change(app, |s| {
            s.state = "downloading";
            s.downloaded_bytes = 0;
            s.total_bytes = None;
            s.source = None;
            s.speed = None;
            s.message = "正在下载更新…".into();
        });
        let result = self.download_bytes(app, &update).await;
        match result {
            Ok(bytes) => {
                *self.ready.lock().unwrap() = Some(Ready { update, bytes });
                self.change(app, |s| {
                    s.state = "ready";
                    s.can_install = true;
                    s.can_download = false;
                    s.message = "下载完成，正在准备安装…".into();
                });
                Ok(self.status())
            }
            Err(error) => {
                self.failed(app, &error);
                Err(error)
            }
        }
    }
    /// 主源加备用镜像。两个地址都由同一个发布包名推导，签名覆盖的是同一份
    /// 字节，所以换源后仍然可以用原来的清单校验。
    fn package_sources(&self, update: &Update) -> Vec<(&'static str, url::Url)> {
        let url = &update.download_url;
        let name = url.path().rsplit('/').next().unwrap_or_default().to_string();
        let version = update.version.trim_start_matches('v');
        let github = format!("https://github.com/{REPOSITORY}/releases/download/v{version}/{name}");
        let ordered: Vec<(&'static str, String)> = if gitee_asset(url) {
            vec![("码云", url.to_string()), ("GitHub", github)]
        } else {
            vec![
                ("GitHub", url.to_string()),
                ("码云", gitee_release_url(version, &name)),
            ]
        };
        let mut sources = Vec::new();
        for (label, raw) in ordered {
            if let Ok(parsed) = url::Url::parse(&raw) {
                if !sources.iter().any(|(_, existing): &(&str, url::Url)| existing == &parsed) {
                    sources.push((label, parsed));
                }
            }
        }
        sources
    }
    async fn download_bytes(&self, app: &tauri::AppHandle, update: &Update) -> Result<Vec<u8>> {
        let sources = self.package_sources(update);
        let mut failure = None;
        for (index, (label, url)) in sources.iter().enumerate() {
            if index > 0 {
                let previous = sources[index - 1].0;
                let message = format!("{previous}下载受阻，已自动切换{label}继续…");
                self.change(app, |s| {
                    s.downloaded_bytes = 0;
                    s.total_bytes = None;
                    s.speed = None;
                    s.message = message;
                });
            }
            match self.fetch_package(app, url, label).await {
                Ok(bytes) if update.verify(&bytes).is_ok() => return Ok(bytes),
                Ok(_) => {
                    failure.get_or_insert_with(|| issue("更新包签名校验失败，已阻止安装。"));
                }
                Err(error) => {
                    failure.get_or_insert(error);
                }
            }
        }
        self.change(app, |s| {
            s.speed = None;
            s.source = None;
        });
        Err(failure.unwrap_or_else(|| issue("更新包下载失败，请检查网络后重试。")))
    }
    /// 只读一个源：连续 [`STALL`] 秒收不到数据就放弃，让调用方换镜像；期间
    /// 每 250 毫秒上报已下载字节与平滑后的速度。
    async fn fetch_package(
        &self,
        app: &tauri::AppHandle,
        url: &url::Url,
        label: &'static str,
    ) -> Result<Vec<u8>> {
        self.change(app, |s| s.source = Some(label.to_string()));
        let mut response = self
            .client
            .get(url.clone())
            .send()
            .await
            .map_err(|_| issue("更新下载失败，请检查网络后重试。"))?;
        if !response.status().is_success() {
            return Err(issue("更新包暂时无法下载。"));
        }
        let total = response.content_length();
        if total.is_some_and(|n| n > MAX_PACKAGE) {
            return Err(issue("更新包超过允许大小。"));
        }
        self.change(app, |s| s.total_bytes = total);
        let mut bytes: Vec<u8> = Vec::with_capacity(total.unwrap_or_default() as usize);
        let mut emitted = Instant::now();
        let mut window = Instant::now();
        let mut mark = 0u64;
        let mut speed = 0f64;
        loop {
            let chunk = match tokio::time::timeout(STALL, response.chunk()).await {
                Ok(Ok(Some(chunk))) => chunk,
                Ok(Ok(None)) => break,
                Ok(Err(_)) => return Err(issue("更新下载中断，请重试。")),
                Err(_) => return Err(issue("下载源超过 10 秒没有数据。")),
            };
            if bytes.len() as u64 + chunk.len() as u64 > MAX_PACKAGE {
                return Err(issue("更新包超过允许大小。"));
            }
            bytes.extend_from_slice(&chunk);
            if emitted.elapsed() >= Duration::from_millis(250) {
                let elapsed = window.elapsed().as_secs_f64().max(0.001);
                let sample = (bytes.len() as u64 - mark) as f64 / elapsed;
                speed = if speed <= 0.0 {
                    sample
                } else {
                    speed * 0.6 + sample * 0.4
                };
                let downloaded = bytes.len() as u64;
                let reported = speed.round() as u64;
                self.change(app, |s| {
                    s.downloaded_bytes = downloaded;
                    s.speed = Some(reported);
                });
                emitted = Instant::now();
                window = Instant::now();
                mark = downloaded;
            }
        }
        self.change(app, |s| {
            s.downloaded_bytes = bytes.len() as u64;
            s.speed = None;
        });
        Ok(bytes)
    }
    pub fn ready(&self) -> bool {
        self.ready.lock().unwrap().is_some()
    }
    pub fn apply(&self, app: &tauri::AppHandle, restart: bool) -> Result<bool> {
        let Ok(_guard) = self.operation.try_lock() else {
            return Err(issue("更新任务仍在进行，请稍后再试。"));
        };
        let Some(ready) = self.ready.lock().unwrap().take() else {
            return Ok(false);
        };
        if let Err(error) = result::prepare(&ready.update) {
            *self.ready.lock().unwrap() = Some(ready);
            self.failed(app, &error);
            return Err(error);
        }
        self.change(app, |s| {
            s.state = "installing";
            s.message = "正在静默安装，即将重启…".into();
        });
        let result = if self.status().package_kind == "portable" {
            portable::launch(&ready.update, &ready.bytes, restart)
        } else {
            ready
                .update
                .clone()
                .restart_after_install(restart)
                .install(&ready.bytes)
                .map_err(|_| issue("更新安装未启动，请重试。"))
        };
        if let Err(error) = result {
            result::clear_failed();
            *self.ready.lock().unwrap() = Some(ready);
            self.failed(app, &error);
            return Err(error);
        }
        Ok(true)
    }
}
pub fn cache_directory() -> Result<PathBuf> {
    Ok(crate::app_settings::directory()?.join("updates"))
}

#[tauri::command]
pub fn app_update_status(app: tauri::AppHandle) -> Status {
    app.state::<Arc<Updates>>().status()
}
#[tauri::command]
pub async fn check_app_update(app: tauri::AppHandle) -> Result<Status> {
    app.state::<Arc<Updates>>().check(&app).await
}
#[tauri::command]
pub async fn start_app_update(app: tauri::AppHandle) -> Result<Status> {
    let status = app.state::<Arc<Updates>>().download(&app).await?;
    if app.state::<Arc<Updates>>().ready() {
        Runtime::quit_for_update(&app);
    }
    Ok(status)
}

/// 只接受本仓库 GitHub 发布附件或码云发行版附件，避免把任意链接交给浏览器。
#[tauri::command]
pub fn open_app_download(url: String) -> Result<()> {
    let parsed = url::Url::parse(&url).map_err(|_| issue("下载地址无效。"))?;
    let github = parsed.scheme() == "https"
        && parsed.host_str() == Some("github.com")
        && parsed.username().is_empty()
        && parsed.password().is_none()
        && parsed.query().is_none()
        && parsed.fragment().is_none()
        && parsed
            .path()
            .starts_with(&format!("/{REPOSITORY}/releases/download/"));
    if !github && !gitee_asset(&parsed) {
        return Err(issue("下载地址无效。"));
    }
    crate::platform_paths::open_browser(&url).map_err(|_| issue("无法打开下载页。"))
}
