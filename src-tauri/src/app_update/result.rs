//! A receipt is written before installation, and is shown only by the matching
//! new executable. An interrupted or rejected installation cannot report success.
use super::{cache_directory, issue, Result};
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf};
use tauri_plugin_updater::Update;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateResult {
    pub id: String,
    pub previous_version: String,
    pub version: String,
    pub notes: String,
}
fn path() -> Result<PathBuf> {
    Ok(cache_directory()?.join("pending-result.json"))
}
pub fn prepare(update: &Update) -> Result<()> {
    let result = UpdateResult {
        id: uuid::Uuid::new_v4().to_string(),
        previous_version: env!("CARGO_PKG_VERSION").into(),
        version: update.version.clone(),
        notes: update
            .body
            .clone()
            .unwrap_or_default()
            .chars()
            .take(16000)
            .collect(),
    };
    crate::app_settings::atomic_write(
        &path()?,
        &serde_json::to_vec(&result).map_err(|_| issue("无法保存更新结果。"))?,
    )
}
pub fn read() -> Result<Option<UpdateResult>> {
    if cfg!(debug_assertions) {
        return Ok(None);
    }
    let path = path()?;
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(issue("无法读取更新结果。")),
    };
    if bytes.len() > 128 * 1024 {
        return Err(issue("更新结果超出大小限制。"));
    }
    let result: UpdateResult =
        serde_json::from_slice(&bytes).map_err(|_| issue("更新结果格式无效。"))?;
    let current = semver::Version::parse(env!("CARGO_PKG_VERSION")).unwrap();
    let previous = semver::Version::parse(&result.previous_version)
        .map_err(|_| issue("更新结果版本无效。"))?;
    let target =
        semver::Version::parse(&result.version).map_err(|_| issue("更新结果版本无效。"))?;
    if current != target || current <= previous || uuid::Uuid::parse_str(&result.id).is_err() {
        return Ok(None);
    }
    Ok(Some(result))
}
pub fn acknowledge(id: &str) -> Result<()> {
    if read()?.is_some_and(|result| result.id == id) {
        fs::remove_file(path()?).map_err(|_| issue("无法保存已读状态，请重试。"))?;
    }
    Ok(())
}
pub fn clear_failed() {
    if let Ok(path) = path() {
        let _ = fs::remove_file(path);
    }
}

#[tauri::command]
pub fn app_update_result() -> Result<Option<UpdateResult>> {
    read()
}
#[tauri::command]
pub fn acknowledge_app_update(id: String) -> Result<()> {
    acknowledge(&id)
}
#[tauri::command]
pub fn open_app_release_notes() -> Result<()> {
    open_project_url(&format!("{REPOSITORY_URL}/releases"))
}
/// 反馈统一走仓库的 Issues，不再开邮件客户端：邮件里贴不了截图，也追不到进展。
const REPOSITORY_URL: &str = "https://github.com/chuYL666/MiHome-win";

/// 反馈页的模板：标题先标好是反馈，正文按现象、复现步骤、版本三段留好位置，
/// 用户不用对着空白页想该写什么。查询串按表单规则转义，中文不会把链接拼坏。
fn feedback_url() -> String {
    let title = "【问题反馈】";
    let body = "请在这里描述遇到的问题：\n\n1. 现象：\n2. 复现步骤：\n3. 设备型号与软件版本：\n";
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("title", title)
        .append_pair("body", body)
        .finish();
    format!("{REPOSITORY_URL}/issues/new?{query}")
}

#[tauri::command]
pub fn open_app_project(page: String) -> Result<()> {
    match page.as_str() {
        "github" | "star" => open_project_url(REPOSITORY_URL),
        // 新建 Issue 页，用户点一下就能写，不用先注册邮箱客户端。
        "feedback" => open_project_url(&feedback_url()),
        _ => Err(issue("无效的项目链接。")),
    }
}
fn open_project_url(url: &str) -> Result<()> {
    crate::platform_paths::open_browser(url).map_err(|_| issue("无法打开浏览器，请手动访问 GitHub 仓库。"))
}
