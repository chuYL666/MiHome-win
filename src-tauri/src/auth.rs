use crate::{
    error::{AppError, Result},
    models::{epoch_secs, id, QrView, SessionView},
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use reqwest::{cookie::Jar, Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{ops::Deref, sync::{Arc, atomic::{AtomicBool, Ordering}}, time::Duration};
use tokio::sync::Mutex;
use zeroize::{Zeroize, Zeroizing};
pub const USER_AGENT: &str =
    "Android-7.1.1-1.0.0-ONEPLUS A3010-136-22a7a2 APP/xiaomi.smarthome APPV/11.9.623";
const CREDENTIAL_SERVICE: &str = "io.mijiadesktop.client.session.v1";
const CREDENTIAL_ACCOUNT: &str = "active";
const AUTH_RESPONSE_LIMIT: usize = 1_000_000;
const QR_IMAGE_LIMIT: usize = 2_000_000;

// Intentionally no Debug: these fields must never reach logs, errors or the frontend.
#[derive(Serialize, Deserialize, schemars::JsonSchema)]
pub struct Credentials {
    pub user_id: String,
    pub security: String,
    pub service_token: String,
    pub region: String,
    pub device_id: String,
    pub service_id: String,
    pub c_user_id: String,
}
impl Drop for Credentials {
    fn drop(&mut self) {
        self.user_id.zeroize();
        self.security.zeroize();
        self.service_token.zeroize();
        self.device_id.zeroize();
        self.c_user_id.zeroize();
    }
}
impl Credentials {
    pub(crate) fn copy_secret(&self) -> Self {
        Self {user_id:self.user_id.clone(),security:self.security.clone(),service_token:self.service_token.clone(),region:self.region.clone(),device_id:self.device_id.clone(),service_id:self.service_id.clone(),c_user_id:self.c_user_id.clone()}
    }
    pub fn view(&self) -> SessionView {
        SessionView {
            logged_in: true,
            user_id: Some(self.user_id.clone()),
            region: self.region.clone(),
        }
    }
    pub(crate) fn validate(&self) -> Result<()> {
        validate_region(&self.region)?;
        if self.user_id.is_empty()
            || !self.user_id.bytes().all(|b| b.is_ascii_digit())
            || self.service_token.is_empty()
            || self.device_id.is_empty()
            || !["mijia", "xiaomiio"].contains(&self.service_id.as_str())
            || !cookie_value(&self.service_token)
            || !cookie_value(&self.c_user_id)
            || !cookie_value(&self.device_id)
            || !matches!(B64.decode(&self.security).map(Zeroizing::new), Ok(v) if !v.is_empty())
        {
            return Err(AppError::auth());
        }
        Ok(())
    }
}

fn cookie_value(value: &str) -> bool {
    value
        .bytes()
        .all(|b| b.is_ascii_graphic() && !matches!(b, b'"' | b',' | b';' | b'\\'))
}

pub fn validate_region(region: &str) -> Result<()> {
    if ["cn", "de", "us", "ru", "tw", "sg", "in", "i2"].contains(&region) {
        Ok(())
    } else {
        Err(AppError::invalid("不支持的云服务地区。"))
    }
}

/// The application store uses a fixed target in the current operating-system user's secure store.
/// Verification stores have a separate, UUID-qualified target and cannot select it.
pub struct CredentialStore {
    entry: keyring::Entry,
}
impl CredentialStore {
    fn production() -> Result<Self> {
        Self::open(CREDENTIAL_SERVICE)
    }
    pub fn for_verification(id: uuid::Uuid) -> Result<Self> {
        Self::open(&format!("{CREDENTIAL_SERVICE}.verification.{id}"))
    }
    fn open(service: &str) -> Result<Self> {
        Ok(Self {
            entry: keyring::Entry::new(service, CREDENTIAL_ACCOUNT)
                .map_err(|_| AppError::new("credentialStore", "无法打开 系统凭据存储。", false))?,
        })
    }
    pub fn load(&self) -> Result<Option<Credentials>> {
        match self.entry.get_password() {
            Ok(raw) => {
                let raw = Zeroizing::new(raw);
                let parsed = serde_json::from_str::<Credentials>(&raw);
                let credentials = parsed.map_err(|_| {
                    AppError::new(
                        "credentialStore",
                        "保存的会话损坏，请退出登录后重新扫码。",
                        false,
                    )
                })?;
                credentials.validate()?;
                Ok(Some(credentials))
            }
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(AppError::new(
                "credentialStore",
                "读取 系统凭据存储失败。",
                false,
            )),
        }
    }
    pub fn save(&self, credentials: &Credentials) -> Result<()> {
        credentials.validate()?;
        let raw =
            Zeroizing::new(serde_json::to_string(credentials).map_err(|_| AppError::protocol())?);
        self.entry
            .set_password(&raw)
            .map_err(|_| AppError::new("credentialStore", "保存会话到 系统凭据存储失败。", false))
    }
    pub fn delete(&self) -> Result<()> {
        match self.entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(AppError::new(
                "credentialStore",
                "删除 Windows 保存的会话失败，请重试退出登录。",
                true,
            )),
        }
    }
}
pub fn load() -> Result<Option<Credentials>> {
    CredentialStore::production()?.load()
}
pub fn save(credentials: &Credentials) -> Result<()> {
    CredentialStore::production()?.save(credentials)
}
pub fn delete() -> Result<()> {
    CredentialStore::production()?.delete()
}

fn allowed_auth_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none_or(|p| p == 443)
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            host == "xiaomi.com"
                || host.ends_with(".xiaomi.com")
                || host == "mi.com"
                || host.ends_with(".mi.com")
                || host == "mijia.tech"
                || host.ends_with(".mijia.tech")
        })
}
fn auth_url(raw: &str) -> Result<Url> {
    let url = Url::parse(raw).map_err(|_| AppError::protocol())?;
    if allowed_auth_url(&url) {
        Ok(url)
    } else {
        Err(AppError::protocol())
    }
}
pub fn json_body(text: &str) -> Result<Value> {
    serde_json::from_str(
        text.trim()
            .strip_prefix("&&&START&&&")
            .unwrap_or(text.trim()),
    )
    .map_err(|_| AppError::protocol())
}

