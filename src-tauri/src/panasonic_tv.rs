//! 第三方智能 · 松下电视（VIERA）局域网接入。
//!
//! 松下 VIERA 电视在 55000 端口提供本地 SOAP 控制接口（`nrc/control_0` 遥控
//! 按键、`dmr/control_0` 音量与静音），设备信息在 `nrc/ddd.xml`。这里实现
//! 开关机（关机走遥控键，开机走 Wake-on-LAN）、音量、静音、主页/返回/方向键。
//! 需要电视端「远程控制」已开启且与电脑在同一局域网；需要 PIN 配对加密的新款
//! 机型目前只提示不支持。

use serde::{Deserialize, Serialize};
use std::{
    net::{Ipv4Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Mutex;
use uuid::Uuid;

const STORE_FILE: &str = "third-party-panasonic-tv-v1.json";
const CHANGE_EVENT: &str = "panasonic-tv-changed";
const DEFAULT_PORT: u16 = 55000;
const HTTP_TIMEOUT_SECONDS: u64 = 4;
const URN_REMOTE: &str = "panasonic-com:service:p00NetworkControl:1";
const URN_RENDER: &str = "schemas-upnp-org:service:RenderingControl:1";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PanasonicConfig {
    id: String,
    name: String,
    host: String,
    port: u16,
    #[serde(default)]
    mac: String,
    #[serde(default)]
    model: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanasonicTvView {
    pub id: String,
    pub name: String,
    pub host: String,
    pub online: bool,
    pub model: String,
    pub volume: Option<u8>,
    pub muted: bool,
    pub mac: String,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanasonicSnapshot {
    pub devices: Vec<PanasonicTvView>,
    pub error: Option<String>,
}

struct Inner {
    configs: Vec<PanasonicConfig>,
    devices: Vec<PanasonicTvView>,
    error: Option<String>,
}

pub struct PanasonicTvState {
    inner: Mutex<Inner>,
}

#[derive(Debug, Default)]
struct TvInfo {
    model: String,
    mac: String,
    encrypted: bool,
}

fn store_path() -> Option<std::path::PathBuf> {
    crate::app_settings::directory().ok().map(|dir| dir.join(STORE_FILE))
}

fn load_configs() -> Vec<PanasonicConfig> {
    let Some(path) = store_path() else { return Vec::new() };
    let Ok(bytes) = std::fs::read(path) else { return Vec::new() };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_configs(configs: &[PanasonicConfig]) -> Result<(), String> {
    let Some(path) = store_path() else { return Err("无法取得本地存储目录。".into()) };
    let bytes = serde_json::to_vec(configs).map_err(|_| "保存松下电视配置失败。".to_string())?;
    crate::app_settings::atomic_write(&path, &bytes).map_err(|_| "保存松下电视配置失败。".to_string())
}

fn xml_tag(body: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}");
    let start = body.find(&open)?;
    let after = start + open.len();
    let next = body[after..].chars().next()?;
    if !(next.is_whitespace() || next == '>') {
        return None;
    }
    let tag_end = after + body[after..].find('>')?;
    let text_start = tag_end + 1;
    let close = format!("</{tag}>");
    let end = text_start + body[text_start..].find(&close)?;
    let value = body[text_start..end]
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'");
    Some(value.trim().to_string())
}

fn mac_from_udn(udn: &str) -> String {
    let raw = udn.strip_prefix("uuid:").unwrap_or(udn).trim();
    let parts: Vec<&str> = raw.split('-').collect();
    if parts.len() != 5 || parts[2].chars().next() != Some('1') {
        return String::new();
    }
    let node = parts[4].to_ascii_lowercase();
    if node.len() != 12 || !node.chars().all(|c| c.is_ascii_hexdigit()) {
        return String::new();
    }
    node.as_bytes()
        .chunks(2)
        .map(|pair| std::str::from_utf8(pair).unwrap_or("00").to_string())
        .collect::<Vec<_>>()
        .join(":")
}

fn normalize_target(host: &str, port: Option<u16>) -> Result<(String, u16), String> {
    let raw = host.trim();
    if raw.is_empty() {
        return Err("请输入松下电视的 IP 地址。".into());
    }
    let without_scheme = raw.strip_prefix("http://").or_else(|| raw.strip_prefix("https://")).unwrap_or(raw);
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
        .map_err(|_| "请输入正确的 IPv4 地址（例如 192.168.1.90）。".to_string())?;
    Ok((resolved, port.or(inline_port).unwrap_or(DEFAULT_PORT)))
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(HTTP_TIMEOUT_SECONDS))
        .no_proxy()
        .build()
        .map_err(|error| format!("初始化网络客户端失败：{error}"))
}

fn base_url(host: &str, port: u16) -> String {
    format!("http://{host}:{port}")
}

async fn get_url(url: &str) -> Result<String, String> {
    let response = client()?.get(url).send().await.map_err(|_| "电视没有响应，可能已关机或不在同一局域网。".to_string())?;
    if !response.status().is_success() {
        return Err(format!("电视返回异常状态（{}）。", response.status().as_u16()));
    }
    response.text().await.map_err(|_| "读取电视响应失败。".to_string())
}

async fn soap(
    host: &str,
    port: u16,
    path: &str,
    urn: &str,
    action: &str,
    params: &str,
) -> Result<String, String> {
    let body = format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body><m:{action} xmlns:m=\"urn:{urn}\">{params}</m:{action}></s:Body></s:Envelope>"
    );
    let url = format!("{}/{}", base_url(host, port), path);
    let response = client()?
        .post(url)
        .header("Content-Type", "text/xml; charset=utf-8")
        .header("SOAPAction", format!("\"urn:{urn}#{action}\""))
        .body(body)
        .send()
        .await
        .map_err(|_| "电视没有响应，可能已关机或不在同一局域网。".to_string())?;
    if !response.status().is_success() {
        return Err(format!("电视拒绝了这个操作（{}）。", response.status().as_u16()));
    }
    response.text().await.map_err(|_| "读取电视响应失败。".to_string())
}

fn looks_encrypted(body: &str) -> bool {
    body.contains("X_GetEncryptSessionId")
}

async fn fetch_info(host: &str, port: u16) -> Result<TvInfo, String> {
    let ddd = get_url(&format!("{}/nrc/ddd.xml", base_url(host, port))).await?;
    let udn = xml_tag(&ddd, "UDN").unwrap_or_default();
    let model = xml_tag(&ddd, "modelName").unwrap_or_else(|| "Panasonic VIERA".into());
    let mut encrypted = false;
    if let Ok(sdd) = get_url(&format!("{}/nrc/sdd_0.xml", base_url(host, port))).await {
        encrypted = looks_encrypted(&sdd);
    }
    Ok(TvInfo { model, mac: mac_from_udn(&udn), encrypted })
}

async fn fetch_volume(host: &str, port: u16) -> Option<(u8, bool)> {
    let volume_params = "<InstanceID>0</InstanceID><Channel>Master</Channel>";
    let volume_xml = soap(host, port, "dmr/control_0", URN_RENDER, "GetVolume", volume_params).await.ok()?;
    let volume = xml_tag(&volume_xml, "CurrentVolume").and_then(|value| value.parse::<u8>().ok())?;
    let mute_xml = soap(host, port, "dmr/control_0", URN_RENDER, "GetMute", volume_params).await.ok();
    let muted = mute_xml
        .as_deref()
        .and_then(|xml| xml_tag(xml, "CurrentMute"))
        .map(|value| value != "0")
        .unwrap_or(false);
    Some((volume, muted))
}

fn send_key_payload(key: &str) -> String {
    format!("<X_KeyEvent>{key}</X_KeyEvent>")
}

async fn send_key(host: &str, port: u16, key: &str) -> Result<(), String> {
    soap(host, port, "nrc/control_0", URN_REMOTE, "X_SendKey", &send_key_payload(key)).await.map(|_| ())
}

async fn set_volume(host: &str, port: u16, value: u8) -> Result<(), String> {
    let value = value.min(100);
    let params = format!("<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>{value}</DesiredVolume>");
    soap(host, port, "dmr/control_0", URN_RENDER, "SetVolume", &params).await.map(|_| ())
}

async fn set_mute(host: &str, port: u16, muted: bool) -> Result<(), String> {
    let params = format!(
        "<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredMute>{}</DesiredMute>",
        if muted { "1" } else { "0" }
    );
    soap(host, port, "dmr/control_0", URN_RENDER, "SetMute", &params).await.map(|_| ())
}

async fn wake_on_lan(mac: &str) -> Result<(), String> {
    let bytes: Vec<u8> = mac
        .split(':')
        .filter_map(|part| u8::from_str_radix(part, 16).ok())
        .collect();
    if bytes.len() != 6 {
        return Err("没有解析到这台松下电视的 MAC 地址，无法网络唤醒。".into());
    }
    let socket = tokio::net::UdpSocket::bind("0.0.0.0:0").await.map_err(|error| format!("创建唤醒套接字失败：{error}"))?;
    socket.set_broadcast(true).map_err(|error| format!("开启广播失败：{error}"))?;
    let mut packet = vec![0xff_u8; 6];
    for _ in 0..16 {
        packet.extend_from_slice(&bytes);
    }
    for port in [9_u16, 7_u16] {
        let _ = socket.send_to(&packet, SocketAddr::from(([255, 255, 255, 255], port))).await;
    }
    Ok(())
}

fn model_label(model: &str) -> String {
    model.replace('_', " ")
}

fn placeholder(config: &PanasonicConfig) -> PanasonicTvView {
    PanasonicTvView {
        id: config.id.clone(),
        name: config.name.clone(),
        host: format!("{}:{}", config.host, config.port),
        online: false,
        model: model_label(&config.model),
        volume: None,
        muted: false,
        mac: config.mac.clone(),
        error: Some("尚未读取状态".into()),
    }
}

fn offline_view(config: &PanasonicConfig, error: String) -> PanasonicTvView {
    PanasonicTvView {
        id: config.id.clone(),
        name: config.name.clone(),
        host: format!("{}:{}", config.host, config.port),
        online: false,
        model: model_label(&config.model),
        volume: None,
        muted: false,
        mac: config.mac.clone(),
        error: Some(error),
    }
}

fn snapshot_inner(inner: &Inner) -> PanasonicSnapshot {
    PanasonicSnapshot { devices: inner.devices.clone(), error: inner.error.clone() }
}

async fn query_device(config: &PanasonicConfig) -> Result<(TvInfo, Option<(u8, bool)>), String> {
    let info = match fetch_info(&config.host, config.port).await {
        Ok(info) => info,
        Err(error) => return Err(error),
    };
    if info.encrypted {
        return Err("这台松下电视需要 PIN 配对加密，当前版本暂不支持。".into());
    }
    let volume = fetch_volume(&config.host, config.port).await;
    Ok((info, volume))
}

async fn refresh_config(config: &PanasonicConfig) -> PanasonicTvView {
    match tokio::time::timeout(Duration::from_secs(10), query_device(config)).await {
        Ok(Ok((info, volume))) => PanasonicTvView {
            id: config.id.clone(),
            name: config.name.clone(),
            host: format!("{}:{}", config.host, config.port),
            online: true,
            model: if info.model.is_empty() { model_label(&config.model) } else { model_label(&info.model) },
            volume: volume.map(|(value, _)| value),
            muted: volume.map(|(_, muted)| muted).unwrap_or(false),
            mac: if info.mac.is_empty() { config.mac.clone() } else { info.mac.clone() },
            error: None,
        },
        Ok(Err(error)) => offline_view(config, error),
        Err(_) => offline_view(config, "读取松下电视状态超时。".into()),
    }
}

async fn refresh_all(inner: &Mutex<Inner>) -> PanasonicSnapshot {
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

async fn probe_new(host: &str, port: Option<u16>, name: &str) -> Result<(PanasonicConfig, PanasonicTvView), String> {
    let (resolved_host, resolved_port) = normalize_target(host, port)?;
    let mut config = PanasonicConfig {
        id: Uuid::new_v4().to_string(),
        name: name.trim().to_string(),
        host: resolved_host.clone(),
        port: resolved_port,
        mac: String::new(),
        model: String::new(),
    };
    let (info, volume) = query_device(&config).await?;
    config.mac = info.mac;
    config.model = info.model;
    if config.name.is_empty() {
        config.name = format!("松下电视 {resolved_host}");
    }
    let view = PanasonicTvView {
        id: config.id.clone(),
        name: config.name.clone(),
        host: format!("{}:{}", config.host, config.port),
        online: true,
        model: if config.model.is_empty() { "Panasonic VIERA".into() } else { model_label(&config.model) },
        volume: volume.map(|(value, _)| value),
        muted: volume.map(|(_, muted)| muted).unwrap_or(false),
        mac: config.mac.clone(),
        error: None,
    };
    Ok((config, view))
}

fn key_for_action(action: &str) -> Option<&'static str> {
    match action {
        "home" => Some("NRC_HOME-ONOFF"),
        "back" => Some("NRC_RETURN-ONOFF"),
        "up" => Some("NRC_UP-ONOFF"),
        "down" => Some("NRC_DOWN-ONOFF"),
        "left" => Some("NRC_LEFT-ONOFF"),
        "right" => Some("NRC_RIGHT-ONOFF"),
        "ok" => Some("NRC_ENTER-ONOFF"),
        "menu" => Some("NRC_MENU-ONOFF"),
        "play" => Some("NRC_PLAY-ONOFF"),
        "pause" => Some("NRC_PAUSE-ONOFF"),
        "input" => Some("NRC_CHG_INPUT-ONOFF"),
        _ => None,
    }
}

pub fn install(app: &AppHandle) {
    let configs = load_configs();
    let devices = configs.iter().map(placeholder).collect();
    app.manage(Arc::new(PanasonicTvState {
        inner: Mutex::new(Inner { configs, devices, error: None }),
    }));
}

#[tauri::command]
pub async fn panasonic_tv_snapshot(state: tauri::State<'_, Arc<PanasonicTvState>>) -> Result<PanasonicSnapshot, String> {
    Ok(refresh_all(&state.inner).await)
}

#[tauri::command]
pub async fn panasonic_tv_refresh(
    app: AppHandle,
    state: tauri::State<'_, Arc<PanasonicTvState>>,
) -> Result<PanasonicSnapshot, String> {
    let snapshot = refresh_all(&state.inner).await;
    let _ = app.emit(CHANGE_EVENT, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn panasonic_tv_add(
    app: AppHandle,
    state: tauri::State<'_, Arc<PanasonicTvState>>,
    host: String,
    name: String,
    port: Option<u16>,
) -> Result<PanasonicSnapshot, String> {
    let (config, view) = probe_new(&host, port, &name).await?;
    {
        let mut inner = state.inner.lock().await;
        if inner.configs.iter().any(|item| item.host == config.host && item.port == config.port) {
            return Err("这个 IP 的松下电视已经添加过了。".into());
        }
        inner.configs.push(config.clone());
        inner.devices.push(view);
        save_configs(&inner.configs)?;
    }
    let snapshot = refresh_all(&state.inner).await;
    let _ = app.emit(CHANGE_EVENT, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn panasonic_tv_remove(
    app: AppHandle,
    state: tauri::State<'_, Arc<PanasonicTvState>>,
    id: String,
) -> Result<PanasonicSnapshot, String> {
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
pub async fn panasonic_tv_control(
    app: AppHandle,
    state: tauri::State<'_, Arc<PanasonicTvState>>,
    id: String,
    action: String,
    value: Option<f32>,
) -> Result<PanasonicSnapshot, String> {
    let config = {
        let inner = state.inner.lock().await;
        inner
            .configs
            .iter()
            .find(|item| item.id == id)
            .cloned()
            .ok_or_else(|| "找不到这台松下电视，请刷新后重试。".to_string())?
    };
    match action.as_str() {
        "on" => wake_on_lan(&config.mac).await?,
        "off" => send_key(&config.host, config.port, "NRC_POWER-ONOFF").await?,
        "power" => {
            let reachable = fetch_info(&config.host, config.port).await.is_ok();
            if reachable {
                send_key(&config.host, config.port, "NRC_POWER-ONOFF").await?;
            } else {
                wake_on_lan(&config.mac).await?;
            }
        }
        "volume_up" => send_key(&config.host, config.port, "NRC_VOLUP-ONOFF").await?,
        "volume_down" => send_key(&config.host, config.port, "NRC_VOLDOWN-ONOFF").await?,
        "set_volume" => set_volume(&config.host, config.port, value.unwrap_or(20.0).round().clamp(0.0, 100.0) as u8).await?,
        "mute" => {
            let (_, muted) = fetch_volume(&config.host, config.port).await.unwrap_or((0, false));
            let desired = if let Some(value) = value { value > 0.5 } else { !muted };
            set_mute(&config.host, config.port, desired).await?;
        }
        other => {
            let key = key_for_action(other).ok_or_else(|| "不支持的松下电视操作。".to_string())?;
            send_key(&config.host, config.port, key).await?;
        }
    }
    tokio::time::sleep(Duration::from_millis(350)).await;
    let view = refresh_config(&config).await;
    {
        let mut inner = state.inner.lock().await;
        if let Some(slot) = inner.devices.iter_mut().find(|item| item.id == id) {
            *slot = view;
        }
    }
    let snapshot = { let inner = state.inner.lock().await; snapshot_inner(&inner) };
    let _ = app.emit(CHANGE_EVENT, &snapshot);
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_device_info_and_mac() {
        let xml = "<root><device><UDN>uuid:4D454930-0100-1000-8001-D8AFF1123456</UDN><friendlyName>Living_Room_TV</friendlyName><modelName>TX-55HZ1000</modelName></device></root>";
        assert_eq!(xml_tag(xml, "modelName").as_deref(), Some("TX-55HZ1000"));
        assert_eq!(mac_from_udn("uuid:4D454930-0100-1000-8001-D8AFF1123456"), "d8:af:f1:12:34:56");
        assert_eq!(mac_from_udn("uuid:4D454930-0100-4000-8001-D8AFF1123456"), "");
    }

    #[test]
    fn normalizes_targets() {
        assert_eq!(normalize_target("192.168.1.90", None).unwrap(), ("192.168.1.90".into(), 55000));
        assert_eq!(normalize_target("http://192.168.1.90:55001/", None).unwrap(), ("192.168.1.90".into(), 55001));
        assert!(normalize_target("bad", None).is_err());
    }

    #[test]
    fn parses_volume_response() {
        let xml = "<s:Envelope><s:Body><u:GetVolumeResponse><CurrentVolume>18</CurrentVolume></u:GetVolumeResponse></s:Body></s:Envelope>";
        assert_eq!(xml_tag(xml, "CurrentVolume").as_deref(), Some("18"));
    }
}