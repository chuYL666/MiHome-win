//! 第三方智能 · TCL 空调局域网直连。
//!
//! 传统 TCL Wi-Fi 空调（TCL 家 / TCL+ 早期配网机型）在局域网 UDP 10075 端口
//! 提供 XML 控制协议：`SearchDevice` 广播发现设备，`SyncStatusReq` 读取状态，
//! `SetMessage` 下发开关、模式与温度。状态里的温度是华氏度整数加 `DegreeH`
//! 半度标记，这里统一换算成摄氏度。只做本地直连，不需要 TCL 账号；采用 TCL+
//! 云端 TSL 协议的新机型不走这套 UDP 协议。

use serde::{Deserialize, Serialize};
use std::{
    net::{Ipv4Addr, SocketAddr},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{net::UdpSocket, sync::Mutex};
use uuid::Uuid;

const STORE_FILE: &str = "third-party-tcl-ac-v1.json";
const CHANGE_EVENT: &str = "tcl-ac-changed";
const COMMAND_PORT: u16 = 10075;
const LISTEN_PORT: u16 = 10074;
const REPLY_TIMEOUT_MS: u64 = 1800;
const DISCOVERY_WINDOW_MS: u64 = 2500;
static SEQUENCE: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TclConfig {
    id: String,
    name: String,
    host: String,
    port: u16,
    mac: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TclDeviceView {
    pub id: String,
    pub name: String,
    pub host: String,
    pub online: bool,
    pub power: bool,
    pub mode: String,
    pub mode_label: String,
    pub target: Option<f32>,
    pub current: Option<f32>,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TclSnapshot {
    pub devices: Vec<TclDeviceView>,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredTcl {
    pub host: String,
    pub port: u16,
    pub name: String,
    pub mac: String,
}

struct Inner {
    configs: Vec<TclConfig>,
    devices: Vec<TclDeviceView>,
    error: Option<String>,
}

pub struct TclState {
    inner: Mutex<Inner>,
}

#[derive(Clone, Debug, Default)]
struct TclStatus {
    power: Option<bool>,
    mode: Option<String>,
    target: Option<f32>,
    current: Option<f32>,
    mac: Option<String>,
}

fn store_path() -> Option<std::path::PathBuf> {
    crate::app_settings::directory().ok().map(|dir| dir.join(STORE_FILE))
}

fn load_configs() -> Vec<TclConfig> {
    let Some(path) = store_path() else { return Vec::new() };
    let Ok(bytes) = std::fs::read(path) else { return Vec::new() };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_configs(configs: &[TclConfig]) -> Result<(), String> {
    let Some(path) = store_path() else { return Err("无法取得本地存储目录。".into()) };
    let bytes = serde_json::to_vec(configs).map_err(|_| "保存 TCL 空调配置失败。".to_string())?;
    crate::app_settings::atomic_write(&path, &bytes).map_err(|_| "保存 TCL 空调配置失败。".to_string())
}

fn mode_label(mode: &str) -> String {
    match mode {
        "auto" => "自动".into(),
        "cool" => "制冷".into(),
        "heat" => "制热".into(),
        "dry" => "除湿".into(),
        "fan" => "送风".into(),
        _ => String::new(),
    }
}

fn mode_code(mode: &str) -> Option<&'static str> {
    match mode {
        "auto" => Some("8"),
        "cool" => Some("3"),
        "heat" => Some("4"),
        "dry" => Some("2"),
        "fan" => Some("7"),
        _ => None,
    }
}

fn mode_name(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "0" | "fan" => "fan",
        "1" | "3" | "cool" => "cool",
        "2" | "dehumi" | "dry" => "dry",
        "4" | "heat" => "heat",
        "7" => "fan",
        "8" | "selffeel" | "auto" => "auto",
        _ => "",
    }
    .into()
}

fn decode_entities(value: &str) -> String {
    value
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .trim()
        .to_string()
}

/// 取出 `<tag ...>值</tag>` 的文本，或 `<tag value="..."/>` 的 value 属性。
fn tag_value(body: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}");
    let start = body.find(&open)?;
    let after = start + open.len();
    let next = body[after..].chars().next()?;
    if !(next.is_whitespace() || next == '>' || next == '/') {
        return None;
    }
    let tag_end = after + body[after..].find('>')?;
    let attrs = &body[after..tag_end];
    let self_closing = attrs.trim_end().ends_with('/');
    if let Some(value) = attribute_value(attrs, "value") {
        return Some(decode_entities(&value));
    }
    if self_closing {
        return None;
    }
    let text_start = tag_end + 1;
    let close = format!("</{tag}>");
    let relative_end = body[text_start..].find(&close)?;
    let raw = &body[text_start..text_start + relative_end];
    Some(decode_entities(raw))
}

fn attribute_value(attrs: &str, name: &str) -> Option<String> {
    for quote in ['"', '\''] {
        let needle = format!("{name}={quote}");
        if let Some(index) = attrs.find(&needle) {
            let rest = &attrs[index + needle.len()..];
            if let Some(end) = rest.find(quote) {
                return Some(rest[..end].to_string());
            }
        }
    }
    None
}

fn parse_bool(value: &str) -> bool {
    matches!(value.trim().to_ascii_lowercase().as_str(), "on" | "1" | "true" | "yes")
}

fn fahrenheit_to_celsius(value: f32) -> f32 {
    ((value - 32.0) / 1.8 * 10.0).round() / 10.0
}

fn parse_status(raw: &str) -> Option<TclStatus> {
    let message = if let Some(start) = raw.find("<statusUpdateMsg") {
        let start = raw[start..].find('>').map(|offset| start + offset + 1)?;
        let end = raw[start..].find("</statusUpdateMsg>").map(|offset| start + offset)?;
        &raw[start..end]
    } else if let Some(start) = raw.find("<StatusUpdateMsg") {
        let start = raw[start..].find('>').map(|offset| start + offset + 1)?;
        let end = raw[start..].find("</StatusUpdateMsg>").map(|offset| start + offset)?;
        &raw[start..end]
    } else {
        return None;
    };
    let mut status = TclStatus::default();
    if let Some(value) = ["TurnOn", "turnOn", "Power", "power"].iter().find_map(|tag| tag_value(message, tag)) {
        status.power = Some(parse_bool(&value));
    }
    if let Some(value) = ["SetTemp", "setTemp"].iter().find_map(|tag| tag_value(message, tag)) {
        if let Ok(raw) = value.parse::<f32>() {
            let mut celsius = fahrenheit_to_celsius(raw);
            let half = ["DegreeH", "degreeH", "degreeh"]
                .iter()
                .find_map(|tag| tag_value(message, tag))
                .map(|value| parse_bool(&value))
                .unwrap_or(false);
            if half {
                celsius = (celsius + 0.5).round();
            }
            status.target = Some(celsius);
        }
    }
    if let Some(value) = ["InTemp", "inTemp", "IndoorTemp", "indoorTemp"].iter().find_map(|tag| tag_value(message, tag)) {
        if let Ok(raw) = value.parse::<f32>() {
            status.current = Some(fahrenheit_to_celsius(raw));
        }
    }
    if let Some(value) = ["BaseMode", "baseMode", "Mode", "mode"].iter().find_map(|tag| tag_value(message, tag)) {
        let mode = mode_name(&value);
        if !mode.is_empty() {
            status.mode = Some(mode);
        }
    }
    status.mac = attribute_value(raw, "tclid").or_else(|| attribute_value(raw, "devid"));
    Some(status)
}

fn parse_device_info(raw: &str) -> Option<(String, String, u16, String)> {
    if !raw.contains("<deviceInfo") {
        return None;
    }
    let host = ["DevIP", "devIP"].iter().find_map(|tag| tag_value(raw, tag))?;
    let mac = ["DevMAC", "devMac", "devMAC"].iter().find_map(|tag| tag_value(raw, tag)).unwrap_or_default();
    let port = ["DevPort", "devPort"]
        .iter()
        .find_map(|tag| tag_value(raw, tag))
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(COMMAND_PORT);
    let name = ["DevName", "devName", "FriendlyName", "RoomName"]
        .iter()
        .find_map(|tag| tag_value(raw, tag))
        .unwrap_or_default();
    Some((host, mac, port, name))
}

fn placeholder(config: &TclConfig) -> TclDeviceView {
    TclDeviceView {
        id: config.id.clone(),
        name: config.name.clone(),
        host: format!("{}:{}", config.host, config.port),
        online: false,
        power: false,
        mode: String::new(),
        mode_label: String::new(),
        target: None,
        current: None,
        error: Some("尚未读取状态".into()),
    }
}

fn offline_view(config: &TclConfig, error: String) -> TclDeviceView {
    TclDeviceView {
        id: config.id.clone(),
        name: config.name.clone(),
        host: format!("{}:{}", config.host, config.port),
        online: false,
        power: false,
        mode: String::new(),
        mode_label: String::new(),
        target: None,
        current: None,
        error: Some(error),
    }
}

fn snapshot_inner(inner: &Inner) -> TclSnapshot {
    TclSnapshot { devices: inner.devices.clone(), error: inner.error.clone() }
}

fn normalize_target(host: &str, port: Option<u16>) -> Result<(String, u16), String> {
    let raw = host.trim();
    if raw.is_empty() {
        return Err("请输入 TCL 空调的 IP 地址。".into());
    }
    let without_scheme = raw.strip_prefix("http://").unwrap_or(raw);
    let authority = without_scheme.split('/').next().unwrap_or(without_scheme);
    let (host_part, inline_port) = match authority.rsplit_once(':') {
        Some((host, value)) if !host.contains(':') => match value.parse::<u16>() {
            Ok(value) if value > 0 => (host, Some(value)),
            _ => (authority, None),
        },
        _ => (authority, None),
    };
    let resolved = host_part
        .trim()
        .parse::<Ipv4Addr>()
        .map(|ip| ip.to_string())
        .map_err(|_| "请输入正确的 IPv4 地址（例如 192.168.1.70）。".to_string())?;
    Ok((resolved, port.or(inline_port).unwrap_or(COMMAND_PORT)))
}

fn sync_status_request(mac: &str, sequence: u64) -> String {
    let tcl_id = if mac.is_empty() { String::new() } else { format!(" tclid=\"{mac}\"") };
    format!("<msg{tcl_id} msgid=\"SyncStatusReq\" type=\"Notify\" seq=\"{sequence}\"><SyncStatusReq></SyncStatusReq></msg>")
}

fn set_message(mac: &str, items: &[(&str, String)]) -> String {
    let sequence = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let body: String = items.iter().map(|(tag, value)| format!("<{tag}>{value}</{tag}>")).collect();
    format!(
        "<msg tclid=\"{mac}\" msgid=\"SetMessage\" type=\"Control\" seq=\"{sequence}\"><SetMessage>{body}</SetMessage></msg>"
    )
}

/// 在同一个 UDP 套接字上发请求并等待状态广播/应答。
async fn query_raw(host: &str, port: u16, request: &str, timeout: Duration) -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").await.ok()?;
    let target = SocketAddr::new(host.parse::<Ipv4Addr>().ok()?.into(), port);
    socket.send_to(request.as_bytes(), target).await.ok()?;
    let deadline = Instant::now() + timeout;
    let mut buffer = vec![0_u8; 8192];
    while Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(Instant::now());
        match tokio::time::timeout(remaining.min(Duration::from_millis(500)), socket.recv_from(&mut buffer)).await {
            Ok(Ok((length, _from))) => {
                let text = String::from_utf8_lossy(&buffer[..length]).to_string();
                if parse_status(&text).is_some() || parse_device_info(&text).is_some() {
                    return Some(text);
                }
            }
            Ok(Err(_)) => break,
            Err(_) => continue,
        }
    }
    None
}

