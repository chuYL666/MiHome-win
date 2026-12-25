//! 第三方智能 · 海尔智家接入（参考 banto6/haier 的云接口实现）。
//!
//! 手机号 + 密码登录海尔账号；REST 拉设备列表、数字模型（属性规格与当前值）；
//! WebSocket 网关订阅设备实时变化并下发控制指令（BatchCmdReq）。
//! 账号与 token 只保存在本机应用数据目录，前端通过 `haier_*` 命令读取与控制。

use base64::Engine as _;
use flate2::read::GzDecoder;
use futures_util::{SinkExt, StreamExt};
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    sync::{Arc, OnceLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, Mutex, Notify};

/// 微信小程序渠道的 appId/appKey（banto6/haier 里业务接口唯一能通过校验的组合）。
const APP_ID: &str = "MB-SHEZJAPPWXXCX-0000";
const APP_KEY: &str = "79ce99cc7f9804663939676031b8a427";
const LOGIN_PATH: &str = "/api-gw/oauthserver/account/v1/login";
const REFRESH_PATH: &str = "/api-gw/oauthserver/account/v1/refreshToken";
const LOGIN_API: &str = "https://zj.haier.net/api-gw/oauthserver/account/v1/login";
const REFRESH_API: &str = "https://zj.haier.net/api-gw/oauthserver/account/v1/refreshToken";
const DEVICES_API: &str = "https://uws.haier.net/uds/v1/protected/deviceinfos";
const DEVICES_PATH: &str = "/uds/v1/protected/deviceinfos";
const MODEL_API: &str = "https://uws.haier.net/shadow/v1/devdigitalmodels";
const MODEL_PATH: &str = "/shadow/v1/devdigitalmodels";
const GW_API: &str = "https://uws.haier.net/gmsWS/wsag/assign";
const GW_PATH: &str = "/gmsWS/wsag/assign";
const ACCOUNT_FILE: &str = "haier-account-v1.json";
/// 前端监听：设备列表/属性/在线/网关状态有变化（无载荷，前端收到后重新读快照）。
const CHANGE_EVENT: &str = "haier-changed";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    phone: String,
    token: String,
    refresh_token: String,
    expires_at: i64,
    client_id: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HaierOption {
    pub value: Value,
    pub label: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HaierAttribute {
    pub name: String,
    pub desc: String,
    pub value: Value,
    pub readable: bool,
    pub writable: bool,
    /// switch | number | select | button | sensor | other
    pub kind: String,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    pub options: Vec<HaierOption>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HaierDeviceView {
    pub id: String,
    pub name: String,
    pub product_name: String,
    pub product_code: String,
    pub device_type: String,
    pub online: bool,
    pub attributes: Vec<HaierAttribute>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HaierSnapshot {
    pub logged_in: bool,
    pub phone: Option<String>,
    pub connected: bool,
    pub error: Option<String>,
    pub devices: Vec<HaierDeviceView>,
}

struct Inner {
    account: Option<Account>,
    devices: Vec<HaierDeviceView>,
    connected: bool,
    error: Option<String>,
}

pub struct HaierState {
    inner: Mutex<Inner>,
    commands: Mutex<Option<mpsc::UnboundedSender<(String, Value)>>>,
    wake: Notify,
}

impl HaierState {
    async fn snapshot(&self) -> HaierSnapshot {
        let inner = self.inner.lock().await;
        HaierSnapshot {
            logged_in: inner.account.is_some(),
            phone: inner.account.as_ref().map(|account| mask_phone(&account.phone)),
            connected: inner.connected,
            error: inner.error.clone(),
            devices: if inner.account.is_some() { inner.devices.clone() } else { Vec::new() },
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

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn random_hex(length: usize) -> String {
    let mut rng = rand::thread_rng();
    (0..length).map(|_| char::from_digit(rng.gen_range(0..16), 16).unwrap_or('0')).collect()
}

fn random_alnum_upper(length: usize) -> String {
    const CHARS: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
    let mut rng = rand::thread_rng();
    (0..length).map(|_| CHARS[rng.gen_range(0..CHARS.len())] as char).collect()
}

fn mask_phone(phone: &str) -> String {
    let chars: Vec<char> = phone.chars().collect();
    if chars.len() == 11 {
        format!("{}{}{}", chars[..3].iter().collect::<String>(), "****", chars[7..].iter().collect::<String>())
    } else if chars.len() > 4 {
        format!("{}****{}", chars[..2].iter().collect::<String>(), chars[chars.len() - 2..].iter().collect::<String>())
    } else {
        phone.to_string()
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

fn sequence_id() -> String {
    let now = chrono::Utc::now() + chrono::Duration::hours(8);
    format!("{}{:06}", now.format("%Y%m%d%H%M%S"), rand::thread_rng().gen_range(0..1_000_000))
}

fn sign(path: &str, compact_body: &str, timestamp: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(format!("{path}{compact_body}{APP_ID}{APP_KEY}{timestamp}").as_bytes());
    hex(&hasher.finalize())
}

fn common_headers(token: &str, client_id: &str, path: &str, body: &str) -> Vec<(&'static str, String)> {
    let timestamp = (SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)).to_string();
    vec![
        ("accessToken", token.to_string()),
        ("appId", APP_ID.to_string()),
        ("appKey", APP_KEY.to_string()),
        ("clientId", client_id.to_string()),
        ("sequenceId", sequence_id()),
        ("sign", sign(path, body, &timestamp)),
        ("timestamp", timestamp),
        ("timezone", "+8".to_string()),
        ("language", "zh-CN".to_string()),
    ]
}

fn with_headers(mut request: reqwest::RequestBuilder, headers: Vec<(&'static str, String)>) -> reqwest::RequestBuilder {
    for (key, value) in headers {
        request = request.header(key, value);
    }
    request
}

fn check_ret(content: &Value) -> Result<(), String> {
    if let Some(code) = content.get("retCode").and_then(|v| v.as_str()) {
        if code != "00000" {
            let info = content.get("retInfo").and_then(|v| v.as_str()).unwrap_or("");
            return Err(format!("海尔接口返回错误（{code}）：{info}"));
        }
    }
    Ok(())
}

fn parse_token(content: &Value) -> Result<(String, String, i64), String> {
    let info = &content["data"]["tokenInfo"];
    let token = info["accountToken"].as_str().ok_or_else(|| "海尔登录失败：账号或密码不正确。".to_string())?.to_string();
    let refresh = info["refreshToken"].as_str().unwrap_or("").to_string();
    let expires = info["expiresIn"].as_i64().or_else(|| info["expiresIn"].as_str().and_then(|s| s.parse().ok())).unwrap_or(86400);
    Ok((token, refresh, now() + expires))
}

async fn api_login(phone: &str, password: &str, client_id: &str) -> Result<Account, String> {
    let body = format!(r#"{{"username":{},"password":{}}}"#, Value::String(phone.to_string()), Value::String(password.to_string()));
    let response = with_headers(
        http().post(LOGIN_API).header("Content-Type", "application/json"),
        common_headers("", client_id, LOGIN_PATH, &body),
    )
    .body(body)
    .send()
    .await
    .map_err(|error| format!("无法连接海尔服务器：{error}"))?;
    let content: Value = response.json().await.map_err(|_| "海尔登录响应无法解析。".to_string())?;
    check_ret(&content)?;
    let (token, refresh_token, expires_at) = parse_token(&content)?;
    Ok(Account { phone: phone.to_string(), token, refresh_token, expires_at, client_id: client_id.to_string() })
}

async fn api_refresh(account: &Account) -> Result<Account, String> {
    let body = format!(r#"{{"refreshToken":{}}}"#, Value::String(account.refresh_token.clone()));
    let response = with_headers(
        http().post(REFRESH_API).header("Content-Type", "application/json"),
        common_headers(&account.token, &account.client_id, REFRESH_PATH, &body),
    )
    .body(body)
    .send()
    .await
    .map_err(|error| format!("无法连接海尔服务器：{error}"))?;
    let content: Value = response.json().await.map_err(|_| "海尔续期响应无法解析。".to_string())?;
    check_ret(&content)?;
    let (token, refresh_token, expires_at) = parse_token(&content)?;
    Ok(Account { token, refresh_token: if refresh_token.is_empty() { account.refresh_token.clone() } else { refresh_token }, expires_at, ..account.clone() })
}

async fn api_devices(account: &Account) -> Result<Vec<Value>, String> {
    let response = with_headers(http().get(DEVICES_API), common_headers(&account.token, &account.client_id, DEVICES_PATH, ""))
        .send()
        .await
        .map_err(|error| format!("无法获取海尔设备列表：{error}"))?;
    let content: Value = response.json().await.map_err(|_| "海尔设备列表响应无法解析。".to_string())?;
    check_ret(&content)?;
    Ok(content["deviceinfos"].as_array().cloned().unwrap_or_default())
}

async fn api_model(account: &Account, device_id: &str) -> Result<Vec<Value>, String> {
    let body = serde_json::to_string(&json!({"deviceInfoList": [{"deviceId": device_id}]})).map_err(|e| e.to_string())?;
    let response = with_headers(
        http().post(MODEL_API).header("Content-Type", "application/json"),
        common_headers(&account.token, &account.client_id, MODEL_PATH, &body),
    )
    .body(body)
    .send()
    .await
    .map_err(|error| format!("无法获取海尔设备详情：{error}"))?;
    let content: Value = response.json().await.map_err(|_| "海尔设备详情响应无法解析。".to_string())?;
    check_ret(&content)?;
    let raw = content["detailInfo"][device_id].as_str().unwrap_or("");
    if raw.is_empty() {
        return Ok(Vec::new());
    }
    let parsed: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
    Ok(parsed["attributes"].as_array().cloned().unwrap_or_default())
}

async fn api_gateway(account: &Account) -> Result<String, String> {
    let body = format!(r#"{{"clientId":{},"token":{}}}"#, Value::String(account.client_id.clone()), Value::String(account.token.clone()));
    let response = with_headers(
        http().post(GW_API).header("Content-Type", "application/json"),
        common_headers(&account.token, &account.client_id, GW_PATH, &body),
    )
    .body(body)
    .send()
    .await
    .map_err(|error| format!("无法获取海尔网关地址：{error}"))?;
    let content: Value = response.json().await.map_err(|_| "海尔网关地址响应无法解析。".to_string())?;
    check_ret(&content)?;
    let addr = content["agAddr"].as_str().ok_or_else(|| "海尔网关地址为空。".to_string())?;
    Ok(addr.replace("http://", "wss://"))
}

fn value_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

fn parse_attribute(raw: &Value) -> Option<HaierAttribute> {
    let name = raw.get("name")?.as_str()?.to_string();
    let desc = raw.get("desc").and_then(|v| v.as_str()).map(|s| s.to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| name.clone());
    let readable = raw.get("readable").and_then(|v| v.as_bool()).unwrap_or(true);
    let writable = raw.get("writable").and_then(|v| v.as_bool()).unwrap_or(false);
    let value = raw.get("value").cloned().unwrap_or(Value::Null);
    let range = &raw["valueRange"];
    let range_type = range.get("type").and_then(|v| v.as_str()).unwrap_or("").to_ascii_uppercase();
    let mut options = Vec::new();
    if range_type == "LIST" {
        if let Some(list) = range.get("dataList").and_then(|v| v.as_array()) {
            for item in list {
                let data = item.get("data").cloned().unwrap_or(Value::Null);
                let label = item.get("desc").and_then(|v| v.as_str()).map(|s| s.to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| value_text(&data));
                options.push(HaierOption { value: data, label });
            }
        }
    }
    let data_type = range.get("dataStep").and_then(|d| d.get("dataType")).and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
    let numeric_step = range_type == "STEP" && (data_type == "integer" || data_type == "double");
    let is_bool_text = |value: &Value| matches!(value_text(value).trim().to_ascii_lowercase().as_str(), "true" | "false");
    let bool_pair = range_type == "LIST" && options.len() == 2 && options.iter().all(|option| is_bool_text(&option.value));
    let one_way = range_type == "LIST" && options.len() == 1 && is_bool_text(&options[0].value);
    let kind = if !writable {
        "sensor"
    } else if numeric_step {
        "number"
    } else if one_way {
        "button"
    } else if bool_pair {
        "switch"
    } else if range_type == "LIST" {
        "select"
    } else {
        "other"
    };
    let number_at = |key: &str| -> Option<f64> {
        let value = range.get("dataStep")?.get(key)?;
        value.as_f64().or_else(|| value.as_str().and_then(|s| s.trim().parse::<f64>().ok()))
    };
    let (min, max, step) = if kind == "number" { (number_at("minValue"), number_at("maxValue"), number_at("step")) } else { (None, None, None) };
    Some(HaierAttribute { name, desc, value, readable, writable, kind: kind.to_string(), min, max, step, options })
}

async fn ensure_account(state: &Arc<HaierState>, account: Account) -> Result<Account, String> {
    if account.expires_at > now() + 3600 {
        return Ok(account);
    }
    let next = api_refresh(&account).await?;
    save_account(&next);
    state.inner.lock().await.account = Some(next.clone());
    Ok(next)
}

async fn refresh_all(app: &AppHandle, state: &Arc<HaierState>) {
    let account = { state.inner.lock().await.account.clone() };
    let Some(account) = account else { return; };
    let account = match ensure_account(state, account).await {
        Ok(account) => account,
        Err(error) => {
            state.inner.lock().await.error = Some(error);
            emit(app);
            return;
        }
    };
    let infos = match api_devices(&account).await {
        Ok(infos) => infos,
        Err(error) => {
            state.inner.lock().await.error = Some(error);
            emit(app);
            return;
        }
    };
    let mut devices = Vec::new();
    for info in infos {
        let id = info["deviceId"].as_str().unwrap_or("").to_string();
        if id.is_empty() {
            continue;
        }
        let online = info["online"].as_bool().unwrap_or(false);
        let raw_attrs = api_model(&account, &id).await.unwrap_or_default();
        let attributes: Vec<HaierAttribute> = raw_attrs.iter().filter(|raw| raw.get("value").is_some()).filter_map(parse_attribute).collect();
        devices.push(HaierDeviceView {
            id,
            name: info["deviceName"].as_str().filter(|s| !s.is_empty()).unwrap_or("海尔设备").to_string(),
            product_name: info["productNameT"].as_str().unwrap_or("").to_string(),
            product_code: info["productCodeT"].as_str().unwrap_or("").to_string(),
            device_type: info["deviceType"].as_str().unwrap_or("").to_string(),
            online,
            attributes,
        });
    }
    let mut inner = state.inner.lock().await;
    inner.devices = devices;
    inner.error = None;
    drop(inner);
    emit(app);
}

fn is_truthy(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0).unwrap_or(false),
        Some(Value::String(s)) => matches!(s.trim().to_ascii_lowercase().as_str(), "true" | "1" | "on"),
        _ => false,
    }
}

async fn handle_ws_text(app: &AppHandle, state: &Arc<HaierState>, text: &str) {
    let Ok(message) = serde_json::from_str::<Value>(text) else { return; };
    if message["topic"].as_str() != Some("GenMsgDown") {
        return;
    }
    let content = &message["content"];
    let business = content["businType"].as_str().unwrap_or("").to_string();
    let Ok(payload) = base64::engine::general_purpose::STANDARD.decode(content["data"].as_str().unwrap_or("")) else { return; };
    match business.as_str() {
        "DigitalModel" => {
            let Ok(outer) = serde_json::from_slice::<Value>(&payload) else { return; };
            let device_id = outer["dev"].as_str().unwrap_or("").to_string();
            let Ok(args) = base64::engine::general_purpose::STANDARD.decode(outer["args"].as_str().unwrap_or("")) else { return; };
            let mut decoder = GzDecoder::new(&args[..]);
            let mut raw = Vec::new();
            if decoder.read_to_end(&mut raw).is_err() {
                return;
            }
            let Ok(model) = serde_json::from_slice::<Value>(&raw) else { return; };
            let Some(list) = model["attributes"].as_array() else { return; };
            let mut changed = false;
            {
                let mut inner = state.inner.lock().await;
                if let Some(device) = inner.devices.iter_mut().find(|device| device.id == device_id) {
                    for item in list {
                        if item.get("value").is_none() {
                            continue;
                        }
                        if let Some(parsed) = parse_attribute(item) {
                            if let Some(existing) = device.attributes.iter_mut().find(|attribute| attribute.name == parsed.name) {
                                if existing.value != parsed.value || existing.desc != parsed.desc {
                                    existing.value = parsed.value.clone();
                                    existing.desc = parsed.desc.clone();
                                    changed = true;
                                }
                            }
                        }
                    }
                }
            }
            if changed {
                emit(app);
            }
        }
        "DevOnlineNotify" | "DevOfflineNotify" => {
            let online = business == "DevOnlineNotify";
            let Ok(data) = serde_json::from_slice::<Value>(&payload) else { return; };
            let Some(ids) = data["devs"].as_array() else { return; };
            let mut changed = false;
            {
                let mut inner = state.inner.lock().await;
                for id in ids {
                    let Some(id) = id.as_str() else { continue; };
                    if let Some(device) = inner.devices.iter_mut().find(|device| device.id == id) {
                        if device.online != online {
                            device.online = online;
                            changed = true;
                        }
                    }
                }
            }
            if changed {
                emit(app);
            }
        }
        _ => {}
    }
}

async fn mark_disconnected(app: &AppHandle, state: &Arc<HaierState>, error: Option<String>) {
    {
        let mut inner = state.inner.lock().await;
        inner.connected = false;
        if let Some(error) = error {
            inner.error = Some(error);
        }
    }
    *state.commands.lock().await = None;
    emit(app);
}

async fn gateway_loop(app: AppHandle, state: Arc<HaierState>) {
    loop {
        let account = { state.inner.lock().await.account.clone() };
        let Some(account) = account else {
            state.wake.notified().await;
            continue;
        };
        let account = match ensure_account(&state, account).await {
            Ok(account) => account,
            Err(error) => {
                mark_disconnected(&app, &state, Some(error)).await;
                tokio::time::sleep(Duration::from_secs(15)).await;
                continue;
            }
        };
        let addr = match api_gateway(&account).await {
            Ok(addr) => addr,
            Err(error) => {
                mark_disconnected(&app, &state, Some(error)).await;
                tokio::time::sleep(Duration::from_secs(15)).await;
                continue;
            }
        };
        let ag_client_id = random_hex(32);
        let url = format!("{addr}/userag?token={}&agClientId={}", account.token, ag_client_id);
        let (mut ws, _) = match tokio_tungstenite::connect_async(url.as_str()).await {
            Ok(pair) => pair,
            Err(error) => {
                mark_disconnected(&app, &state, Some(format!("海尔网关连接失败：{error}"))).await;
                tokio::time::sleep(Duration::from_secs(15)).await;
                continue;
            }
        };
        let (sender, mut receiver) = mpsc::unbounded_channel::<(String, Value)>();
        {
            let mut inner = state.inner.lock().await;
            inner.connected = true;
            inner.error = None;
            drop(inner);
            *state.commands.lock().await = Some(sender);
        }
        emit(&app);
        // 每次连接/重连后先拉取一次最新设备快照，确保订阅前设备列表不为空（否则网关收不到任何推送）。
        refresh_all(&app, &state).await;
        let device_ids: Vec<String> = { state.inner.lock().await.devices.iter().map(|device| device.id.clone()).collect() };
        let subscribe = json!({"agClientId": ag_client_id, "topic": "BoundDevs", "content": {"devs": device_ids}}).to_string();
        if ws.send(tokio_tungstenite::tungstenite::Message::Text(subscribe.into())).await.is_err() {
            mark_disconnected(&app, &state, None).await;
            tokio::time::sleep(Duration::from_secs(5)).await;
            continue;
        }
        let mut heartbeat = tokio::time::interval(Duration::from_secs(60));
        heartbeat.tick().await;
        let mut closing = false;
        loop {
            tokio::select! {
                incoming = ws.next() => {
                    match incoming {
                        Some(Ok(tokio_tungstenite::tungstenite::Message::Text(text))) => handle_ws_text(&app, &state, text.as_str()).await,
                        Some(Ok(tokio_tungstenite::tungstenite::Message::Ping(payload))) => { let _ = ws.send(tokio_tungstenite::tungstenite::Message::Pong(payload)).await; }
                        Some(Ok(tokio_tungstenite::tungstenite::Message::Close(_))) | None => break,
                        Some(Ok(_)) => {}
                        Some(Err(_)) => break,
                    }
                }
                _ = heartbeat.tick() => {
                    let beat = json!({"agClientId": ag_client_id, "topic": "HeartBeat", "content": {"sn": random_hex(32), "duration": 0}}).to_string();
                    if ws.send(tokio_tungstenite::tungstenite::Message::Text(beat.into())).await.is_err() {
                        break;
                    }
                }
                command = receiver.recv() => {
                    match command {
                        Some((device_id, Value::Null)) if device_id == "__close__" => { closing = true; break; }
                        Some((device_id, args)) => {
                            let sn = random_hex(32);
                            let message = json!({
                                "agClientId": ag_client_id,
                                "topic": "BatchCmdReq",
                                "content": {
                                    "trace": random_hex(32),
                                    "sn": sn,
                                    "data": [{"sn": sn, "index": 0, "delaySeconds": 0, "subSn": format!("{sn}:0"), "deviceId": device_id, "cmdArgs": args}]
                                }
                            }).to_string();
                            if ws.send(tokio_tungstenite::tungstenite::Message::Text(message.into())).await.is_err() {
                                break;
                            }
                        }
                        None => break,
                    }
                }
            }
        }
        mark_disconnected(&app, &state, None).await;
        if closing {
            continue;
        }
        tokio::time::sleep(Duration::from_secs(15)).await;
    }
}

pub fn install(app: &AppHandle) {
    let account = load_account();
    let state = Arc::new(HaierState {
        inner: Mutex::new(Inner { account, devices: Vec::new(), connected: false, error: None }),
        commands: Mutex::new(None),
        wake: Notify::new(),
    });
    app.manage(state.clone());
    let gateway_state = state.clone();
    let gateway_app = app.clone();
    tauri::async_runtime::spawn(async move { gateway_loop(gateway_app, gateway_state).await });
    // 部分海尔设备不会主动推送温度等变化，定时向云端拉一次快照，避免界面停留在旧读数。
    let poll_app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(20));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        ticker.tick().await;
        loop {
            ticker.tick().await;
            let active = { state.inner.lock().await.account.is_some() };
            if active {
                refresh_all(&poll_app, &state).await;
            }
        }
    });
}

#[tauri::command]
pub async fn haier_snapshot(state: tauri::State<'_, Arc<HaierState>>) -> Result<HaierSnapshot, String> {
    Ok(state.inner().snapshot().await)
}

#[tauri::command]
pub async fn haier_login(
    app: AppHandle,
    state: tauri::State<'_, Arc<HaierState>>,
    phone: String,
    password: String,
) -> Result<HaierSnapshot, String> {
    let state: Arc<HaierState> = state.inner().clone();
    let phone = phone.trim().to_string();
    if phone.is_empty() || password.is_empty() {
        return Err("请输入海尔账号手机号和密码。".into());
    }
    // 先关掉旧账号的网关连接，再用新账号登录。
    if let Some(sender) = state.commands.lock().await.clone() {
        let _ = sender.send(("__close__".to_string(), Value::Null));
    }
    let client_id = format!("HA{}.cn.{}", random_alnum_upper(10), random_hex(16));
    let account = api_login(&phone, &password, &client_id).await?;
    save_account(&account);
    {
        let mut inner = state.inner.lock().await;
        inner.account = Some(account);
        inner.error = None;
        inner.devices = Vec::new();
    }
    refresh_all(&app, &state).await;
    state.wake.notify_one();
    Ok(state.snapshot().await)
}

#[tauri::command]
pub async fn haier_logout(app: AppHandle, state: tauri::State<'_, Arc<HaierState>>) -> Result<HaierSnapshot, String> {
    let state: Arc<HaierState> = state.inner().clone();
    {
        let mut inner = state.inner.lock().await;
        inner.account = None;
        inner.devices.clear();
        inner.error = None;
    }
    clear_account();
    if let Some(sender) = state.commands.lock().await.clone() {
        let _ = sender.send(("__close__".to_string(), Value::Null));
    }
    emit(&app);
    Ok(state.snapshot().await)
}

#[tauri::command]
pub async fn haier_refresh(app: AppHandle, state: tauri::State<'_, Arc<HaierState>>) -> Result<HaierSnapshot, String> {
    let state: Arc<HaierState> = state.inner().clone();
    if state.inner.lock().await.account.is_none() {
        return Err("请先登录海尔智家。".into());
    }
    refresh_all(&app, &state).await;
    Ok(state.snapshot().await)
}

/// 下发控制指令：values 形如 {"targetTemp": 42} / {"power": true} / {"operationMode": "1"}。
#[tauri::command]
pub async fn haier_set(state: tauri::State<'_, Arc<HaierState>>, device_id: String, values: Value) -> Result<(), String> {
    let Some(map) = values.as_object().cloned() else {
        return Err("控制参数无效。".into());
    };
    if map.is_empty() {
        return Err("控制参数为空。".into());
    }
    let sender = state.commands.lock().await.clone();
    let connected = state.inner.lock().await.connected;
    let Some(sender) = sender.filter(|_| connected) else {
        return Err("海尔网关未连接，请稍后再试。".into());
    };
    sender.send((device_id, Value::Object(map))).map_err(|_| "海尔网关未连接，请稍后再试。".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attribute_kinds_follow_haier_spec() {
        let switch = parse_attribute(&json!({
            "name": "power", "desc": "电源", "value": "false", "readable": true, "writable": true,
            "valueRange": {"type": "LIST", "dataList": [{"data": "true", "desc": "开"}, {"data": "false", "desc": "关"}]}
        })).unwrap();
        assert_eq!(switch.kind, "switch");
        let number = parse_attribute(&json!({
            "name": "targetTemp", "desc": "目标温度", "value": "26", "readable": true, "writable": true,
            "valueRange": {"type": "STEP", "dataStep": {"dataType": "Integer", "minValue": "16", "maxValue": "30", "step": "1"}}
        })).unwrap();
        assert_eq!(number.kind, "number");
        assert_eq!(number.max, Some(30.0));
        let select = parse_attribute(&json!({
            "name": "operationMode", "desc": "模式", "value": "1", "readable": true, "writable": true,
            "valueRange": {"type": "LIST", "dataList": [{"data": "0", "desc": "制冷"}, {"data": "1", "desc": "制热"}, {"data": "2", "desc": "除湿"}]}
        })).unwrap();
        assert_eq!(select.kind, "select");
        assert_eq!(select.options.len(), 3);
        let sensor = parse_attribute(&json!({
            "name": "currentTemperature", "desc": "室内温度", "value": "28", "readable": true, "writable": false,
            "valueRange": {"type": "STEP", "dataStep": {"dataType": "Integer", "minValue": "0", "maxValue": "50", "step": "1"}}
        })).unwrap();
        assert_eq!(sensor.kind, "sensor");
    }

    #[test]
    fn signature_matches_reference_algorithm() {
        let timestamp = "1700000000000";
        let expected = hex(&Sha256::digest(format!("/uds/v1/protected/deviceinfos{APP_ID}{APP_KEY}{timestamp}").as_bytes()));
        assert_eq!(sign("/uds/v1/protected/deviceinfos", "", timestamp), expected);
    }
}