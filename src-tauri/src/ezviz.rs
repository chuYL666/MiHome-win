//! 第三方智能 · 萤石 EZVIZ 云账号接入。
//!
//! 大陆版萤石账号使用手机号/邮箱 + 密码登录（RSA 加密表单，必要时代码验证）。
//! 会话只保存在本机应用数据目录；前端通过 `ezviz_*` 命令读取设备清单。
//! 登录协议参考 pyEzvizApi 的开源实现（api.ys7.com）。

use base64::Engine as _;
use md5::{Digest as _, Md5};
use num_bigint::BigUint;
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    sync::{Arc, OnceLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Mutex;

const API_HOST: &str = "api.ys7.com";
const ACCOUNT_FILE: &str = "ezviz-account-v1.json";
const CHANGE_EVENT: &str = "ezviz-changed";
const TERMINAL_NAME_B64: &str = "SGFzc2lv";
const LOGIN_VERSION: &str = "7.9.9.261119";
const PENDING_TTL_SECONDS: i64 = 300;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    account: String,
    feature_code: String,
    session_id: String,
    refresh_session_id: String,
    user_id: String,
    api_host: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EzvizDeviceView {
    pub id: String,
    pub name: String,
    pub category: String,
    pub category_label: String,
    pub model: String,
    pub online: bool,
    pub firmware: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EzvizSnapshot {
    pub logged_in: bool,
    pub account: Option<String>,
    pub connected: bool,
    pub error: Option<String>,
    pub devices: Vec<EzvizDeviceView>,
    pub code_required: bool,
}

struct PendingLogin {
    account: String,
    password: String,
    feature_code: String,
    access_token: Option<String>,
    expires_at: i64,
}

struct Inner {
    account: Option<Account>,
    devices: Vec<EzvizDeviceView>,
    connected: bool,
    error: Option<String>,
    pending: Option<PendingLogin>,
}

pub struct EzvizState {
    inner: Mutex<Inner>,
}

impl EzvizState {
    async fn snapshot(&self) -> EzvizSnapshot {
        let inner = self.inner.lock().await;
        let pending = inner
            .pending
            .as_ref()
            .map(|pending| pending.expires_at > now())
            .unwrap_or(false);
        EzvizSnapshot {
            logged_in: inner.account.is_some(),
            account: inner.account.as_ref().map(|account| mask_account(&account.account)),
            connected: inner.connected,
            error: inner.error.clone(),
            devices: if inner.account.is_some() { inner.devices.clone() } else { Vec::new() },
            code_required: pending && inner.account.is_none(),
        }
    }
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn http() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| reqwest::Client::builder().timeout(Duration::from_secs(20)).build().expect("http client"))
}

fn random_hex(length: usize) -> String {
    let mut rng = rand::thread_rng();
    (0..length).map(|_| char::from_digit(rng.gen_range(0..16), 16).unwrap_or('0')).collect()
}

fn mask_account(account: &str) -> String {
    let chars: Vec<char> = account.chars().collect();
    if chars.len() == 11 && chars.iter().all(|c| c.is_ascii_digit()) {
        format!("{}{}{}", chars[..3].iter().collect::<String>(), "****", chars[7..].iter().collect::<String>())
    } else if let Some((name, domain)) = account.split_once('@') {
        let head: String = name.chars().take(2).collect();
        format!("{head}***@{domain}")
    } else if chars.len() > 4 {
        format!("{}****{}", chars[..2].iter().collect::<String>(), chars[chars.len() - 2..].iter().collect::<String>())
    } else {
        account.to_string()
    }
}

fn account_path() -> Option<std::path::PathBuf> {
    crate::app_settings::directory().ok().map(|dir| dir.join(ACCOUNT_FILE))
}

fn load_account() -> Option<Account> {
    let path = account_path()?;
    let bytes = std::fs::read(path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn save_account(account: &Account) {
    if let Some(path) = account_path() {
        if let Ok(bytes) = serde_json::to_vec(account) {
            let _ = crate::app_settings::atomic_write(&path, &bytes);
        }
    }
}

fn clear_account() {
    if let Some(path) = account_path() {
        let _ = std::fs::remove_file(path);
    }
}

fn emit(app: &AppHandle) {
    let _ = app.emit(CHANGE_EVENT, json!({}));
}

fn with_headers(mut request: reqwest::RequestBuilder, headers: Vec<(&'static str, String)>) -> reqwest::RequestBuilder {
    for (key, value) in headers {
        request = request.header(key, value);
    }
    request
}

fn base_headers(feature_code: &str, session_id: Option<&str>) -> Vec<(&'static str, String)> {
    vec![
        ("featureCode", feature_code.to_string()),
        ("clientType", "3".to_string()),
        ("osVersion", "13".to_string()),
        ("clientVersion", LOGIN_VERSION.to_string()),
        ("netType", "WIFI".to_string()),
        ("customno", "1000001".to_string()),
        ("ssid", String::new()),
        ("clientNo", "web_site".to_string()),
        ("clientName", "Hassio".to_string()),
        ("appId", "ys7".to_string()),
        ("language", "en_GB".to_string()),
        ("lang", "en".to_string()),
        ("sessionId", session_id.unwrap_or("").to_string()),
        ("User-Agent", "okhttp/3.12.1".to_string()),
    ]
}

/// 萤石密码登录请求会省略这组通用头（与 app 行为一致）。
fn login_headers(feature_code: &str) -> Vec<(&'static str, String)> {
    vec![
        ("featureCode", feature_code.to_string()),
        ("clientType", "3".to_string()),
        ("osVersion", "13".to_string()),
        ("clientVersion", LOGIN_VERSION.to_string()),
        ("netType", "WIFI".to_string()),
        ("clientNo", "web_site".to_string()),
        ("clientName", "Hassio".to_string()),
        ("appId", "ys7".to_string()),
        ("sessionId", String::new()),
        ("User-Agent", "okhttp/3.12.1".to_string()),
    ]
}

fn meta_code(value: &Value) -> Option<i64> {
    let raw = value.get("meta")?.get("code")?;
    raw.as_i64().or_else(|| raw.as_str().and_then(|s| s.parse().ok()))
}

fn meta_message(value: &Value) -> String {
    value
        .get("meta")
        .and_then(|meta| meta.get("msg").or_else(|| meta.get("message")))
        .and_then(|msg| msg.as_str())
        .unwrap_or("")
        .to_string()
}

fn read_tlv<'a>(input: &'a [u8], pos: &mut usize) -> Result<(u8, &'a [u8]), String> {
    if *pos + 2 > input.len() {
        return Err("登录公钥格式错误。".into());
    }
    let tag = input[*pos];
    *pos += 1;
    let first = input[*pos];
    *pos += 1;
    let len = if first & 0x80 == 0 {
        first as usize
    } else {
        let count = (first & 0x7f) as usize;
        if count == 0 || count > 4 || *pos + count > input.len() {
            return Err("登录公钥格式错误。".into());
        }
        let mut len = 0usize;
        for _ in 0..count {
            len = (len << 8) | input[*pos] as usize;
            *pos += 1;
        }
        len
    };
    if *pos + len > input.len() {
        return Err("登录公钥格式错误。".into());
    }
    let content = &input[*pos..*pos + len];
    *pos += len;
    Ok((tag, content))
}

fn parse_rsa_public_key(der: &[u8]) -> Result<(BigUint, BigUint), String> {
    let mut pos = 0;
    let (tag, sequence) = read_tlv(der, &mut pos)?;
    if tag != 0x30 {
        return Err("登录公钥格式错误。".into());
    }
    let mut inner = 0;
    let (alg_tag, _) = read_tlv(sequence, &mut inner)?;
    if alg_tag != 0x30 {
        return Err("登录公钥格式错误。".into());
    }
    let (bits_tag, bits) = read_tlv(sequence, &mut inner)?;
    if bits_tag != 0x03 || bits.is_empty() {
        return Err("登录公钥格式错误。".into());
    }
    let key_der = &bits[1..];
    let mut key_pos = 0;
    let (key_tag, key_sequence) = read_tlv(key_der, &mut key_pos)?;
    if key_tag != 0x30 {
        return Err("登录公钥格式错误。".into());
    }
    let mut seq_pos = 0;
    let (n_tag, modulus) = read_tlv(key_sequence, &mut seq_pos)?;
    let (e_tag, exponent) = read_tlv(key_sequence, &mut seq_pos)?;
    if n_tag != 0x02 || e_tag != 0x02 || modulus.is_empty() || exponent.is_empty() {
        return Err("登录公钥格式错误。".into());
    }
    Ok((BigUint::from_bytes_be(modulus), BigUint::from_bytes_be(exponent)))
}

/// RSA/ECB/PKCS1Padding，对应 app 的登录密码加密方式。
fn rsa_encrypt(public_key_b64: &str, message: &[u8]) -> Result<String, String> {
    let compact: String = public_key_b64.chars().filter(|c| !c.is_whitespace()).collect();
    let der = base64::engine::general_purpose::STANDARD
        .decode(compact)
        .map_err(|_| "登录公钥解码失败。".to_string())?;
    let (modulus, exponent) = parse_rsa_public_key(&der)?;
    let key_bytes = ((modulus.bits() + 7) / 8) as usize;
    if message.len() + 11 > key_bytes {
        return Err("登录信息超过公钥长度。".into());
    }
    let padding_len = key_bytes - 3 - message.len();
    let mut block = vec![0u8; key_bytes];
    block[0] = 0;
    block[1] = 2;
    let mut rng = rand::thread_rng();
    for byte in block.iter_mut().skip(2).take(padding_len) {
        *byte = loop {
            let value: u8 = rng.gen_range(1..=255);
            if value != 0 {
                break value;
            }
        };
    }
    block[2 + padding_len] = 0;
    block[3 + padding_len..].copy_from_slice(message);
    let value = BigUint::from_bytes_be(&block);
    let encrypted = value.modpow(&exponent, &modulus);
    let bytes = encrypted.to_bytes_be();
    if bytes.is_empty() || bytes.len() > key_bytes {
        return Err("登录密码加密失败。".into());
    }
    let mut padded = vec![0u8; key_bytes];
    padded[key_bytes - bytes.len()..].copy_from_slice(&bytes);
    Ok(base64::engine::general_purpose::STANDARD.encode(padded))
}

async fn fetch_public_key(feature_code: &str) -> Result<String, String> {
    let response = with_headers(
        http().get(format!("https://{API_HOST}/v3/users/publickey")),
        login_headers(feature_code),
    )
    .send()
    .await
    .map_err(|error| format!("无法连接萤石服务器：{error}"))?;
    if !response.status().is_success() {
        return Err(format!("萤石登录公钥请求失败（HTTP {}）。", response.status().as_u16()));
    }
    let content: Value = response.json().await.map_err(|_| "萤石登录公钥响应无法解析。".to_string())?;
    if meta_code(&content) != Some(200) {
        return Err(format!("萤石登录公钥不可用：{}", service_message(&content)));
    }
    content
        .get("publicKey")
        .and_then(|key| key.as_str())
        .filter(|key| !key.is_empty())
        .map(|key| key.to_string())
        .ok_or_else(|| "萤石登录公钥为空。".to_string())
}

fn service_message(content: &Value) -> String {
    let message = meta_message(content);
    if message.is_empty() { "接口未返回原因".into() } else { message }
}

enum LoginStep {
    Success(Account),
    CodeRequired { access_token: String },
}

async fn login_step(
    account: &str,
    password: &str,
    feature_code: &str,
    code: Option<&str>,
) -> Result<LoginStep, String> {
    let public_key = fetch_public_key(feature_code).await?;
    let digest = format!("{:x}", Md5::digest(password.as_bytes()));
    let password_field = format!("{digest},{}", now());
    let encrypted_password = rsa_encrypt(&public_key, password_field.as_bytes())?;
    let encrypted_account = rsa_encrypt(&public_key, account.as_bytes())?;
    let mut fields: Vec<(&str, String)> = vec![
        ("account", encrypted_account),
        ("password", encrypted_password),
        ("encrypted", "1".to_string()),
        ("featureCode", feature_code.to_string()),
        ("cuName", TERMINAL_NAME_B64.to_string()),
        ("bizType", if code.is_some() { "TERMINAL_BIND".to_string() } else { String::new() }),
        ("msgType", if code.is_some() { "4".to_string() } else { "1".to_string() }),
    ];
    if let Some(code) = code {
        fields.push(("smsCode", code.to_string()));
    }
    let response = with_headers(
        http().post(format!("https://{API_HOST}/v3/users/login/v4")),
        login_headers(feature_code),
    )
    .form(&fields)
    .send()
    .await
    .map_err(|error| format!("无法连接萤石服务器：{error}"))?;
    if !response.status().is_success() {
        return Err(format!("萤石登录失败（HTTP {}）。", response.status().as_u16()));
    }
    let content: Value = response.json().await.map_err(|_| "萤石登录响应无法解析。".to_string())?;
    let Some(code) = meta_code(&content) else {
        return Err("萤石登录响应缺少状态码。".into());
    };
    if code == 200 {
        let session = content
            .get("sessionInfo")
            .ok_or_else(|| "萤石登录响应缺少会话信息。".to_string())?;
        let session_id = session
            .get("sessionId")
            .and_then(|value| value.as_str())
            .filter(|value| !value.is_empty())
            .ok_or_else(|| "萤石登录响应缺少 sessionId。".to_string())?;
        let refresh_session_id = session
            .get("rfSessionId")
            .or_else(|| session.get("refreshSessionId"))
            .and_then(|value| value.as_str())
            .unwrap_or("")
            .to_string();
        let user_id = session
            .get("userId")
            .map(|value| match value {
                Value::String(text) => text.clone(),
                other => other.to_string(),
            })
            .unwrap_or_default();
        let user_name = session
            .get("userName")
            .and_then(|value| value.as_str())
            .filter(|value| !value.is_empty())
            .unwrap_or(account)
            .to_string();
        return Ok(LoginStep::Success(Account {
            account: user_name,
            feature_code: feature_code.to_string(),
            session_id: session_id.to_string(),
            refresh_session_id,
            user_id,
            api_host: API_HOST.to_string(),
        }));
    }
    if code == 6002 {
        let access_token = content
            .get("accessToken")
            .and_then(|value| value.as_str())
            .filter(|value| !value.is_empty())
            .map(|value| value.to_string())
            .ok_or_else(|| "萤石账号需要安全验证，但未返回验证凭证。".to_string())?;
        return Ok(LoginStep::CodeRequired { access_token });
    }
    Err(match code {
        1226 | 1201 | 1202 => "萤石账号或密码不正确。".into(),
        1100 | 1302 => "萤石登录区域跳转被拒绝，请稍后重试。".into(),
        1407 => "本机时间与萤石服务器不同步，请校准系统时间后重试。".into(),
        _ => {
            let message = meta_message(&content);
            if message.is_empty() {
                format!("萤石登录失败（错误码 {code}）。")
            } else {
                format!("萤石登录失败（错误码 {code}）：{message}")
            }
        }
    })
}

async fn send_terminal_code(feature_code: &str, access_token: &str) -> Result<(), String> {
    let response = http()
        .get(format!("https://{API_HOST}/v3/terminals/send/creditcode"))
        .query(&[("accessToken", access_token)])
        .header("featureCode", feature_code)
        .header("User-Agent", "okhttp/3.12.1")
        .send()
        .await
        .map_err(|error| format!("无法连接萤石服务器：{error}"))?;
    if !response.status().is_success() {
        return Err(format!("发送验证码失败（HTTP {}）。", response.status().as_u16()));
    }
    let content: Value = response.json().await.map_err(|_| "发送验证码响应无法解析。".to_string())?;
    if meta_code(&content) == Some(200) {
        Ok(())
    } else {
        Err(format!("发送验证码失败：{}", service_message(&content)))
    }
}

enum FetchError {
    AuthExpired,
    Other(String),
}

async fn fetch_devices(account: &Account) -> Result<Vec<EzvizDeviceView>, FetchError> {
    let mut devices = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut offset = 0usize;
    for _ in 0..100 {
        let response = with_headers(
            http()
                .get(format!("https://{}/v3/userdevices/v1/resources/pagelist", account.api_host))
                .query(&[
                    ("groupId", "-1".to_string()),
                    ("limit", "30".to_string()),
                    ("offset", offset.to_string()),
                    ("filter", "CLOUD".to_string()),
                ]),
            base_headers(&account.feature_code, Some(&account.session_id)),
        )
        .send()
        .await
        .map_err(|error| FetchError::Other(format!("读取萤石设备失败：{error}")))?;
        let status = response.status();
        if status.as_u16() == 401 || status.as_u16() == 403 {
            return Err(FetchError::AuthExpired);
        }
        if !status.is_success() {
            return Err(FetchError::Other(format!("读取萤石设备失败（HTTP {}）。", status.as_u16())));
        }
        let content: Value = response
            .json()
            .await
            .map_err(|_| FetchError::Other("萤石设备响应无法解析。".to_string()))?;
        let code = meta_code(&content);
        if code == Some(401) || code == Some(403) {
            return Err(FetchError::AuthExpired);
        }
        if code != Some(200) {
            return Err(FetchError::Other(format!("读取萤石设备失败：{}", service_message(&content))));
        }
        let rows = content
            .get("deviceInfos")
            .and_then(|value| value.as_array())
            .cloned()
            .unwrap_or_default();
        let row_count = rows.len();
        for row in rows {
            let Some(serial) = row
                .get("deviceSerial")
                .or_else(|| row.get("deviceId"))
                .and_then(|value| value.as_str())
                .filter(|value| !value.is_empty())
            else {
                continue;
            };
            if !seen.insert(serial.to_string()) {
                continue;
            }
            let category = row
                .get("deviceCategory")
                .or_else(|| row.get("deviceType"))
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string();
            let name = row
                .get("name")
                .or_else(|| row.get("deviceName"))
                .and_then(|value| value.as_str())
                .filter(|value| !value.is_empty())
                .unwrap_or(serial)
                .to_string();
            let model = row
                .get("deviceSubCategory")
                .or_else(|| row.get("productModel"))
                .or_else(|| row.get("model"))
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string();
            let firmware = row
                .get("version")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string();
            let online = match row.get("status") {
                Some(Value::Number(number)) => number.as_i64() == Some(1),
                Some(Value::Bool(flag)) => *flag,
                Some(Value::String(text)) => text == "1" || text.eq_ignore_ascii_case("online"),
                _ => false,
            };
            devices.push(EzvizDeviceView {
                id: serial.to_string(),
                name,
                category_label: category_label(&category),
                category,
                model,
                online,
                firmware,
            });
        }
        let has_next = content
            .get("page")
            .and_then(|page| page.get("hasNext"))
            .map(|value| value.as_bool().unwrap_or_else(|| value.as_i64().unwrap_or(0) != 0))
            .unwrap_or(false);
        offset += row_count.max(1);
        if !has_next || row_count == 0 || offset > 1000 {
            break;
        }
    }
    Ok(devices)
}

fn category_label(category: &str) -> String {
    let lower = category.to_ascii_lowercase();
    if lower.contains("camera") || lower.contains("doorbell") || lower.contains("ipc") {
        "摄像头".into()
    } else if lower.contains("socket") || lower.contains("plug") {
        "插座".into()
    } else if lower.contains("light") {
        "灯具".into()
    } else if lower.contains("detector") || lower.contains("sensor") {
        "传感器".into()
    } else if lower.contains("lock") {
        "门锁".into()
    } else if lower.contains("router") || lower.contains("gateway") {
        "网关".into()
    } else {
        "设备".into()
    }
}

async fn refresh_session(account: &mut Account) -> Result<(), String> {
    if account.refresh_session_id.is_empty() {
        return Err("萤石登录已过期，请重新登录。".into());
    }
    let response = with_headers(
        http().put(format!("https://{}/v3/apigateway/login", account.api_host)),
        base_headers(&account.feature_code, Some(&account.session_id)),
    )
    .form(&[
        ("refreshSession", account.refresh_session_id.clone()),
        ("featureCode", account.feature_code.clone()),
        ("cuName", TERMINAL_NAME_B64.to_string()),
    ])
    .send()
    .await
    .map_err(|error| format!("无法连接萤石服务器：{error}"))?;
    if response.status().as_u16() == 401 || response.status().as_u16() == 403 {
        return Err("萤石登录已过期，请重新登录。".into());
    }
    if !response.status().is_success() {
        return Err(format!("刷新萤石登录失败（HTTP {}）。", response.status().as_u16()));
    }
    let content: Value = response.json().await.map_err(|_| "刷新萤石登录响应无法解析。".to_string())?;
    if meta_code(&content) != Some(200) {
        return Err("萤石登录已过期，请重新登录。".into());
    }
    let session = content.get("sessionInfo").ok_or_else(|| "刷新萤石登录响应缺少会话信息。".to_string())?;
    let session_id = session
        .get("sessionId")
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "刷新萤石登录响应缺少 sessionId。".to_string())?;
    account.session_id = session_id.to_string();
    if let Some(refresh) = session
        .get("refreshSessionId")
        .or_else(|| session.get("rfSessionId"))
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
    {
        account.refresh_session_id = refresh.to_string();
    }
    Ok(())
}

async fn reload_devices(app: &AppHandle, state: &Arc<EzvizState>) {
    let mut account = match state.inner.lock().await.account.clone() {
        Some(account) => account,
        None => return,
    };
    let mut result = fetch_devices(&account).await;
    if matches!(result, Err(FetchError::AuthExpired)) {
        if refresh_session(&mut account).await.is_ok() {
            save_account(&account);
            {
                let mut inner = state.inner.lock().await;
                if inner.account.is_some() {
                    inner.account = Some(account.clone());
                }
            }
            result = fetch_devices(&account).await;
        }
    }
    let mut inner = state.inner.lock().await;
    if inner.account.is_none() {
        return;
    }
    match result {
        Ok(devices) => {
            inner.devices = devices;
            inner.connected = true;
            inner.error = None;
        }
        Err(FetchError::AuthExpired) => {
            inner.account = None;
            inner.devices.clear();
            inner.connected = false;
            inner.error = Some("萤石登录已过期，请重新登录。".into());
            clear_account();
        }
        Err(FetchError::Other(message)) => {
            inner.connected = false;
            inner.error = Some(message);
        }
    }
    drop(inner);
    emit(app);
}

pub fn install(app: &AppHandle) {
    let state = Arc::new(EzvizState {
        inner: Mutex::new(Inner {
            account: load_account(),
            devices: Vec::new(),
            connected: false,
            error: None,
            pending: None,
        }),
    });
    app.manage(state);
}

#[tauri::command]
pub async fn ezviz_snapshot(state: tauri::State<'_, Arc<EzvizState>>) -> Result<EzvizSnapshot, String> {
    Ok(state.inner().snapshot().await)
}

#[tauri::command]
pub async fn ezviz_login(
    app: AppHandle,
    state: tauri::State<'_, Arc<EzvizState>>,
    account: String,
    password: String,
    code: Option<String>,
) -> Result<EzvizSnapshot, String> {
    let state: Arc<EzvizState> = state.inner().clone();
    let account = account.trim().to_string();
    let code = code.map(|value| value.trim().to_string()).filter(|value| !value.is_empty());
    if account.is_empty() || password.is_empty() {
        return Err("请输入萤石账号和密码。".into());
    }
    let login_account = if let Some(code) = code.as_deref() {
        let pending = state.inner.lock().await.pending.take();
        let Some(pending) = pending.filter(|pending| pending.expires_at > now() && pending.account == account) else {
            return Err("验证码已过期，请重新输入账号密码登录。".into());
        };
        match login_step(&pending.account, &pending.password, &pending.feature_code, Some(code)).await? {
            LoginStep::Success(account) => account,
            LoginStep::CodeRequired { access_token } => {
                let mut inner = state.inner.lock().await;
                inner.pending = Some(PendingLogin {
                    account: pending.account,
                    password: pending.password,
                    feature_code: pending.feature_code,
                    access_token: Some(access_token),
                    expires_at: now() + PENDING_TTL_SECONDS,
                });
                return Err("验证码未通过，请检查后重试。".into());
            }
        }
    } else {
        let feature_code = random_hex(32);
        match login_step(&account, &password, &feature_code, None).await? {
            LoginStep::Success(account) => {
                state.inner.lock().await.pending = None;
                account
            }
            LoginStep::CodeRequired { access_token } => {
                let send_result = send_terminal_code(&feature_code, &access_token).await;
                let mut inner = state.inner.lock().await;
                inner.pending = Some(PendingLogin {
                    account,
                    password,
                    feature_code,
                    access_token: if send_result.is_ok() { None } else { Some(access_token) },
                    expires_at: now() + PENDING_TTL_SECONDS,
                });
                inner.error = send_result.err().map(|message| format!("{message} 请点击“重新发送验证码”重试。"));
                drop(inner);
                emit(&app);
                return Ok(state.snapshot().await);
            }
        }
    };
    let devices = fetch_devices(&login_account).await;
    save_account(&login_account);
    {
        let mut inner = state.inner.lock().await;
        inner.account = Some(login_account);
        inner.pending = None;
        inner.devices = Vec::new();
        inner.error = None;
        inner.connected = false;
    }
    match devices {
        Ok(list) => {
            let mut inner = state.inner.lock().await;
            inner.devices = list;
            inner.connected = true;
        }
        Err(FetchError::AuthExpired) => {
            // 新登录的会话被拒绝时，交给 reload_devices 刷新会话或要求重新登录。
        }
        Err(FetchError::Other(message)) => {
            let mut inner = state.inner.lock().await;
            inner.error = Some(message);
        }
    }
    emit(&app);
    if !state.inner.lock().await.connected && state.inner.lock().await.account.is_some() {
        reload_devices(&app, &state).await;
    }
    Ok(state.snapshot().await)
}

#[tauri::command]
pub async fn ezviz_send_code(app: AppHandle, state: tauri::State<'_, Arc<EzvizState>>) -> Result<EzvizSnapshot, String> {
    let state: Arc<EzvizState> = state.inner().clone();
    let pending = state.inner.lock().await.pending.take();
    let Some(mut pending) = pending.filter(|pending| pending.expires_at > now()) else {
        return Err("请先输入萤石账号和密码登录。".into());
    };
    let Some(token) = pending.access_token.clone() else {
        return Err("验证码已发送，请填写收到的验证码。".into());
    };
    let result = send_terminal_code(&pending.feature_code, &token).await;
    pending.access_token = None;
    pending.expires_at = now() + PENDING_TTL_SECONDS;
    {
        let mut inner = state.inner.lock().await;
        inner.pending = Some(pending);
        inner.error = match &result {
            Ok(()) => None,
            Err(message) => Some(message.clone()),
        };
    }
    emit(&app);
    result?;
    Ok(state.snapshot().await)
}

#[tauri::command]
pub async fn ezviz_logout(app: AppHandle, state: tauri::State<'_, Arc<EzvizState>>) -> Result<EzvizSnapshot, String> {
    let state: Arc<EzvizState> = state.inner().clone();
    {
        let mut inner = state.inner.lock().await;
        inner.account = None;
        inner.devices.clear();
        inner.connected = false;
        inner.error = None;
        inner.pending = None;
    }
    clear_account();
    emit(&app);
    Ok(state.snapshot().await)
}

#[tauri::command]
pub async fn ezviz_refresh(app: AppHandle, state: tauri::State<'_, Arc<EzvizState>>) -> Result<EzvizSnapshot, String> {
    let state: Arc<EzvizState> = state.inner().clone();
    if state.inner.lock().await.account.is_none() {
        return Err("请先登录萤石账号。".into());
    }
    reload_devices(&app, &state).await;
    Ok(state.snapshot().await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn category_labels_cover_camera_and_socket() {
        assert_eq!(category_label("Camera"), "摄像头");
        assert_eq!(category_label("BDoorBell"), "摄像头");
        assert_eq!(category_label("Socket"), "插座");
        assert_eq!(category_label("Lighting"), "灯具");
        assert_eq!(category_label("Unknown"), "设备");
    }

    #[test]
    fn mask_account_hides_digits_and_email() {
        assert_eq!(mask_account("13812345678"), "138****5678");
        assert_eq!(mask_account("someone@example.com"), "so***@example.com");
    }

    #[test]
    fn rsa_encrypt_returns_modulus_sized_ciphertext() {
        // Synthetic 1024-bit test public key (SPKI DER, base64).
        let key = "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDvkcdHck5+BcTn+23rQ2pwdoYz2XRtsMXMc+W8QRDQKnddW42H+TEgMmrjrRMjGtZ6vNbQpdOgG3LQ7rBe2kGb0G+FFk09lX6XXmruR+4NgKs9EcU5S3Kii1XEDPvzuFLt8s8o6LhlG/sVV+WqiSLQLY8uDX+vnqsUEPlG1qqtewIDAQAB";
        let first = rsa_encrypt(key, b"test-message").expect("encrypt");
        let second = rsa_encrypt(key, b"test-message").expect("encrypt");
        assert_eq!(base64::engine::general_purpose::STANDARD.decode(&first).unwrap().len(), 128);
        assert_ne!(first, second);
    }
}