async fn fetch_status(config: &TclConfig) -> Result<TclStatus, String> {
    let request = sync_status_request(&config.mac, SEQUENCE.fetch_add(1, Ordering::Relaxed));
    let raw = query_raw(&config.host, config.port, &request, Duration::from_millis(REPLY_TIMEOUT_MS))
        .await
        .ok_or_else(|| "空调没有响应，请确认与电脑在同一局域网并已通电。".to_string())?;
    parse_status(&raw).ok_or_else(|| "空调返回的状态无法识别。".to_string())
}

fn view_from_status(config: &TclConfig, status: TclStatus) -> TclDeviceView {
    let mode = status.mode.unwrap_or_default();
    TclDeviceView {
        id: config.id.clone(),
        name: config.name.clone(),
        host: format!("{}:{}", config.host, config.port),
        online: true,
        power: status.power.unwrap_or(false),
        mode_label: mode_label(&mode),
        mode,
        target: status.target,
        current: status.current,
        error: None,
    }
}

async fn refresh_config(config: &TclConfig) -> TclDeviceView {
    match fetch_status(config).await {
        Ok(status) => view_from_status(config, status),
        Err(error) => offline_view(config, error),
    }
}

async fn refresh_all(inner: &Mutex<Inner>) -> TclSnapshot {
    let configs = { inner.lock().await.configs.clone() };
    let mut views = Vec::with_capacity(configs.len());
    for config in &configs {
        views.push(refresh_config(config).await);
    }
    let mut locked = inner.lock().await;
    locked.devices = views;
    locked.error = None;
    snapshot_inner(&locked)
}

