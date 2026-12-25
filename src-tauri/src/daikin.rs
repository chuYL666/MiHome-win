//! 第三方智能 · 大金空调局域网接入。
//!
//! 大金 Wi-Fi 适配器（BRP069 等经典款）在局域网内提供简单的 HTTP 控制接口，
//! 通过 UDP 30050 广播 `DAIKIN_UDP/common/basic_info` 可自动发现设备；
//! 控制接口为 `/aircon/get_control_info`、`/aircon/get_sensor_info` 与
//! `/aircon/set_control_info`。只支持本地直连，不经过云端账号。

use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::{Ipv4Addr, SocketAddr},
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{net::UdpSocket, sync::Mutex};
use uuid::Uuid;

const STORE_FILE: &str = "third-party-daikin-v1.json";
const CHANGE_EVENT: &str = "daikin-changed";
const DISCOVERY_PROBE: &[u8] = b"DAIKIN_UDP/common/basic_info";
const DISCOVERY_PORT: u16 = 30050;
const HTTP_TIMEOUT_SECONDS: u64 = 4;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DaikinConfig {
    id: String,
    name: String,
    host: String,
    port: u16,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DaikinDeviceView {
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
pub struct DaikinSnapshot {
    pub devices: Vec<DaikinDeviceView>,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredDaikin {
    pub host: String,
    pub port: u16,
    pub name: String,
    pub mac: String,
}

struct Inner {
    configs: Vec<DaikinConfig>,
    devices: Vec<DaikinDeviceView>,
    error: Option<String>,
}

pub struct DaikinState {
    inner: Mutex<Inner>,
}

fn store_path() -> Option<std::path::PathBuf> {
    crate::app_settings::directory().ok().map(|dir| dir.join(STORE_FILE))
}

fn load_configs() -> Vec<DaikinConfig> {
    let Some(path) = store_path() else { return Vec::new() };
    let Ok(bytes) = std::fs::read(path) else { return Vec::new() };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_configs(configs: &[DaikinConfig]) -> Result<(), String> {
    let Some(path) = store_path() else { return Err("无法取得本地存储目录。".into()) };
    let bytes = serde_json::to_vec(configs).map_err(|_| "保存大金空调配置失败。".to_string())?;
    crate::app_settings::atomic_write(&path, &bytes).map_err(|_| "保存大金空调配置失败。".to_string())
}

fn placeholder(config: &DaikinConfig) -> DaikinDeviceView {
    DaikinDeviceView {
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

fn mode_label(mode: &str) -> String {
    match mode {
        "auto" => "自动".into(),
        "dry" => "除湿".into(),
        "cool" => "制冷".into(),
        "heat" => "制热".into(),
        "fan" => "送风".into(),
        _ => String::new(),
    }
}

fn mode_code(mode: &str) -> Option<&'static str> {
    match mode {
        "auto" => Some("0"),
        "dry" => Some("1"),
        "cool" => Some("2"),
        "heat" => Some("3"),
        "fan" => Some("4"),
        _ => None,
    }
}

fn mode_name(raw: &str) -> String {
    match raw {
        "0" => "auto",
        "1" => "dry",
        "2" => "cool",
        "3" => "heat",
        "4" => "fan",
        _ => "",
    }
    .into()
}

fn parse_pairs(body: &str) -> HashMap<String, String> {
    body.trim()
        .split(',')
        .filter_map(|item| item.split_once('='))
        .map(|(key, value)| (key.trim().to_string(), value.trim().to_string()))
        .collect()
}

fn decode_component(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut output = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => {
                output.push(b' ');
                index += 1;
            }
            b'%' if index + 2 < bytes.len() => {
                let high = (bytes[index + 1] as char).to_digit(16);
                let low = (bytes[index + 2] as char).to_digit(16);
                if let (Some(high), Some(low)) = (high, low) {
                    output.push((high * 16 + low) as u8);
                    index += 3;
                } else {
                    output.push(bytes[index]);
                    index += 1;
                }
            }
            byte => {
                output.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&output).trim().to_string()
}

fn normalize_target(host: &str, port: Option<u16>) -> Result<(String, u16), String> {
    let raw = host.trim();
    if raw.is_empty() {
        return Err("请输入大金空调的 IP 地址。".into());
    }
    let without_scheme = raw
        .strip_prefix("http://")
        .or_else(|| raw.strip_prefix("https://"))
        .unwrap_or(raw);
    if without_scheme.contains("https://") || raw.starts_with("https://") {
        return Err("目前只支持大金适配器的 HTTP 本地直连接口（http://IP）。".into());
    }
    let authority = without_scheme.split('/').next().unwrap_or(without_scheme);
    let (host_part, inline_port) = match authority.rsplit_once(':') {
        Some((host, value)) if !host.contains(':') => match value.parse::<u16>() {
            Ok(value) if value > 0 => (host, Some(value)),
            _ => (authority, None),
        },
        _ => (authority, None),
    };
    let host_part = host_part.trim().trim_matches(['[', ']']);
    if host_part.is_empty() {
        return Err("请输入大金空调的 IP 地址。".into());
    }
    let resolved = host_part
        .parse::<Ipv4Addr>()
        .map(|ip| ip.to_string())
        .map_err(|_| "请输入正确的 IPv4 地址（例如 192.168.1.50）。".to_string())?;
    Ok((resolved, port.or(inline_port).unwrap_or(80)))
}

fn base_url(host: &str, port: u16) -> String {
    format!("http://{host}:{port}")
}

async fn get_text(client: &reqwest::Client, url: &str) -> Result<String, String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| format!("连接空调失败：{error}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("空调返回 HTTP {}", status.as_u16()));
    }
    response.text().await.map_err(|error| format!("读取空调响应失败：{error}"))
}

/// 读取大金控制信息；返回 (pow, mode, stemp, f_rate, f_dir, 原始字段)。
#[derive(Clone, Debug)]
struct ControlInfo {
    power: bool,
    mode: String,
    target: f32,
    fan_rate: String,
    fan_direction: String,
    humidity: String,
}

fn parse_control(body: &str) -> Result<ControlInfo, String> {
    let fields = parse_pairs(body);
    if let Some(ret) = fields.get("ret") {
        if ret != "OK" {
            return Err(format!("空调返回错误：{ret}"));
        }
    }
    let power = fields.get("pow").map(|value| value == "1").unwrap_or(false);
    let mode = mode_name(fields.get("mode").map(String::as_str).unwrap_or(""));
    if mode.is_empty() {
        return Err("空调返回的控制信息无法识别（缺少 mode）。".into());
    }
    let target = fields
        .get("stemp")
        .and_then(|value| value.parse::<f32>().ok())
        .ok_or_else(|| "空调返回的控制信息无法识别（缺少 stemp）。".to_string())?;
    Ok(ControlInfo {
        power,
        mode,
        target,
        fan_rate: fields.get("f_rate").cloned().unwrap_or_else(|| "A".into()),
        fan_direction: fields.get("f_dir").cloned().unwrap_or_else(|| "0".into()),
        humidity: fields.get("shum").cloned().unwrap_or_else(|| "0".into()),
    })
}

fn parse_sensor(body: &str) -> Option<f32> {
    let fields = parse_pairs(body);
    if fields.get("ret").map(String::as_str).unwrap_or("OK") != "OK" {
        return None;
    }
    fields.get("htemp").and_then(|value| value.parse::<f32>().ok())
}

async fn refresh_config(client: &reqwest::Client, config: &DaikinConfig) -> DaikinDeviceView {
    let root = base_url(&config.host, config.port);
    let control = match get_text(client, &format!("{root}/aircon/get_control_info")).await {
        Ok(body) => match parse_control(&body) {
            Ok(control) => control,
            Err(error) => return offline_view(config, error),
        },
        Err(error) => return offline_view(config, error),
    };
    let current = get_text(client, &format!("{root}/aircon/get_sensor_info"))
        .await
        .ok()
        .and_then(|body| parse_sensor(&body));
    DaikinDeviceView {
        id: config.id.clone(),
        name: config.name.clone(),
        host: format!("{}:{}", config.host, config.port),
        online: true,
        power: control.power,
        mode_label: mode_label(&control.mode),
        mode: control.mode,
        target: Some(control.target),
        current,
        error: None,
    }
}

fn offline_view(config: &DaikinConfig, error: String) -> DaikinDeviceView {
    DaikinDeviceView {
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

fn snapshot_inner(inner: &Inner) -> DaikinSnapshot {
    DaikinSnapshot {
        devices: inner.devices.clone(),
        error: inner.error.clone(),
    }
}

async fn refresh_all(inner: &Mutex<Inner>) -> DaikinSnapshot {
    let configs = { inner.lock().await.configs.clone() };
    let client = match reqwest::Client::builder().timeout(Duration::from_secs(HTTP_TIMEOUT_SECONDS)).build() {
        Ok(client) => client,
        Err(error) => {
            let mut locked = inner.lock().await;
            locked.error = Some(format!("初始化网络客户端失败：{error}"));
            return snapshot_inner(&locked);
        }
    };
    let views = join_all(configs.iter().map(|config| refresh_config(&client, config))).await;
    let mut locked = inner.lock().await;
    locked.devices = views;
    locked.error = None;
    snapshot_inner(&locked)
}

fn basic_info_name(body: &str) -> String {
    parse_pairs(body)
        .get("name")
        .map(|value| decode_component(value))
        .unwrap_or_default()
}

/// 大金 UDP 发现：向 255.255.255.255:30050 广播，收集 2.5 秒内的回复。
async fn discover_devices() -> Result<Vec<DiscoveredDaikin>, String> {
    let socket = UdpSocket::bind("0.0.0.0:0").await.map_err(|error| format!("创建发现套接字失败：{error}"))?;
    socket.set_broadcast(true).map_err(|error| format!("开启局域网广播失败：{error}"))?;
    let target = SocketAddr::from(([255, 255, 255, 255], DISCOVERY_PORT));
    socket
        .send_to(DISCOVERY_PROBE, target)
        .await
        .map_err(|error| format!("发送大金发现广播失败：{error}"))?;
    let mut found: Vec<DiscoveredDaikin> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let deadline = Instant::now() + Duration::from_millis(2500);
    let mut buffer = vec![0_u8; 2048];
    while Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(Instant::now());
        let timeout = remaining.min(Duration::from_millis(400));
        match tokio::time::timeout(timeout, socket.recv_from(&mut buffer)).await {
            Ok(Ok((length, from))) => {
                let body = String::from_utf8_lossy(&buffer[..length]).to_string();
                let fields = parse_pairs(&body);
                if fields.get("ret").map(String::as_str).unwrap_or("OK") != "OK" {
                    continue;
                }
                let host = from.ip().to_string();
                if !seen.insert(host.clone()) {
                    continue;
                }
                let name = fields
                    .get("name")
                    .map(|value| decode_component(value))
                    .filter(|value| !value.is_empty())
                    .unwrap_or_else(|| "大金空调".into());
                let port = fields
                    .get("port")
                    .and_then(|value| value.parse::<u16>().ok())
                    .unwrap_or(80);
                found.push(DiscoveredDaikin {
                    host,
                    port,
                    name,
                    mac: fields.get("mac").cloned().unwrap_or_default(),
                });
            }
            Ok(Err(_)) => break,
            Err(_) => { /* 继续等待直到截止时间 */ }
        }
    }
    Ok(found)
}

async fn probe_new(host: &str, port: Option<u16>, name: &str) -> Result<(DaikinConfig, DaikinDeviceView), String> {
    let (resolved_host, resolved_port) = normalize_target(host, port)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(HTTP_TIMEOUT_SECONDS))
        .build()
        .map_err(|error| format!("初始化网络客户端失败：{error}"))?;
    let root = base_url(&resolved_host, resolved_port);
    let body = get_text(&client, &format!("{root}/aircon/get_control_info")).await?;
    parse_control(&body)?;
    let discovered_name = get_text(&client, &format!("{root}/common/basic_info"))
        .await
        .ok()
        .map(|body| basic_info_name(&body))
        .unwrap_or_default();
    let fallback = if discovered_name.is_empty() { format!("大金空调 {resolved_host}") } else { discovered_name };
    let config = DaikinConfig {
        id: Uuid::new_v4().to_string(),
        name: if name.trim().is_empty() { fallback } else { name.trim().to_string() },
        host: resolved_host,
        port: resolved_port,
    };
    let view = refresh_config(&client, &config).await;
    if !view.online {
        return Err(view.error.unwrap_or_else(|| "无法读取大金空调状态。".into()));
    }
    Ok((config, view))
}

pub fn install(app: &AppHandle) {
    let configs = load_configs();
    let devices = configs.iter().map(placeholder).collect();
    app.manage(Arc::new(DaikinState {
        inner: Mutex::new(Inner { configs, devices, error: None }),
    }));
}

#[tauri::command]
pub async fn daikin_snapshot(state: tauri::State<'_, Arc<DaikinState>>) -> Result<DaikinSnapshot, String> {
    Ok(refresh_all(&state.inner).await)
}

#[tauri::command]
pub async fn daikin_refresh(
    app: AppHandle,
    state: tauri::State<'_, Arc<DaikinState>>,
) -> Result<DaikinSnapshot, String> {
    let snapshot = refresh_all(&state.inner).await;
    let _ = app.emit(CHANGE_EVENT, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn daikin_discover() -> Result<Vec<DiscoveredDaikin>, String> {
    discover_devices().await
}

#[tauri::command]
pub async fn daikin_add(
    app: AppHandle,
    state: tauri::State<'_, Arc<DaikinState>>,
    host: String,
    name: String,
    port: Option<u16>,
) -> Result<DaikinSnapshot, String> {
    let (config, view) = probe_new(&host, port, &name).await?;
    let mut inner = state.inner.lock().await;
    if inner.configs.iter().any(|item| item.host == config.host && item.port == config.port) {
        return Err("这个 IP 的大金空调已经添加过了。".into());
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
pub async fn daikin_remove(
    app: AppHandle,
    state: tauri::State<'_, Arc<DaikinState>>,
    id: String,
) -> Result<DaikinSnapshot, String> {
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
pub async fn daikin_control(
    app: AppHandle,
    state: tauri::State<'_, Arc<DaikinState>>,
    id: String,
    power: Option<bool>,
    mode: Option<String>,
    target: Option<f32>,
) -> Result<DaikinSnapshot, String> {
    let config = {
        let inner = state.inner.lock().await;
        inner
            .configs
            .iter()
            .find(|item| item.id == id)
            .cloned()
            .ok_or_else(|| "找不到这台大金空调，请刷新后重试。".to_string())?
    };
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(HTTP_TIMEOUT_SECONDS))
        .build()
        .map_err(|error| format!("初始化网络客户端失败：{error}"))?;
    let root = base_url(&config.host, config.port);
    let current_body = get_text(&client, &format!("{root}/aircon/get_control_info")).await?;
    let current = parse_control(&current_body)?;
    let next_power = power.unwrap_or(current.power);
    let next_mode = match mode.as_deref() {
        Some(value) if !value.is_empty() => {
            if mode_code(value).is_none() {
                return Err("不支持的模式，可选：auto / dry / cool / heat / fan。".into());
            }
            value.to_string()
        }
        _ => current.mode.clone(),
    };
    let requested_target = target.unwrap_or(current.target);
    if !(10.0..=32.0).contains(&requested_target) {
        return Err("设定温度需要在 10℃ 到 32℃ 之间。".into());
    }
    let next_target = requested_target.round().clamp(10.0, 32.0) as i32;
    let query = format!(
        "pow={}&mode={}&stemp={}&shum={}&f_rate={}&f_dir={}",
        if next_power { "1" } else { "0" },
        mode_code(&next_mode).unwrap_or("2"),
        next_target,
        current.humidity,
        current.fan_rate,
        current.fan_direction
    );
    let response = get_text(&client, &format!("{root}/aircon/set_control_info?{query}")).await?;
    let fields = parse_pairs(&response);
    if fields.get("ret").map(String::as_str).unwrap_or("OK") != "OK" {
        return Err(format!("空调拒绝了这次设置：{}", fields.get("ret").cloned().unwrap_or_default()));
    }
    let view = refresh_config(&client, &config).await;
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
    fn parses_control_info() {
        let body = "ret=OK,pow=1,mode=2,adv=,stemp=26.0,shum=0,dt1=25.0,f_rate=A,f_dir=0";
        let control = parse_control(body).unwrap();
        assert!(control.power);
        assert_eq!(control.mode, "cool");
        assert_eq!(control.target, 26.0);
        assert_eq!(control.fan_rate, "A");
    }

    #[test]
    fn parses_sensor_and_names() {
        assert_eq!(parse_sensor("ret=OK,htemp=27.5,hhum=-"), Some(27.5));
        let fields = parse_pairs("ret=OK,name=%E5%A4%A7%E9%87%91+%E7%A9%BA%E8%B0%83,mac=aa");
        assert_eq!(decode_component(fields.get("name").unwrap()), "大金 空调");
    }

    #[test]
    fn normalizes_targets() {
        assert_eq!(normalize_target("192.168.1.50", None).unwrap(), ("192.168.1.50".into(), 80));
        assert_eq!(normalize_target("http://192.168.1.50:8080/", Some(81)).unwrap(), ("192.168.1.50".into(), 81));
        assert!(normalize_target("https://192.168.1.50", None).is_err());
        assert!(normalize_target("not-an-ip", None).is_err());
    }
}