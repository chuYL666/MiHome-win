//! 第三方智能 · 萤石 / 海康局域网摄像头。
//!
//! 支持手动添加 RTSP 摄像头（主机、端口、用户名、密码、码流路径）以及
//! ONVIF WS-Discovery 局域网发现；探测通过 RTSP OPTIONS / DESCRIBE 完成，
//! 兼容 Basic 与 Digest 认证。摄像头密码只保存在本机，不下发到前端。

use base64::Engine as _;
use md5::{Digest as _, Md5};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpStream, UdpSocket},
    sync::Mutex,
};
use uuid::Uuid;

const STORE_FILE: &str = "third-party-lan-cameras-v1.json";
const CHANGE_EVENT: &str = "lan-camera-changed";
const DEFAULT_STREAM_PATH: &str = "/Streaming/Channels/101";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LanCamera {
    id: String,
    name: String,
    host: String,
    port: u16,
    username: String,
    password: String,
    stream_path: String,
    vendor: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanCameraView {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub stream_path: String,
    pub vendor: String,
    pub online: bool,
    pub status: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanCameraSnapshot {
    pub cameras: Vec<LanCameraView>,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredCamera {
    pub xaddr: String,
    pub host: String,
    pub port: u16,
    pub name: String,
}

struct StoredCamera {
    camera: LanCamera,
    online: bool,
    status: String,
}

struct Inner {
    cameras: Vec<StoredCamera>,
    error: Option<String>,
}

pub struct LanCameraState {
    inner: Mutex<Inner>,
}

fn store_path() -> Option<std::path::PathBuf> {
    crate::app_settings::directory().ok().map(|dir| dir.join(STORE_FILE))
}

fn load_cameras() -> Vec<StoredCamera> {
    let Some(path) = store_path() else { return Vec::new() };
    let Ok(bytes) = std::fs::read(path) else { return Vec::new() };
    let Ok(cameras) = serde_json::from_slice::<Vec<LanCamera>>(&bytes) else { return Vec::new() };
    cameras
        .into_iter()
        .map(|camera| StoredCamera {
            status: "尚未检测".into(),
            online: false,
            camera,
        })
        .collect()
}

fn save_cameras(cameras: &[StoredCamera]) -> Result<(), String> {
    let Some(path) = store_path() else { return Err("无法取得本地存储目录。".into()) };
    let raw: Vec<LanCamera> = cameras.iter().map(|entry| entry.camera.clone()).collect();
    let bytes = serde_json::to_vec(&raw).map_err(|_| "保存局域网摄像头失败。".to_string())?;
    crate::app_settings::atomic_write(&path, &bytes).map_err(|_| "保存局域网摄像头失败。".to_string())
}

fn emit(app: &AppHandle) {
    let _ = app.emit(CHANGE_EVENT, json!({}));
}

fn snapshot_inner(inner: &Inner) -> LanCameraSnapshot {
    LanCameraSnapshot {
        cameras: inner
            .cameras
            .iter()
            .map(|entry| LanCameraView {
                id: entry.camera.id.clone(),
                name: entry.camera.name.clone(),
                host: entry.camera.host.clone(),
                port: entry.camera.port,
                username: entry.camera.username.clone(),
                stream_path: entry.camera.stream_path.clone(),
                vendor: entry.camera.vendor.clone(),
                online: entry.online,
                status: entry.status.clone(),
            })
            .collect(),
        error: inner.error.clone(),
    }
}

fn random_hex(length: usize) -> String {
    use rand::Rng;
    let mut rng = rand::thread_rng();
    (0..length).map(|_| char::from_digit(rng.gen_range(0..16), 16).unwrap_or('0')).collect()
}

fn md5_hex(input: &str) -> String {
    format!("{:x}", Md5::digest(input.as_bytes()))
}

fn parse_host_port(host: &str, port: u16) -> Result<(String, u16), String> {
    let host = host.trim();
    if host.is_empty() {
        return Err("请输入摄像头 IP 或主机名。".into());
    }
    if let Some(rest) = host.strip_prefix("rtsp://") {
        let authority = rest.split('/').next().unwrap_or("");
        let (name, parsed_port) = match authority.rsplit_once(':') {
            Some((name, port_text)) if port_text.chars().all(|c| c.is_ascii_digit()) && !port_text.is_empty() => {
                (name, port_text.parse::<u16>().unwrap_or(port))
            }
            _ => (authority, port),
        };
        if name.is_empty() {
            return Err("RTSP 地址格式不正确。".into());
        }
        return Ok((name.to_string(), parsed_port));
    }
    Ok((host.to_string(), port))
}

fn normalize_path(path: &str) -> String {
    let path = path.trim();
    if path.is_empty() {
        return DEFAULT_STREAM_PATH.into();
    }
    if path.starts_with('/') { path.to_string() } else { format!("/{path}") }
}

fn parse_response(bytes: &[u8]) -> (u16, String, HashMap<String, String>) {
    let text = String::from_utf8_lossy(bytes);
    let mut lines = text.lines();
    let status = lines
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .unwrap_or(0);
    let mut headers = HashMap::new();
    for line in lines {
        if let Some((key, value)) = line.split_once(':') {
            headers.insert(key.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }
    (status, text.to_string(), headers)
}

async fn rtsp_exchange(
    host: &str,
    port: u16,
    method: &str,
    path: &str,
    authorization: Option<&str>,
) -> Result<(u16, HashMap<String, String>, String), String> {
    let target = format!("rtsp://{host}:{port}{path}");
    let stream = tokio::time::timeout(Duration::from_secs(4), TcpStream::connect((host, port)))
        .await
        .map_err(|_| "连接超时。".to_string())?
        .map_err(|error| format!("无法连接摄像头：{error}"))?;
    let (mut reader, mut writer) = stream.into_split();
    let mut request = format!(
        "{method} {target} RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: MijiaMonitor\r\nAccept: application/sdp\r\n"
    );
    if let Some(value) = authorization {
        request.push_str(&format!("Authorization: {value}\r\n"));
    }
    request.push_str("\r\n");
    writer.write_all(request.as_bytes()).await.map_err(|error| format!("发送请求失败：{error}"))?;
    let mut buffer = vec![0u8; 4096];
    let read = tokio::time::timeout(Duration::from_secs(4), reader.read(&mut buffer))
        .await
        .map_err(|_| "等待摄像头响应超时。".to_string())?
        .map_err(|error| format!("读取响应失败：{error}"))?;
    if read == 0 {
        return Err("摄像头未返回响应。".into());
    }
    let (status, raw, headers) = parse_response(&buffer[..read]);
    Ok((status, headers, raw))
}

fn parse_digest_challenge(header: &str) -> Option<HashMap<String, String>> {
    let rest = header.strip_prefix("Digest ")?.trim();
    let mut values = HashMap::new();
    for part in rest.split(',') {
        let part = part.trim();
        if let Some((key, value)) = part.split_once('=') {
            values.insert(key.trim().to_ascii_lowercase(), value.trim().trim_matches('"').to_string());
        }
    }
    Some(values)
}

fn digest_authorization(
    challenge: &HashMap<String, String>,
    username: &str,
    password: &str,
    method: &str,
    uri: &str,
) -> Option<String> {
    let realm = challenge.get("realm")?;
    let nonce = challenge.get("nonce")?;
    let qop = challenge.get("qop").map(|value| value.split(',').any(|item| item.trim() == "auth"));
    let ha1 = md5_hex(&format!("{username}:{realm}:{password}"));
    let ha2 = md5_hex(&format!("{method}:{uri}"));
    let (response, extra) = if qop == Some(true) {
        let nc = "00000001";
        let cnonce = random_hex(16);
        let response = md5_hex(&format!("{ha1}:{nonce}:{nc}:{cnonce}:auth:{ha2}"));
        (response, format!(", qop=auth, nc={nc}, cnonce=\"{cnonce}\""))
    } else if qop == Some(false) {
        // 服务器只支持 auth-int 时不做自动重试，避免生成错误摘要。
        return None;
    } else {
        (md5_hex(&format!("{ha1}:{nonce}:{ha2}")), String::new())
    };
    let opaque = challenge.get("opaque").map(|value| format!(", opaque=\"{value}\"")).unwrap_or_default();
    Some(format!(
        "Digest username=\"{username}\", realm=\"{realm}\", nonce=\"{nonce}\", uri=\"{uri}\", response=\"{response}\"{extra}{opaque}"
    ))
}

async fn probe_camera(camera: &LanCamera) -> (bool, String) {
    let path = normalize_path(&camera.stream_path);
    match rtsp_exchange(&camera.host, camera.port, "OPTIONS", &path, None).await {
        Ok((200, _, _)) => (true, "可连接".into()),
        Ok((401, headers, _)) => {
            let challenge = headers.get("www-authenticate").cloned().unwrap_or_default();
            if camera.username.is_empty() {
                return (true, "需要账号密码".into());
            }
            let authorization = if challenge.to_ascii_lowercase().starts_with("basic") {
                Some(format!(
                    "Basic {}",
                    base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", camera.username, camera.password))
                ))
            } else if challenge.to_ascii_lowercase().starts_with("digest") {
                parse_digest_challenge(&challenge).and_then(|values| {
                    let uri = format!("rtsp://{}:{}{path}", camera.host, camera.port);
                    digest_authorization(&values, &camera.username, &camera.password, "DESCRIBE", &uri)
                })
            } else {
                None
            };
            let Some(authorization) = authorization else {
                return (true, "需要认证".into());
            };
            match rtsp_exchange(&camera.host, camera.port, "DESCRIBE", &path, Some(&authorization)).await {
                Ok((200, _, _)) => (true, "已通过认证".into()),
                Ok((401 | 403, _, _)) => (true, "账号或密码不正确".into()),
                Ok((status, _, _)) => (true, format!("摄像头返回状态 {status}")),
                Err(error) => (false, error),
            }
        }
        Ok((403, _, _)) => (true, "拒绝访问".into()),
        Ok((status, _, _)) => (true, format!("摄像头返回状态 {status}")),
        Err(error) => (false, error),
    }
}

async fn discover_onvif() -> Result<Vec<DiscoveredCamera>, String> {
    let socket = UdpSocket::bind("0.0.0.0:0").await.map_err(|error| format!("无法创建发现连接：{error}"))?;
    socket.set_broadcast(true).map_err(|error| format!("无法启用广播：{error}"))?;
    let message_id = format!("uuid:{}", Uuid::new_v4());
    let probe = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><e:Envelope xmlns:e=\"http://www.w3.org/2003/05/soap-envelope\" xmlns:w=\"http://schemas.xmlsoap.org/ws/2004/08/addressing\" xmlns:d=\"http://schemas.xmlsoap.org/ws/2005/04/discovery\" xmlns:dn=\"http://www.onvif.org/ver10/network/wsdl\"><e:Header><w:MessageID>{message_id}</w:MessageID><w:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To><w:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header><e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>"
    );
    socket
        .send_to(probe.as_bytes(), "239.255.255.250:3702")
        .await
        .map_err(|error| format!("发送 ONVIF 发现请求失败：{error}"))?;
    let deadline = Instant::now() + Duration::from_secs(2);
    let mut found = Vec::new();
    let mut seen = HashSet::new();
    let mut buffer = vec![0u8; 8192];
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        let Ok(Ok((read, _))) = tokio::time::timeout(remaining, socket.recv_from(&mut buffer)).await else {
            break;
        };
        let text = String::from_utf8_lossy(&buffer[..read]);
        let Some(xaddrs) = extract_xml_tag(&text, "XAddrs") else { continue };
        for xaddr in xaddrs.split_whitespace() {
            let Ok(url) = url::Url::parse(xaddr) else { continue };
            let Some(host) = url.host_str() else { continue };
            let port = url.port().unwrap_or(80);
            let dedupe = format!("{host}:{port}");
            if !seen.insert(dedupe) {
                continue;
            }
            let name = extract_xml_tag(&text, "Name").unwrap_or_else(|| host.to_string());
            found.push(DiscoveredCamera {
                xaddr: xaddr.to_string(),
                host: host.to_string(),
                port,
                name,
            });
        }
    }
    found.sort_by(|a, b| a.host.cmp(&b.host).then(a.port.cmp(&b.port)));
    Ok(found)
}

fn extract_xml_tag(text: &str, tag: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    let tag_lower = tag.to_ascii_lowercase();
    let open_plain = format!("<{tag_lower}>");
    let open_prefixed = format!(":<{tag_lower}>");
    let mut start = None;
    if let Some(index) = lower.find(&open_plain) {
        start = Some((index + open_plain.len(), open_plain.len()));
    } else if let Some(index) = lower.find(&open_prefixed) {
        let open_len = lower[index..].find('>').map(|offset| offset + 1).unwrap_or(0);
        if open_len > 0 {
            start = Some((index + open_len, open_len));
        }
    }
    let (content_start, _) = start?;
    let rest = &lower[content_start..];
    let close_offset = rest.find(&format!("</{}", tag_lower))?;
    let value = text[content_start..content_start + close_offset].trim();
    if value.is_empty() { None } else { Some(value.to_string()) }
}

pub fn install(app: &AppHandle) {
    let state = Arc::new(LanCameraState {
        inner: Mutex::new(Inner { cameras: load_cameras(), error: None }),
    });
    app.manage(state);
}

#[tauri::command]
pub async fn lan_camera_snapshot(state: tauri::State<'_, Arc<LanCameraState>>) -> Result<LanCameraSnapshot, String> {
    let snapshot = snapshot_inner(&*state.inner().inner.lock().await);
    Ok(snapshot)
}

#[tauri::command]
pub async fn lan_camera_save(
    app: AppHandle,
    state: tauri::State<'_, Arc<LanCameraState>>,
    id: Option<String>,
    name: String,
    host: String,
    port: Option<u16>,
    username: String,
    password: String,
    stream_path: String,
    vendor: String,
) -> Result<LanCameraSnapshot, String> {
    let (host, port) = parse_host_port(&host, port.unwrap_or(554))?;
    let name = if name.trim().is_empty() { host.clone() } else { name.trim().to_string() };
    let stream_path = normalize_path(&stream_path);
    let vendor = if vendor.trim().is_empty() { "auto".into() } else { vendor.trim().to_string() };
    let state: Arc<LanCameraState> = state.inner().clone();
    let mut inner = state.inner.lock().await;
    let camera = LanCamera {
        id: id.clone().unwrap_or_else(|| Uuid::new_v4().to_string()),
        name,
        host,
        port,
        username: username.trim().to_string(),
        password,
        stream_path,
        vendor,
    };
    if let Some(existing) = inner.cameras.iter_mut().find(|entry| entry.camera.id == camera.id) {
        existing.camera = camera;
        existing.status = "尚未检测".into();
        existing.online = false;
    } else {
        inner.cameras.push(StoredCamera { camera, online: false, status: "尚未检测".into() });
    }
    save_cameras(&inner.cameras)?;
    inner.error = None;
    drop(inner);
    emit(&app);
    let snapshot = snapshot_inner(&*state.inner.lock().await);
    Ok(snapshot)
}

#[tauri::command]
pub async fn lan_camera_remove(
    app: AppHandle,
    state: tauri::State<'_, Arc<LanCameraState>>,
    id: String,
) -> Result<LanCameraSnapshot, String> {
    let state: Arc<LanCameraState> = state.inner().clone();
    let mut inner = state.inner.lock().await;
    inner.cameras.retain(|entry| entry.camera.id != id);
    save_cameras(&inner.cameras)?;
    inner.error = None;
    drop(inner);
    emit(&app);
    let snapshot = snapshot_inner(&*state.inner.lock().await);
    Ok(snapshot)
}

#[tauri::command]
pub async fn lan_camera_probe(
    app: AppHandle,
    state: tauri::State<'_, Arc<LanCameraState>>,
    id: String,
) -> Result<LanCameraSnapshot, String> {
    let state: Arc<LanCameraState> = state.inner().clone();
    let camera = {
        let inner = state.inner.lock().await;
        inner
            .cameras
            .iter()
            .find(|entry| entry.camera.id == id)
            .map(|entry| entry.camera.clone())
            .ok_or_else(|| "没有找到这台局域网摄像头。".to_string())?
    };
    let (online, status) = probe_camera(&camera).await;
    let mut inner = state.inner.lock().await;
    if let Some(entry) = inner.cameras.iter_mut().find(|entry| entry.camera.id == id) {
        entry.online = online;
        entry.status = status;
    }
    inner.error = None;
    drop(inner);
    emit(&app);
    let snapshot = snapshot_inner(&*state.inner.lock().await);
    Ok(snapshot)
}

#[tauri::command]
pub async fn lan_camera_discover() -> Result<Vec<DiscoveredCamera>, String> {
    discover_onvif().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_rtsp_urls_and_hosts() {
        assert_eq!(parse_host_port("192.168.1.20", 554).unwrap(), ("192.168.1.20".into(), 554));
        assert_eq!(parse_host_port("rtsp://192.168.1.20:8554/live", 554).unwrap(), ("192.168.1.20".into(), 8554));
        assert_eq!(parse_host_port("rtsp://camera.local", 554).unwrap(), ("camera.local".into(), 554));
    }

    #[test]
    fn normalizes_stream_paths() {
        assert_eq!(normalize_path(""), "/Streaming/Channels/101");
        assert_eq!(normalize_path("live"), "/live");
        assert_eq!(normalize_path("/h264/ch1/main/av_stream"), "/h264/ch1/main/av_stream");
    }

    #[test]
    fn extracts_prefixed_onvif_xaddrs() {
        let xml = "<d:XAddrs>http://192.168.1.50/onvif/device_service</d:XAddrs>";
        assert_eq!(extract_xml_tag(xml, "XAddrs").unwrap(), "http://192.168.1.50/onvif/device_service");
    }
}