async fn discover_devices() -> Result<Vec<DiscoveredTcl>, String> {
    let socket = match UdpSocket::bind(("0.0.0.0", LISTEN_PORT)).await {
        Ok(socket) => socket,
        Err(_) => UdpSocket::bind("0.0.0.0:0").await.map_err(|error| format!("创建发现套接字失败：{error}"))?,
    };
    socket.set_broadcast(true).map_err(|error| format!("开启局域网广播失败：{error}"))?;
    let target = SocketAddr::from(([255, 255, 255, 255], COMMAND_PORT));
    let search = "<message msgid=\"SearchDevice\"></message>";
    let json_search = format!(
        "{{\"msgId\":\"{}\",\"version\":\"123\",\"method\":\"searchReq\"}}",
        1000 + (SEQUENCE.fetch_add(1, Ordering::Relaxed) % 8000)
    );
    socket.send_to(search.as_bytes(), target).await.map_err(|error| format!("发送 TCL 发现广播失败：{error}"))?;
    let _ = socket.send_to(json_search.as_bytes(), target).await;
    let mut found: Vec<DiscoveredTcl> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let deadline = Instant::now() + Duration::from_millis(DISCOVERY_WINDOW_MS);
    let mut buffer = vec![0_u8; 4096];
    while Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(Instant::now());
        match tokio::time::timeout(remaining.min(Duration::from_millis(400)), socket.recv_from(&mut buffer)).await {
            Ok(Ok((length, from))) => {
                let text = String::from_utf8_lossy(&buffer[..length]).to_string();
                if let Some((host, mac, port, name)) = parse_device_info(&text) {
                    let host = if host.is_empty() { from.ip().to_string() } else { host };
                    if !seen.insert(host.clone()) {
                        continue;
                    }
                    found.push(DiscoveredTcl {
                        host,
                        port,
                        name: if name.is_empty() { "TCL 空调".into() } else { name },
                        mac,
                    });
                }
            }
            Ok(Err(_)) => break,
            Err(_) => continue,
        }
    }
    Ok(found)
}