// The account response may contain passToken. Only account_sso may retain it in
// the OS credential store. It is never part of the active-session or UI DTO.
// Clear all JSON string values as well as the response buffer on every return path.
struct LoginResponse(Value);
impl Deref for LoginResponse {
    type Target = Value;
    fn deref(&self) -> &Value {
        &self.0
    }
}
impl Drop for LoginResponse {
    fn drop(&mut self) {
        fn clear(value: &mut Value) {
            match value {
                Value::String(text) => text.zeroize(),
                Value::Array(values) => values.iter_mut().for_each(clear),
                Value::Object(values) => values.values_mut().for_each(clear),
                _ => (),
            }
        }
        clear(&mut self.0);
    }
}
async fn bounded_bytes(
    mut response: reqwest::Response,
    limit: usize,
) -> Result<Zeroizing<Vec<u8>>> {
    if response.content_length().is_some_and(|n| n > limit as u64) {
        return Err(AppError::protocol());
    }
    let mut bytes = Zeroizing::new(Vec::new());
    while let Some(chunk) = response.chunk().await.map_err(AppError::network)? {
        if bytes.len().saturating_add(chunk.len()) > limit {
            return Err(AppError::protocol());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}
async fn login_response(response: reqwest::Response) -> Result<LoginResponse> {
    let bytes = bounded_bytes(response, AUTH_RESPONSE_LIMIT).await?;
    let text = std::str::from_utf8(&bytes).map_err(|_| AppError::protocol())?;
    Ok(LoginResponse(json_body(text)?))
}
fn successful_code(data: &Value) -> Result<()> {
    match data["code"].as_i64() {
        Some(0) => Ok(()),
        Some(_) => Err(AppError::new(
            "loginVerification",
            "请在手机上完成小米账号确认或验证，然后刷新二维码重试。",
            true,
        )),
        None => Err(AppError::protocol()),
    }
}
fn login_security_status(data: &Value) -> Result<()> {
    let status = match data.get("securityStatus") {
        None => 0,
        Some(Value::Number(number)) => number.as_i64().ok_or_else(AppError::protocol)?,
        Some(Value::String(text)) => text.parse::<i64>().map_err(|_| AppError::protocol())?,
        Some(_) => return Err(AppError::protocol()),
    };
    if status != 0 {
        return Err(AppError::new(
            "loginVerification",
            "小米账号要求额外验证，请在手机上完成后重新扫码。",
            false,
        ));
    }
    Ok(())
}
fn login_ready(data: &Value) -> Result<bool> {
    successful_code(data)?;
    login_security_status(data)?;
    // Some gateways return an empty/null location while the phone is still
    // confirming. Only a usable redirect URL means the scan completed.
    Ok(data["location"].as_str().is_some_and(|value| !value.is_empty()))
}
fn sso_login_ready(data: &Value) -> Result<()> {
    login_security_status(data)?;
    // Unknown business refusals do not prove the account credential expired.
    if data["code"].as_i64()!=Some(0) {
        return Err(AppError::new("assistantAuthorizationRequired","助手连接暂未被小米服务接受，请重试。",true));
    }
    if data["location"].as_str().is_none_or(|s|s.is_empty()) {
        return Err(AppError::new("assistantSsoVerificationRequired","请重新验证当前小米账号。",false));
    }
    Ok(())
}
fn poll_timeout(expires_at: u64, now: u64) -> Option<Duration> {
    // 小米的扫码长轮询是一次性的：连接被本地提前断开后，再用同一个 lp 地址请求会直接返回 403。
    // 所以必须让单次长轮询一直挂到结果或二维码过期，不能按
    // 固定的短超时断开再重试。这是扫码确认后看不到登录结果的根因。
    let remaining = expires_at.saturating_sub(now);
    (remaining > 0).then(|| Duration::from_secs(remaining))
}

/// Random lowercase hex, matching the dynamic Android UA used by MiHomeHub's
/// QR login flow. Uses UUID v4 bytes to avoid extra RNG plumbing.
fn random_hex(len: usize) -> String {
    let mut value = String::new();
    while value.len() < len {
        value.push_str(&uuid::Uuid::new_v4().simple().to_string());
    }
    value.truncate(len);
    value
}
fn qr_user_agent(pass_o: &str) -> String {
    format!(
        "Android-15-11.0.701-Xiaomi-23046RP50C-OS2.0-{}-CN-{}-{}-SmartHome-MI_APP_STORE-{}|{}|{}-64",
        random_hex(40),
        random_hex(32),
        random_hex(32),
        random_hex(40),
        random_hex(40),
        pass_o
    )
}

pub struct LoginAttempt {
    pub id: String,
    pub expires_at: u64,
    pub region: String,
    client: Client,
    polling_url: Url,
    device_id: String,
    pass_o: String,
    user_agent: String,
    service_id: String,
    /// The long-polling ticket is single-use. Once it has returned a result we
    /// must never poll it again; otherwise a transient STS failure leaves the
    /// UI stuck forever on a consumed ticket.
    lp_consumed: AtomicBool,
    pub poll_lock: Mutex<()>,
}

pub enum PollResult {
    Pending,
    Expired,
    Success(Credentials, Option<Zeroizing<String>>),
}
// A distinct SID credential. It cannot be loaded as the active MIoT session.
#[derive(Serialize, Deserialize)]
pub struct OAuthCredentials {
    pub user_id: String,
    pub service_token: String,
}
impl Drop for OAuthCredentials {
    fn drop(&mut self) { self.service_token.zeroize(); }
}
/// A read-only session for the account's own health records. Body scales are
/// Bluetooth devices, so their measurements live in the health service rather
/// than in any MIoT property.
#[derive(Serialize, Deserialize, schemars::JsonSchema)]
pub struct HealthCredentials {
    pub user_id: String,
    pub security: String,
    pub service_token: String,
    pub c_user_id: String,
}
impl Drop for HealthCredentials {
    fn drop(&mut self) {
        self.security.zeroize();
        self.service_token.zeroize();
        self.c_user_id.zeroize();
    }
}
impl HealthCredentials {
    pub(crate) fn valid(&self) -> bool {
        !self.user_id.is_empty()
            && self.user_id.bytes().all(|b| b.is_ascii_digit())
            && cookie_value(&self.service_token)
            && cookie_value(&self.c_user_id)
            && matches!(B64.decode(&self.security), Ok(v) if !v.is_empty())
    }
}
pub enum OAuthPollResult { Pending, Expired, Success(OAuthCredentials) }
fn match_oauth_user(expected:&str,received:&str)->Result<()> {if expected.is_empty()||expected!=received{Err(AppError::new("assistantAccountMismatch","请使用与当前米家登录相同的小米账号扫码。",false))}else{Ok(())}}

fn login_pass_token(data:&Value,supported:bool)->Option<Zeroizing<String>>{
    supported.then(||data["passToken"].as_str()).flatten().filter(|v|!v.is_empty()&&v.len()<=32768&&cookie_value(v)).map(|v|Zeroizing::new(v.to_owned()))
}
impl LoginAttempt {
    pub async fn start(region: &str) -> Result<(Self, QrView)> {
        Self::start_sid(region, if region == "cn" { "mijia" } else { "xiaomiio" }).await
    }
    pub async fn start_oauth() -> Result<(Self, QrView)> {
        Self::start_sid("cn", "oauth2.0").await
    }
    async fn start_sid(region: &str, service_id: &str) -> Result<(Self, QrView)> {
        validate_region(region)?;
        let jar = Arc::new(Jar::default());
        let device_id = uuid::Uuid::new_v4().simple().to_string();
        let pass_o = random_hex(16);
        let base = Url::parse("https://account.xiaomi.com").unwrap();
        jar.add_cookie_str(
            &format!("deviceId={device_id}; Path=/; Secure"),
            &base,
        );
        if service_id == "mijia" {
            jar.add_cookie_str(&format!("pass_o={pass_o}; Path=/; Secure"), &base);
            jar.add_cookie_str("uLocale=zh_CN; Path=/; Secure", &base);
        }
        let user_agent = if service_id == "mijia" {
            qr_user_agent(&pass_o)
        } else if service_id == "oauth2.0" {
            crate::cloud_assistant::protocol::USER_AGENT.to_owned()
        } else {
            USER_AGENT.to_owned()
        };
        let client = Client::builder()
            .user_agent(user_agent.clone())
            .cookie_provider(jar.clone())
            .connect_timeout(Duration::from_secs(15))
            // Long-polling requests override this with the QR remaining time;
            // ordinary login requests set their own shorter timeout below.
            .timeout(Duration::from_secs(330))
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if attempt.previous().len() > 8 || !allowed_auth_url(attempt.url()) {
                    attempt.stop()
                } else {
                    attempt.follow()
                }
            }))
            .build()
            .map_err(AppError::network)?;
        let mut query: Vec<(String, String)> = vec![("sid".into(), service_id.to_owned())];
        if service_id == "mijia" {
            // Mirror MiHomeHub's QR login entry: first load serviceLogin so the
            // loginUrl request carries the exact qs/callback/_sign parameters
            // Xiaomi expects, instead of a bare sid.
            let page = client
                .get("https://account.xiaomi.com/pass/serviceLogin")
                .query(&[("_json", "true"), ("sid", "mijia"), ("_locale", "zh_CN")])
                .timeout(Duration::from_secs(25))
                .send()
                .await
                .map_err(AppError::network)?;
            if !page.status().is_success() {
                return Err(AppError::new("login", "无法获取扫码登录入口，请稍后重试。", true));
            }
            let page = login_response(page).await?;
            let location = auth_url(page["location"].as_str().ok_or_else(AppError::protocol)?)?;
            query = location
                .query_pairs()
                .filter(|(key, _)| !matches!(key.as_ref(), "theme" | "bizDeviceType"))
                .map(|(key, value)| (key.into_owned(), value.into_owned()))
                .collect();
            query.extend([
                ("theme".into(), String::new()),
                ("bizDeviceType".into(), String::new()),
                ("_hasLogo".into(), "false".into()),
                ("_qrsize".into(), "240".into()),
                ("_dc".into(), (epoch_secs() * 1000).to_string()),
            ]);
        } else if service_id=="oauth2.0" {query.extend([("_json".into(),"true".into()),("_hasLogo".into(),"true".into()),("_locale".into(),"zh_CN".into()),("deviceId".into(),device_id.clone())]);}
        if service_id == "xiaomiio" {
            query.extend([
                ("_qrsize".into(), "480".to_owned()),
                ("qs".into(), "%3Fsid%3Dxiaomiio%26_json%3Dtrue".to_owned()),
                ("callback".into(), "https://sts.api.io.mi.com/sts".to_owned()),
                ("_hasLogo".into(), "false".to_owned()),
                ("serviceParam".into(), String::new()),
                ("_locale".into(), "zh_CN".to_owned()),
                ("_dc".into(), (epoch_secs() * 1000).to_string()),
            ]);
        }
        let issued_at = epoch_secs();
        let response = client
            .get("https://account.xiaomi.com/longPolling/loginUrl")
            .query(&query)
            .timeout(Duration::from_secs(30))
            .send()
            .await
            .map_err(AppError::network)?;
        if !response.status().is_success() {
            return Err(AppError::new(
                "login",
                "无法获取扫码登录入口，请稍后重试。",
                true,
            ));
        }
        let data = login_response(response).await?;
        successful_code(&data)?;
        let qr_url = auth_url(data["qr"].as_str().ok_or_else(AppError::protocol)?)?;
        let polling_url = auth_url(data["lp"].as_str().ok_or_else(AppError::protocol)?)?;
        let image = client.get(qr_url).timeout(Duration::from_secs(25)).send().await.map_err(AppError::network)?;
        if !image.status().is_success() {
            return Err(AppError::new("login", "二维码加载失败。", true));
        }
        let mime = image
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|x| x.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .to_owned();
        if !["image/png", "image/jpeg", "image/gif", "image/webp"].contains(&mime.as_str()) {
            return Err(AppError::protocol());
        }
        let bytes = bounded_bytes(image, QR_IMAGE_LIMIT).await?;
        let expires_at = issued_at.saturating_add(data["timeout"].as_u64().unwrap_or(180).min(600));
        if epoch_secs() >= expires_at {
            return Err(AppError::new("login", "二维码已过期，请重新获取。", true));
        }
        let attempt = Self {
            id: uuid::Uuid::new_v4().to_string(),
            expires_at,
            region: region.into(),
            client,
            polling_url,
            device_id,
            pass_o,
            user_agent,
            service_id: service_id.into(),
            lp_consumed: AtomicBool::new(false),
            poll_lock: Mutex::new(()),
        };
        let view = QrView {
            attempt_id: attempt.id.clone(),
            qr_data_url: format!("data:{mime};base64,{}", B64.encode(bytes.as_slice())),
            expires_at,
        };
        Ok((attempt, view))
    }

    pub async fn poll(&self) -> Result<PollResult> {
        if self.lp_consumed.load(Ordering::Acquire) {
            return Err(AppError::new(
                "loginExchange",
                "已在手机上确认，但上一次获取米家登录凭据未完成，请刷新二维码重试。",
                false,
            ));
        }
        let Some(timeout) = poll_timeout(self.expires_at, epoch_secs()) else {
            return Ok(PollResult::Expired);
        };
        let response = match self
            .client
            .get(self.polling_url.clone())
            .timeout(timeout)
            .send()
            .await
        {
            Ok(r) => r,
            Err(error) if error.is_timeout() => {
                return Ok(if epoch_secs() >= self.expires_at {
                    PollResult::Expired
                } else {
                    PollResult::Pending
                })
            }
            // 长轮询等待扫码期间，网关会主动断开空闲连接（reset / 503）。只要二维码
            // 还没过期就继续等，一次断连不能当成登录失败并取消二维码。
            Err(_) => {
                return Ok(if epoch_secs() >= self.expires_at {
                    PollResult::Expired
                } else {
                    PollResult::Pending
                })
            }
        };
        if !response.status().is_success() {
            // 小米长轮询网关等不到扫码时会返回 503（空 body），属于正常的等待状态。
            return Ok(if epoch_secs() >= self.expires_at {
                PollResult::Expired
            } else {
                PollResult::Pending
            });
        }
        let data = match login_response(response).await {
            Ok(data) => data,
            Err(_) => {
                return Ok(if epoch_secs() >= self.expires_at {
                    PollResult::Expired
                } else {
                    PollResult::Pending
                })
            }
        };
        if epoch_secs() >= self.expires_at {
            return Ok(PollResult::Expired);
        }
        if !login_ready(&data)? {
            return Ok(PollResult::Pending);
        }
        // The ticket has now been consumed by the server. Any later failure is
        // reported as a terminal login error instead of polling the same dead
        // URL again and spinning forever.
        self.lp_consumed.store(true, Ordering::Release);
        let credentials=self.finish_login(&data).await?;
        let pass=login_pass_token(&data,self.region=="cn"&&self.service_id=="mijia");
        Ok(PollResult::Success(credentials,pass))
    }

    async fn finish_login(&self, data: &Value) -> Result<Credentials> {
        if self.service_id == "oauth2.0" { return Err(AppError::auth()); }
        let (user_id, security, service_token, c_user_id) = self.finish_parts(data, false).await?;
        let credentials = Credentials { user_id, security:security.to_string(), service_token, region:self.region.clone(), device_id:self.device_id.clone(), service_id:self.service_id.clone(), c_user_id };
        credentials.validate()?;
        Ok(credentials)
    }
    pub async fn poll_oauth(&self, expected_user: &str) -> Result<OAuthPollResult> {
        if self.service_id != "oauth2.0" { return Err(AppError::auth()); }
        if self.lp_consumed.load(Ordering::Acquire) {
            return Err(AppError::new("assistantAuthorizationRequired","助手扫码结果已过期，请重新扫码。",true));
        }
        let Some(timeout)=poll_timeout(self.expires_at,epoch_secs()) else {return Ok(OAuthPollResult::Expired)};
        let response=match self.client.get(self.polling_url.clone()).timeout(timeout).send().await {
            Ok(response)=>response,
            Err(e) if e.is_timeout()=>return Ok(if epoch_secs()>=self.expires_at {OAuthPollResult::Expired}else{OAuthPollResult::Pending}),
            Err(_)=>return Err(AppError::new("assistantAuthorizationNetwork","助手扫码暂不可用。",true)),
        };
        if !response.status().is_success(){return Err(AppError::new("assistantAuthorizationNetwork","助手扫码暂不可用。",true));}
        let data=login_response(response).await?;
        if epoch_secs()>=self.expires_at{return Ok(OAuthPollResult::Expired)}
        if !login_ready(&data)?{return Ok(OAuthPollResult::Pending)}
        self.lp_consumed.store(true, Ordering::Release);
        match_oauth_user(expected_user,&id(&data["userId"]))?;
        let (user_id,_,service_token,_)=self.finish_parts(&data, true).await?;
        Ok(OAuthPollResult::Success(OAuthCredentials{user_id,service_token}))
    }
    /// Exchanges an account SSO token for a separate business SID. This method
    /// cannot change or overwrite the active MIoT session.
    pub async fn oauth_from_login(c:&Credentials,pass:Zeroizing<String>)->Result<OAuthCredentials>{
        let (user_id,_,service_token,_)=Self::sid_from_login(c,pass,"oauth2.0").await?;
        Ok(OAuthCredentials{user_id,service_token})
    }
    /// 小爱音箱内容服务（mina）的 SID 会话：只用来把设备上报的 audio_id 换成
    /// 歌名、歌手和歌词，不能用于任何写操作。
    pub async fn mina_from_login(c:&Credentials,pass:Zeroizing<String>)->Result<OAuthCredentials>{
        let (user_id,_,service_token,_)=Self::sid_from_login(c,pass,"micoapi").await?;
        Ok(OAuthCredentials{user_id,service_token})
    }
    pub async fn mijia_from_login(c:&Credentials,pass:Zeroizing<String>)->Result<Credentials>{
        let (user_id,security,service_token,c_user_id)=Self::sid_from_login(c,pass,"mijia").await?;
        let credentials=Credentials{user_id,security:security.to_string(),service_token,c_user_id,region:c.region.clone(),device_id:c.device_id.clone(),service_id:"mijia".into()};
        credentials.validate()?;Ok(credentials)
    }
    pub async fn health_from_login(c:&Credentials,pass:Zeroizing<String>)->Result<HealthCredentials>{
        let (user_id,security,service_token,c_user_id)=Self::sid_from_login(c,pass,"miothealth").await?;
        let credentials=HealthCredentials{user_id,security:security.to_string(),service_token,c_user_id};
        if !credentials.valid(){return Err(AppError::auth())}Ok(credentials)
    }
    async fn sid_from_login(c:&Credentials,pass:Zeroizing<String>,sid:&str)->Result<(String,Zeroizing<String>,String,String)>{
        if c.region!="cn"||c.service_id!="mijia"||!cookie_value(&pass)||pass.is_empty(){return Err(AppError::auth());}
        if !["mijia","oauth2.0","miothealth","micoapi"].contains(&sid){return Err(AppError::auth());}
        let jar=Arc::new(Jar::default());let base=Url::parse("https://account.xiaomi.com/").unwrap();
        for cookie in [Zeroizing::new(format!("userId={}; Path=/; Secure",c.user_id)),Zeroizing::new(format!("passToken={}; Path=/; Secure",pass.as_str())),Zeroizing::new(format!("deviceId={}; Path=/; Secure",c.device_id))]{jar.add_cookie_str(&cookie,&base);}
        let client=Client::builder().user_agent(crate::cloud_assistant::protocol::USER_AGENT).cookie_provider(jar.clone()).timeout(Duration::from_secs(30)).redirect(reqwest::redirect::Policy::none()).build().map_err(AppError::network)?;
        let response=client.get("https://account.xiaomi.com/pass/serviceLogin").query(&[("sid",sid),("_json","true"),("_locale","zh_CN")]).send().await.map_err(AppError::network)?;
        if response.status().as_u16()==401{return Err(AppError::new("assistantSsoVerificationRequired","请重新验证当前小米账号。",false));}
        if !response.status().is_success(){return Err(AppError::new("assistantAuthorizationNetwork","助手连接暂不可用，请稍后重试。",true));}
        let data=login_response(response).await?;
        if std::env::var("MIJIA_SSO_DEBUG").is_ok(){eprintln!("[sso] sid={sid} code={:?} desc={:?} keys={:?}",data["code"],data["description"],data.as_object().map(|o|o.keys().cloned().collect::<Vec<_>>()));}
        sso_login_ready(&data)?;
        match_oauth_user(&c.user_id,&id(&data["userId"]))?;
        drop(client);drop(jar);drop(pass);
        let jar=Arc::new(Jar::default());
        jar.add_cookie_str(&format!("deviceId={}; Path=/; Secure",c.device_id),&base);
        let client=Client::builder().user_agent(crate::cloud_assistant::protocol::USER_AGENT).cookie_provider(jar.clone()).timeout(Duration::from_secs(30)).redirect(reqwest::redirect::Policy::none()).build().map_err(AppError::network)?;
        let attempt=Self{id:uuid::Uuid::new_v4().to_string(),expires_at:epoch_secs()+30,region:"cn".into(),client,polling_url:base,device_id:c.device_id.clone(),pass_o:random_hex(16),user_agent:crate::cloud_assistant::protocol::USER_AGENT.to_owned(),service_id:sid.into(),lp_consumed:AtomicBool::new(false),poll_lock:Mutex::new(())};
        attempt.finish_parts(&data, true).await
    }
    async fn finish_parts(
        &self,
        data: &Value,
        sign_callback: bool,
    ) -> Result<(String, Zeroizing<String>, String, String)> {
        let location = auth_url(data["location"].as_str().ok_or_else(AppError::protocol)?)?;
        let security = Zeroizing::new(
            data["ssecurity"]
                .as_str()
                .ok_or_else(AppError::protocol)?
                .to_owned(),
        );
        let user_id = id(&data["userId"]);
        let c_user_id = id(&data["cUserId"]);
        let mut callback = location;
        if sign_callback {
            let nonce = data["nonce"]
                .as_i64()
                .or_else(|| data["nonce"].as_str().and_then(|s| s.parse().ok()))
                .ok_or_else(AppError::protocol)?;
            callback
                .query_pairs_mut()
                .append_pair("clientSign", &crate::crypto::sts_signature(nonce, &security));
            if self.service_id == "mijia" {
                callback.query_pairs_mut().append_pair("_userIdNeedEncrypt", "true");
            }
        }
        // QR login follows MiHomeHub: the LP callback location is fetched as-is
        // with the passport cookies, without appending a second clientSign.
        // Cookies are sent explicitly because the callback host changes from
        // account.xiaomi.com to sts.api.mijia.tech.
        let mut cookies = vec![
            format!("deviceId={}", self.device_id),
            format!("pass_o={}", self.pass_o),
            "uLocale=zh_CN".to_owned(),
        ];
        for (name, value) in [
            ("passToken", data["passToken"].as_str().unwrap_or("").to_owned()),
            ("userId", user_id.clone()),
            ("cUserId", c_user_id.clone()),
        ] {
            if !value.is_empty() && cookie_value(&value) {
                cookies.push(format!("{name}={value}"));
            }
        }
        let cookie_header = cookies.join("; ");
        let sts_client = Client::builder()
            .user_agent(self.user_agent.clone())
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(35))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(AppError::network)?;

        fn service_token_from(response: &reqwest::Response) -> Option<String> {
            for header in response.headers().get_all(reqwest::header::SET_COOKIE) {
                let Ok(raw) = header.to_str() else { continue };
                for line in raw.split(',') {
                    let pair = line.split(';').next().unwrap_or("");
                    let Some((name, value)) = pair.split_once('=') else { continue };
                    let name = name.trim();
                    let value = value.trim();
                    if !value.is_empty()
                        && cookie_value(value)
                        && (name == "serviceToken" || name.ends_with("_serviceToken"))
                    {
                        return Some(value.to_owned());
                    }
                }
            }
            None
        }

        let mut token: Option<String> = None;
        let mut last_timed_out = false;
        for attempt in 0..3 {
            let mut current = callback.clone();
            let mut retryable = false;
            for _hop in 0..5 {
                let response = match sts_client
                    .get(current.clone())
                    .header(reqwest::header::COOKIE, cookie_header.as_str())
                    .send()
                    .await
                {
                    Ok(response) => response,
                    Err(_) => {
                        last_timed_out = true;
                        retryable = true;
                        break;
                    }
                };
                if let Some(found) = service_token_from(&response) {
                    token = Some(found);
                    break;
                }
                let status = response.status();
                if status.is_redirection() {
                    if let Some(next) = response
                        .headers()
                        .get(reqwest::header::LOCATION)
                        .and_then(|value| value.to_str().ok())
                        .and_then(|value| current.join(value).ok())
                        .and_then(|url| auth_url(url.as_str()).ok())
                    {
                        current = next;
                        continue;
                    }
                    return Err(AppError::new(
                        "loginExchange",
                        "账号确认后获取米家会话失败，请刷新二维码重试。",
                        false,
                    ));
                }
                if status.is_server_error() || status.as_u16() == 429 {
                    retryable = true;
                    break;
                }
                if status.is_success() {
                    break;
                }
                return Err(AppError::new(
                    "loginExchange",
                    "账号确认后获取米家会话失败，请刷新二维码重试。",
                    false,
                ));
            }
            if token.is_some() {
                break;
            }
            if !retryable {
                break;
            }
            if attempt < 2 {
                tokio::time::sleep(Duration::from_millis(700 * (attempt + 1) as u64)).await;
            }
        }
        let token = token.ok_or_else(|| {
            AppError::new(
                "loginExchange",
                if last_timed_out {
                    "已在手机上确认，但连接小米会话服务超时，请刷新二维码重试。"
                } else {
                    "已在手机上确认，但未拿到米家登录凭据，请刷新二维码重试。"
                },
                false,
            )
        })?;
        Ok((user_id, security, token, c_user_id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sso_connection_refusal_is_not_automatically_a_scan_requirement() {
        assert_eq!(sso_login_ready(&serde_json::json!({"code":12345})).unwrap_err().kind,"assistantAuthorizationRequired");
        assert_eq!(sso_login_ready(&serde_json::json!({"code":0,"securityStatus":16})).unwrap_err().kind,"loginVerification");
        assert_eq!(sso_login_ready(&serde_json::json!({"code":0})).unwrap_err().kind,"assistantSsoVerificationRequired");
        assert!(sso_login_ready(&serde_json::json!({"code":0,"location":"https://sts.api.mijia.tech/sts"})).is_ok());
    }
    #[test]fn same_scan_pass_token_is_ephemeral_optional_and_not_a_session_field(){
        let data=serde_json::json!({"passToken":"mock-ephemeral"});
        assert_eq!(login_pass_token(&data,true).unwrap().as_str(),"mock-ephemeral");
        assert!(login_pass_token(&data,false).is_none());
        assert!(login_pass_token(&serde_json::json!({}),true).is_none());
        assert!(login_pass_token(&serde_json::json!({"passToken":"bad;cookie"}),true).is_none());
        assert!(!serde_json::to_value(credentials()).unwrap().as_object().unwrap().contains_key("passToken"));
    }
    #[test]
    fn oauth_qr_requires_the_existing_account_before_any_sts_exchange(){assert!(match_oauth_user("1","1").is_ok());assert_eq!(match_oauth_user("1","2").unwrap_err().kind,"assistantAccountMismatch");assert!(match_oauth_user("","").is_err());}
    #[test]
    fn login_destinations_cannot_escape_xiaomi_tls_hosts() {
        for raw in [
            "https://account.xiaomi.com.evil.org/",
            "http://account.xiaomi.com/",
            "https://evilmi.com/",
            "https://user@account.xiaomi.com/",
            "https://account.xiaomi.com:8443/",
            "https://127.0.0.1/",
            "https://[::1]/",
            "https://account.xiaomi.com@127.0.0.1/",
            "https://account.xiaomi.com./",
        ] {
            assert!(auth_url(raw).is_err());
        }
        assert!(auth_url("https://sts.api.io.mi.com/sts?ticket=test").is_ok());
        assert!(auth_url("https://account.xiaomi.com/longPolling/loginUrl").is_ok());
        assert!(auth_url("https://api.mijia.tech/sts").is_ok());
    }
    #[test]
    fn parses_xiaomi_json_prefix() {
        assert_eq!(json_body("&&&START&&&{\"code\":0}").unwrap()["code"], 0);
        assert_eq!(
            json_body(" \n&&&START&&&{\"code\":0}\n").unwrap()["code"],
            0
        );
        assert!(json_body("&&&START&&&not json").is_err());
    }
    #[test]
    fn polling_deadline_never_extends_the_qr_lifetime() {
        assert_eq!(poll_timeout(100, 88), Some(Duration::from_secs(12)));
        assert_eq!(poll_timeout(100, 99), Some(Duration::from_secs(1)));
        assert_eq!(poll_timeout(100, 100), None);
        assert_eq!(poll_timeout(100, 101), None);
    }
    #[test]
    fn polling_errors_or_verification_are_never_treated_as_pending_or_success() {
        for value in [
            serde_json::json!({}),
            serde_json::json!({"code": "0"}),
            serde_json::json!({"code": 1}),
            serde_json::json!({"code": 0, "securityStatus": 1}),
            serde_json::json!({"code": 0, "securityStatus": "1"}),
            serde_json::json!({"code": 0, "securityStatus": true}),
            serde_json::json!({"code": 0, "securityStatus": "unknown"}),
        ] {
            assert!(login_ready(&value).is_err());
        }
        assert!(!login_ready(&serde_json::json!({"code":0})).unwrap());
        assert!(!login_ready(&serde_json::json!({"code":0,"location":""})).unwrap());
        assert!(!login_ready(&serde_json::json!({"code":0,"location":null})).unwrap());
        assert!(login_ready(&serde_json::json!({
            "code":0,"securityStatus":"0","location":"https://api.mijia.tech/sts"
        }))
        .unwrap());
    }
    fn credentials() -> Credentials {
        Credentials {
            user_id: "0".into(),
            security: B64.encode([0; 16]),
            service_token: "isolated-test-token".into(),
            region: "cn".into(),
            device_id: uuid::Uuid::new_v4().simple().to_string(),
            service_id: "mijia".into(),
            c_user_id: "isolated-test-user".into(),
        }
    }
    #[test]
    fn invalid_persisted_credentials_cannot_inject_cloud_cookies() {
        assert!(credentials().validate().is_ok());
        for value in [
            "x; serviceToken=other",
            "x\r\nCookie:other",
            "x y",
            "x\\y",
            "x,y",
            "x\"y",
            "设备",
        ] {
            let mut credentials = credentials();
            credentials.device_id = value.into();
            assert!(credentials.validate().is_err());
            credentials.device_id = "safe".into();
            credentials.service_token = value.into();
            assert!(credentials.validate().is_err());
            credentials.service_token = "safe".into();
            credentials.c_user_id = value.into();
            assert!(credentials.validate().is_err());
        }
    }
    #[test]
    fn persisted_credentials_require_identity_key_service_and_region() {
        let mut credentials = credentials();
        credentials.user_id = "not-numeric".into();
        assert!(credentials.validate().is_err());
        credentials.user_id = "0".into();
        credentials.security = "not-base64".into();
        assert!(credentials.validate().is_err());
        credentials.security = B64.encode([0; 16]);
        credentials.service_id = "unrelated-service".into();
        assert!(credentials.validate().is_err());
        credentials.service_id = "mijia".into();
        credentials.region = "evil.example".into();
        assert!(credentials.validate().is_err());
    }
}