fn encode_temperature(target: f32, fallback: f32) -> (String, String) {
    let target = if (16.0..=31.0).contains(&target) { target } else { fallback };
    let desired_half = (target * 2.0).round() / 2.0;
    let base_f = (target * 1.8 + 32.0).round() as i32;
    let mut chosen = (base_f, 0);
    let mut best_key: Option<(i32, i32, i32, i32)> = None;
    for f_int in (base_f - 3)..=(base_f + 3) {
        for half in 0..=1 {
            let celsius = (f_int as f32 - 32.0) / 1.8 + 0.5 * half as f32;
            let rounded = (celsius * 2.0).round() / 2.0;
            let diff_scaled = ((rounded - desired_half).abs() * 100.0).round() as i32;
            let raw_scaled = ((celsius - target).abs() * 100.0).round() as i32;
            let prefer = if half == 0 && diff_scaled == 0 && raw_scaled <= 25 { 0 } else { 1 };
            let key = (diff_scaled, prefer, raw_scaled, (f_int - base_f).abs());
            if best_key.map(|current| key < current).unwrap_or(true) {
                best_key = Some(key);
                chosen = (f_int, half);
            }
        }
    }
    (chosen.0.to_string(), chosen.1.to_string())
}

async fn probe_new(host: &str, port: Option<u16>, name: &str) -> Result<(TclConfig, TclDeviceView), String> {
    let (resolved_host, resolved_port) = normalize_target(host, port)?;
    let mut config = TclConfig {
        id: Uuid::new_v4().to_string(),
        name: name.trim().to_string(),
        host: resolved_host.clone(),
        port: resolved_port,
        mac: String::new(),
    };
    let request = sync_status_request("", SEQUENCE.fetch_add(1, Ordering::Relaxed));
    let raw = query_raw(&config.host, config.port, &request, Duration::from_millis(REPLY_TIMEOUT_MS))
        .await
        .ok_or_else(|| "这台 TCL 空调没有响应。请确认 IP 正确、与电脑在同一局域网，且机型支持本地 UDP 控制。".to_string())?;
    let status = parse_status(&raw).ok_or_else(|| "空调返回的状态无法识别。".to_string())?;
    if let Some(mac) = status.mac.clone() {
        config.mac = mac;
    }
    if config.name.is_empty() {
        config.name = format!("TCL 空调 {resolved_host}");
    }
    let view = view_from_status(&config, status);
    Ok((config, view))
}

pub fn install(app: &AppHandle) {
    let configs = load_configs();
    let devices = configs.iter().map(placeholder).collect();
    app.manage(Arc::new(TclState {
        inner: Mutex::new(Inner { configs, devices, error: None }),
    }));
}

#[tauri::command]
pub async fn tcl_ac_snapshot(state: tauri::State<'_, Arc<TclState>>) -> Result<TclSnapshot, String> {
    Ok(refresh_all(&state.inner).await)
}

#[tauri::command]
pub async fn tcl_ac_refresh(
    app: AppHandle,
    state: tauri::State<'_, Arc<TclState>>,
) -> Result<TclSnapshot, String> {
    let snapshot = refresh_all(&state.inner).await;
    let _ = app.emit(CHANGE_EVENT, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn tcl_ac_discover() -> Result<Vec<DiscoveredTcl>, String> {
    discover_devices().await
}

#[tauri::command]
pub async fn tcl_ac_add(
    app: AppHandle,
    state: tauri::State<'_, Arc<TclState>>,
    host: String,
    name: String,
    port: Option<u16>,
) -> Result<TclSnapshot, String> {
    let (config, view) = probe_new(&host, port, &name).await?;
    let mut inner = state.inner.lock().await;
    if inner.configs.iter().any(|item| item.host == config.host && item.port == config.port) {
        return Err("这个 IP 的 TCL 空调已经添加过了。".into());
    }
    inner.configs.push(config.clone());
    inner.devices.push(view);
    save_configs(&inner.configs)?;
    let snapshot = snapshot_inner(&inner);
    drop(inner);
    let _ = app.emit(CHANGE_EVENT, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn tcl_ac_remove(
    app: AppHandle,
    state: tauri::State<'_, Arc<TclState>>,
    id: String,
) -> Result<TclSnapshot, String> {
    let mut inner = state.inner.lock().await;
    inner.configs.retain(|item| item.id != id);
    inner.devices.retain(|item| item.id != id);
    save_configs(&inner.configs)?;
    let snapshot = snapshot_inner(&inner);
    drop(inner);
    let _ = app.emit(CHANGE_EVENT, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn tcl_ac_control(
    app: AppHandle,
    state: tauri::State<'_, Arc<TclState>>,
    id: String,
    power: Option<bool>,
    mode: Option<String>,
    target: Option<f32>,
) -> Result<TclSnapshot, String> {
    let config = {
        let inner = state.inner.lock().await;
        inner
            .configs
            .iter()
            .find(|item| item.id == id)
            .cloned()
            .ok_or_else(|| "找不到这台 TCL 空调，请刷新后重试。".to_string())?
    };
    let current = fetch_status(&config).await?;
    let mut items: Vec<(&str, String)> = Vec::new();
    let want_power_off = power == Some(false);
    if want_power_off {
        for (tag, value) in [
            ("optSleepMd", "0"),
            ("optECO", "0"),
            ("optHealthy", "0"),
            ("optSuper", "0"),
            ("optHeat", "0"),
            ("TurnOn", "0"),
        ] {
            items.push((tag, value.to_string()));
        }
    } else {
        let requested_mode = mode.as_deref().filter(|value| !value.is_empty());
        if let Some(value) = requested_mode {
            if mode_code(value).is_none() {
                return Err("不支持的模式，可选：auto / cool / heat / dry / fan。".into());
            }
        }
        if !(16.0..=31.0).contains(&target.unwrap_or(25.0)) && target.is_some() {
            return Err("设定温度需要在 16℃ 到 31℃ 之间。".into());
        }
        if power == Some(true) && requested_mode.is_none() && target.is_none() {
            items.push(("TurnOn", "1".into()));
        }
        if requested_mode.is_some() || target.is_some() {
            let next_mode = requested_mode
                .map(String::from)
                .or_else(|| current.mode.clone())
                .unwrap_or_else(|| "cool".into());
            let next_target = target.or(current.target).unwrap_or(25.0);
            let (set_temp, degree_h) = encode_temperature(next_target, 25.0);
            items.push(("TurnOn", "1".into()));
            if let Some(code) = mode_code(&next_mode) {
                items.push(("BaseMode", code.into()));
            }
            items.push(("SetTemp", set_temp));
            items.push(("DegreeH", degree_h));
            if requested_mode.is_some() {
                items.push(("WindSpeed", "0".into()));
                items.push(("Opt_super", "0".into()));
            } else {
                items.push(("optSuper", "0".into()));
            }
        }
        if items.is_empty() {
            return Err("没有需要修改的参数。".into());
        }
    }
    let payload = set_message(&config.mac, &items);
    let socket = UdpSocket::bind("0.0.0.0:0").await.map_err(|error| format!("创建控制套接字失败：{error}"))?;
    let target_addr = SocketAddr::new(
        config.host.parse::<Ipv4Addr>().map_err(|_| "TCL 空调 IP 地址不正确。".to_string())?.into(),
        config.port,
    );
    socket.send_to(payload.as_bytes(), target_addr).await.map_err(|error| format!("发送 TCL 控制命令失败：{error}"))?;
    tokio::time::sleep(Duration::from_millis(350)).await;
    let view = refresh_config(&config).await;
    {
        let mut inner = state.inner.lock().await;
        if let Some(slot) = inner.devices.iter_mut().find(|item| item.id == id) {
            *slot = view;
        }
        let snapshot = snapshot_inner(&inner);
        drop(inner);
        let _ = app.emit(CHANGE_EVENT, &snapshot);
        Ok(snapshot)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_status_xml() {
        let raw = "<msg tclid=\"aa:bb\" type=\"Notify\"><statusUpdateMsg><TurnOn>on</TurnOn><SetTemp>73</SetTemp><DegreeH>1</DegreeH><InTemp>77</InTemp><BaseMode>3</BaseMode><WindSpeed>0</WindSpeed></statusUpdateMsg></msg>";
        let status = parse_status(raw).unwrap();
        assert_eq!(status.power, Some(true));
        assert_eq!(status.mode.as_deref(), Some("cool"));
        assert!((status.target.unwrap() - 22.8).abs() < 0.5);
        assert!((status.current.unwrap() - 25.0).abs() < 0.1);
        assert_eq!(status.mac.as_deref(), Some("aa:bb"));
    }

    #[test]
    fn parses_device_info_and_attribute_values() {
        let raw = "<deviceInfo><DevIP>192.168.1.70</DevIP><DevMAC>AA:BB:CC</DevMAC><DevPort>10075</DevPort><DevName>客厅空调</DevName></deviceInfo>";
        let (host, mac, port, name) = parse_device_info(raw).unwrap();
        assert_eq!(host, "192.168.1.70");
        assert_eq!(mac, "AA:BB:CC");
        assert_eq!(port, 10075);
        assert_eq!(name, "客厅空调");
        assert_eq!(tag_value("<TurnOn value=\"on\"/>", "TurnOn").as_deref(), Some("on"));
    }

    #[test]
    fn encodes_temperatures_to_integer_fahrenheit() {
        let (temp, half) = encode_temperature(26.0, 25.0);
        assert!((temp.parse::<f32>().unwrap() - 79.0).abs() <= 1.0);
        assert_eq!(half, "0");
        let (temp, half) = encode_temperature(26.5, 25.0);
        let celsius = (temp.parse::<f32>().unwrap() - 32.0) / 1.8 + 0.5 * half.parse::<f32>().unwrap();
        assert!((celsius - 26.5).abs() < 0.3);
    }

    #[test]
    fn normalizes_targets() {
        assert_eq!(normalize_target("192.168.1.70", None).unwrap(), ("192.168.1.70".into(), 10075));
        assert_eq!(normalize_target("http://192.168.1.70:10076/", None).unwrap(), ("192.168.1.70".into(), 10076));
        assert!(normalize_target("not-an-ip", None).is_err());
    }
}