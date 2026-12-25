//! 第三方智能 · 格力空调局域网直连。
//!
//! 格力 Wi-Fi 空调（Gree+ App 接入的机型）在局域网 UDP 7000 端口使用 JSON
//! 协议：先发送 `{"t":"scan"}` 发现设备，再发送 `bind` 绑定拿到本次会话密钥，
//! 随后用 `status` 读取状态、`cmd` 下发控制。协议分两代加密：v1 为
//! AES-128-ECB，v2 为固定 nonce 的 AES-128-GCM，绑定失败时自动回退到 v2。
//! 只做本地直连，不经过格力云端账号。

use aes::cipher::generic_array::GenericArray;
use aes::cipher::{BlockDecrypt, BlockEncrypt, KeyInit};
use aes::Aes128;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use ring::aead;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    net::{Ipv4Addr, SocketAddr},
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{net::UdpSocket, sync::Mutex};
use uuid::Uuid;

const STORE_FILE: &str = "third-party-gree-v1.json";
const CHANGE_EVENT: &str = "gree-changed";
const DEVICE_PORT: u16 = 7000;
const DEFAULT_V1_KEY: &[u8; 16] = b"a3K8Bx%2r8Y7#xDh";
const DEFAULT_V2_KEY: &[u8; 16] = b"{yxAHAY_Lm6pbC/<";
const GCM_NONCE: [u8; 12] = [0x54, 0x40, 0x78, 0x44, 0x49, 0x67, 0x5a, 0x51, 0x6c, 0x5e, 0x63, 0x13];
const GCM_AAD: &[u8] = b"qualcomm-test";
const REPLY_TIMEOUT_SECONDS: u64 = 3;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GreeConfig {
    id: String,
    name: String,
    host: String,
    port: u16,
    mac: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GreeDeviceView {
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
pub struct GreeSnapshot {
    pub devices: Vec<GreeDeviceView>,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredGree {
    pub host: String,
    pub port: u16,
    pub name: String,
    pub mac: String,
    pub model: String,
}

struct Inner {
    configs: Vec<GreeConfig>,
    devices: Vec<GreeDeviceView>,
    error: Option<String>,
}

pub struct GreeState {
    inner: Mutex<Inner>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CipherKind {
    V1,
    V2,
}

fn store_path() -> Option<std::path::PathBuf> {
    crate::app_settings::directory().ok().map(|dir| dir.join(STORE_FILE))
}

fn load_configs() -> Vec<GreeConfig> {
    let Some(path) = store_path() else { return Vec::new() };
    let Ok(bytes) = std::fs::read(path) else { return Vec::new() };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_configs(configs: &[GreeConfig]) -> Result<(), String> {
    let Some(path) = store_path() else { return Err("无法取得本地存储目录。".into()) };
    let bytes = serde_json::to_vec(configs).map_err(|_| "保存格力空调配置失败。".to_string())?;
    crate::app_settings::atomic_write(&path, &bytes).map_err(|_| "保存格力空调配置失败。".to_string())
}

fn aes_ecb(key: &[u8; 16], data: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    if data.is_empty() || data.len() % 16 != 0 {
        return Err("格力协议加密数据长度不正确。".into());
    }
    let cipher = Aes128::new_from_slice(key).map_err(|_| "初始化格力协议加密失败。".to_string())?;
    let mut output = Vec::with_capacity(data.len());
    for chunk in data.chunks(16) {
        let mut block = GenericArray::clone_from_slice(chunk);
        if encrypt {
            cipher.encrypt_block(&mut block);
        } else {
            cipher.decrypt_block(&mut block);
        }
        output.extend_from_slice(&block);
    }
    Ok(output)
}

fn pkcs7_pad(data: &[u8]) -> Vec<u8> {
    let pad = 16 - (data.len() % 16);
    let mut output = data.to_vec();
    output.extend(std::iter::repeat(pad as u8).take(pad));
    output
}

fn pkcs7_unpad(data: &[u8]) -> Result<Vec<u8>, String> {
    let Some(last) = data.last().copied() else { return Err("格力协议返回空数据。".into()) };
    let pad = last as usize;
    if pad == 0 || pad > 16 || pad > data.len() || !data[data.len() - pad..].iter().all(|byte| *byte == last) {
        return Err("格力协议返回数据填充不正确。".into());
    }
    Ok(data[..data.len() - pad].to_vec())
}

fn gcm_encrypt(key: &[u8; 16], plain: &[u8]) -> Result<(Vec<u8>, [u8; 16]), String> {
    let unbound = aead::UnboundKey::new(&aead::AES_128_GCM, key).map_err(|_| "初始化格力 v2 加密失败。".to_string())?;
    let sealing = aead::LessSafeKey::new(unbound);
    let nonce = aead::Nonce::assume_unique_for_key(GCM_NONCE);
    let mut output = plain.to_vec();
    let tag = sealing
        .seal_in_place_separate_tag(nonce, aead::Aad::from(GCM_AAD), &mut output)
        .map_err(|_| "格力 v2 加密失败。".to_string())?;
    let mut tag_bytes = [0_u8; 16];
    tag_bytes.copy_from_slice(tag.as_ref());
    Ok((output, tag_bytes))
}

fn gcm_decrypt(key: &[u8; 16], cipher: &[u8], tag: &[u8]) -> Result<Vec<u8>, String> {
    if tag.len() != 16 {
        return Err("格力 v2 认证标记长度不正确。".into());
    }
    let unbound = aead::UnboundKey::new(&aead::AES_128_GCM, key).map_err(|_| "初始化格力 v2 解密失败。".to_string())?;
    let opening = aead::LessSafeKey::new(unbound);
    let nonce = aead::Nonce::assume_unique_for_key(GCM_NONCE);
    let mut combined = Vec::with_capacity(cipher.len() + tag.len());
    combined.extend_from_slice(cipher);
    combined.extend_from_slice(tag);
    let plain = opening
        .open_in_place(nonce, aead::Aad::from(GCM_AAD), &mut combined)
        .map_err(|_| "格力 v2 解密失败。".to_string())?;
    Ok(plain.to_vec())
}

fn pack_json(bytes: &[u8]) -> Result<Value, String> {
    let text = String::from_utf8_lossy(bytes);
    let Some(end) = text.rfind('}') else { return Err("格力协议返回内容无法识别。".into()) };
    serde_json::from_str(&text[..=end]).map_err(|_| "格力协议返回内容无法解析。".to_string())
}

fn encrypt_pack(kind: CipherKind, key: &[u8; 16], plain: &[u8]) -> Result<(String, Option<String>), String> {
    match kind {
        CipherKind::V1 => {
            let encrypted = aes_ecb(key, &pkcs7_pad(plain), true)?;
            Ok((BASE64.encode(encrypted), None))
        }
        CipherKind::V2 => {
            let (encrypted, tag) = gcm_encrypt(key, plain)?;
            Ok((BASE64.encode(encrypted), Some(BASE64.encode(tag))))
        }
    }
}

fn decrypt_pack(kind: CipherKind, key: &[u8; 16], pack: &str, tag: Option<&str>) -> Result<Value, String> {
    let encrypted = BASE64.decode(pack).map_err(|_| "格力协议返回的密文格式不正确。".to_string())?;
    let plain = match kind {
        CipherKind::V1 => pkcs7_unpad(&aes_ecb(key, &encrypted, false)?)?,
        CipherKind::V2 => {
            let tag = tag.ok_or_else(|| "格力 v2 返回缺少认证标记。".to_string())?;
            let tag = BASE64.decode(tag).map_err(|_| "格力 v2 认证标记格式不正确。".to_string())?;
            gcm_decrypt(key, &encrypted, &tag)?
        }
    };
    pack_json(&plain)
}

fn build_packet(mac: &str, bind: bool, pack: Value, kind: CipherKind, key: &[u8; 16]) -> Result<Value, String> {
    let plain = serde_json::to_vec(&pack).map_err(|_| "无法生成格力协议请求。".to_string())?;
    let (encoded, tag) = encrypt_pack(kind, key, &plain)?;
    let mut packet = json!({
        "cid": "app",
        "i": if bind { 1 } else { 0 },
        "t": "pack",
        "uid": 0,
        "tcid": mac,
        "pack": encoded,
    });
    if let Some(tag) = tag {
        packet["tag"] = Value::String(tag);
    }
    Ok(packet)
}

fn decode_envelope(envelope: &Value, kind: CipherKind, key: &[u8; 16]) -> Option<Value> {
    let pack = envelope.get("pack")?.as_str()?;
    let tag = envelope.get("tag").and_then(Value::as_str);
    if kind == CipherKind::V2 && tag.is_none() {
        return None;
    }
    decrypt_pack(kind, key, pack, tag).ok()
}

fn fallback_decrypt(envelope: &Value) -> Option<Value> {
    decode_envelope(envelope, CipherKind::V1, DEFAULT_V1_KEY)
        .or_else(|| decode_envelope(envelope, CipherKind::V2, DEFAULT_V2_KEY))
}

fn normalize_target(host: &str, port: Option<u16>) -> Result<(String, u16), String> {
    let raw = host.trim();
    if raw.is_empty() {
        return Err("请输入格力空调的 IP 地址。".into());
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
        .map_err(|_| "请输入正确的 IPv4 地址（例如 192.168.1.60）。".to_string())?;
    Ok((resolved, port.or(inline_port).unwrap_or(DEVICE_PORT)))
}

fn mode_label(mode: &str) -> String {
    match mode {
        "auto" => "自动".into(),
        "cool" => "制冷".into(),
        "dry" => "除湿".into(),
        "fan" => "送风".into(),
        "heat" => "制热".into(),
        _ => String::new(),
    }
}

fn mode_code(mode: &str) -> Option<i64> {
    match mode {
        "auto" => Some(0),
        "cool" => Some(1),
        "dry" => Some(2),
        "fan" => Some(3),
        "heat" => Some(4),
        _ => None,
    }
}

fn mode_name(code: i64) -> String {
    match code {
        0 => "auto",
        1 => "cool",
        2 => "dry",
        3 => "fan",
        4 => "heat",
        _ => "",
    }
    .into()
}

fn placeholder(config: &GreeConfig) -> GreeDeviceView {
    GreeDeviceView {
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

fn offline_view(config: &GreeConfig, error: String) -> GreeDeviceView {
    GreeDeviceView {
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

fn snapshot_inner(inner: &Inner) -> GreeSnapshot {
    GreeSnapshot { devices: inner.devices.clone(), error: inner.error.clone() }
}

async fn recv_envelope(socket: &UdpSocket, host: &str, deadline: Instant) -> Option<Value> {
    let mut buffer = [0_u8; 8192];
    while Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(Instant::now());
        match tokio::time::timeout(remaining, socket.recv_from(&mut buffer)).await {
            Ok(Ok((length, from))) => {
                if from.ip().to_string() != host {
                    continue;
                }
                if let Ok(value) = serde_json::from_slice::<Value>(&buffer[..length]) {
                    return Some(value);
                }
            }
            _ => return None,
        }
    }
    None
}

struct Session {
    socket: UdpSocket,
    host: String,
    port: u16,
    mac: String,
    kind: CipherKind,
    key: [u8; 16],
}

fn session_key(pack: &Value, kind: CipherKind) -> Result<[u8; 16], String> {
    let raw = pack
        .get("key")
        .and_then(Value::as_str)
        .ok_or_else(|| "格力空调没有返回会话密钥。".to_string())?;
    let bytes = raw.as_bytes();
    if bytes.len() != 16 {
        return Err("这台格力空调使用了暂不支持的密钥长度，无法继续连接。".into());
    }
    if kind == CipherKind::V1 && !raw.is_ascii() {
        return Err("格力空调返回的会话密钥格式不正确。".into());
    }
    let mut key = [0_u8; 16];
    key.copy_from_slice(bytes);
    Ok(key)
}

async fn bind_session(host: &str, port: u16, mac: &str) -> Result<Session, String> {
    let socket = UdpSocket::bind("0.0.0.0:0")
        .await
        .map_err(|error| format!("创建格力连接套接字失败：{error}"))?;
    let addr: SocketAddr = format!("{host}:{port}").parse().map_err(|_| "格力空调地址不正确。".to_string())?;
    let attempts = [(CipherKind::V1, DEFAULT_V1_KEY), (CipherKind::V2, DEFAULT_V2_KEY)];
    for (kind, default_key) in attempts {
        let packet = build_packet(mac, true, json!({"t": "bind", "mac": mac, "uid": 0}), kind, default_key)?;
        let bytes = serde_json::to_vec(&packet).map_err(|_| "无法发送格力绑定请求。".to_string())?;
        socket
            .send_to(&bytes, addr)
            .await
            .map_err(|error| format!("发送格力绑定请求失败：{error}"))?;
        let deadline = Instant::now() + Duration::from_millis(2200);
        while let Some(envelope) = recv_envelope(&socket, host, deadline).await {
            let Some(pack) = decode_envelope(&envelope, kind, default_key) else { continue };
            if pack.get("t").and_then(Value::as_str).map(|value| value.eq_ignore_ascii_case("bindok")) != Some(true) {
                continue;
            }
            if pack.get("r").and_then(Value::as_i64).is_some_and(|code| code != 200) {
                continue;
            }
            let key = session_key(&pack, kind)?;
            return Ok(Session {
                socket,
                host: host.to_string(),
                port,
                mac: mac.to_string(),
                kind,
                key,
            });
        }
    }
    Err("格力空调没有响应绑定请求（请确认空调已用 Gree+ App 连上 Wi-Fi 且和电脑在同一局域网）。".into())
}

impl Session {
    async fn request(&self, pack: Value) -> Result<Value, String> {
        let packet = build_packet(&self.mac, false, pack, self.kind, &self.key)?;
        let bytes = serde_json::to_vec(&packet).map_err(|_| "无法发送格力请求。".to_string())?;
        let addr: SocketAddr = format!("{}:{}", self.host, self.port)
            .parse()
            .map_err(|_| "格力空调地址不正确。".to_string())?;
        self.socket
            .send_to(&bytes, addr)
            .await
            .map_err(|error| format!("发送格力请求失败：{error}"))?;
        let deadline = Instant::now() + Duration::from_secs(REPLY_TIMEOUT_SECONDS);
        while let Some(envelope) = recv_envelope(&self.socket, &self.host, deadline).await {
            let Some(decoded) = decode_envelope(&envelope, self.kind, &self.key) else { continue };
            let kind = decoded.get("t").and_then(Value::as_str).unwrap_or_default().to_ascii_lowercase();
            if kind == "dat" || kind == "res" {
                return Ok(decoded);
            }
        }
        Err("格力空调没有返回状态（设备可能离线或网络不通）。".into())
    }
}

#[derive(Clone, Debug, Default)]
struct StateProps {
    values: HashMap<String, Value>,
}

impl StateProps {
    fn number(&self, name: &str) -> Option<i64> {
        self.values.get(name).and_then(|value| {
            value.as_i64().or_else(|| value.as_f64().filter(|item| item.is_finite()).map(|item| item.round() as i64))
        })
    }

    fn insert(&mut self, name: &str, value: Value) {
        self.values.insert(name.to_string(), value);
    }

    fn power(&self) -> bool {
        self.number("Pow") == Some(1)
    }

    fn mode(&self) -> String {
        mode_name(self.number("Mod").unwrap_or(-1))
    }

    fn units_fahrenheit(&self) -> bool {
        self.number("TemUn") == Some(1)
    }

    /// 目标温度统一换算为摄氏度。
    fn target_c(&self) -> Option<f32> {
        let raw = self.number("SetTem")?;
        if self.units_fahrenheit() {
            Some((((raw as f32) - 32.0) * 5.0 / 9.0).round())
        } else {
            Some(raw as f32)
        }
    }

    /// 室温：多数机型 `TemSen` 是室温 + 40，老机型直接上报室温。
    fn current_c(&self) -> Option<f32> {
        let raw = self.number("TemSen")?;
        if raw == 0 {
            return None;
        }
        if raw > 50 {
            Some((raw - 40) as f32)
        } else if (-20..=50).contains(&raw) {
            Some(raw as f32)
        } else {
            None
        }
    }
}

fn parse_status(pack: &Value) -> Result<StateProps, String> {
    let columns = pack
        .get("cols")
        .or_else(|| pack.get("opt"))
        .and_then(Value::as_array)
        .ok_or_else(|| "格力空调返回的状态字段无法识别。".to_string())?;
    let values = pack
        .get("dat")
        .or_else(|| pack.get("val"))
        .or_else(|| pack.get("p"))
        .and_then(Value::as_array)
        .ok_or_else(|| "格力空调返回的状态值无法识别。".to_string())?;
    if columns.len() != values.len() {
        return Err("格力空调返回的状态字段数量不匹配。".into());
    }
    let mut state = StateProps::default();
    for (column, value) in columns.iter().zip(values.iter()) {
        if let Some(name) = column.as_str() {
            state.values.insert(name.to_string(), value.clone());
        }
    }
    if state.values.is_empty() {
        return Err("格力空调返回了空状态。".into());
    }
    Ok(state)
}

async fn read_state(session: &Session) -> Result<StateProps, String> {
    let pack = json!({
        "t": "status",
        "mac": session.mac,
        "cols": ["Pow", "Mod", "SetTem", "TemUn", "TemRec", "TemSen"],
    });
    let reply = session.request(pack).await?;
    parse_status(&reply)
}

fn view_from_state(config: &GreeConfig, state: &StateProps) -> GreeDeviceView {
    let mode = state.mode();
    GreeDeviceView {
        id: config.id.clone(),
        name: config.name.clone(),
        host: format!("{}:{}", config.host, config.port),
        online: true,
        power: state.power(),
        mode_label: mode_label(&mode),
        mode,
        target: state.target_c(),
        current: state.current_c(),
        error: None,
    }
}

async fn refresh_config(config: &GreeConfig) -> GreeDeviceView {
    let result = async {
        let session = bind_session(&config.host, config.port, &config.mac).await?;
        read_state(&session).await
    }
    .await;
    match result {
        Ok(state) => view_from_state(config, &state),
        Err(error) => offline_view(config, error),
    }
}

async fn refresh_all(inner: &Mutex<Inner>) -> GreeSnapshot {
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

fn discovery_view(envelope: &Value, host: &str, port: u16) -> Option<DiscoveredGree> {
    let pack = fallback_decrypt(envelope)?;
    let mac = pack
        .get("mac")
        .or_else(|| pack.get("cid"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())?
        .to_string();
    let name = pack
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("格力空调")
        .to_string();
    let model = pack
        .get("model")
        .or_else(|| pack.get("brand"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string();
    Some(DiscoveredGree { host: host.to_string(), port, name, mac, model })
}

async fn scan_devices(timeout: Duration, only_host: Option<(&str, u16)>) -> Result<Vec<DiscoveredGree>, String> {
    let socket = UdpSocket::bind("0.0.0.0:0").await.map_err(|error| format!("创建发现套接字失败：{error}"))?;
    let scan = serde_json::to_vec(&json!({"t": "scan"})).map_err(|_| "无法生成格力发现请求。".to_string())?;
    if let Some((host, port)) = only_host {
        let addr: SocketAddr = format!("{host}:{port}").parse().map_err(|_| "格力空调地址不正确。".to_string())?;
        socket
            .send_to(&scan, addr)
            .await
            .map_err(|error| format!("发送格力发现请求失败：{error}"))?;
    } else {
        socket.set_broadcast(true).map_err(|error| format!("开启局域网广播失败：{error}"))?;
        let mut targets = vec![format!("255.255.255.255:{DEVICE_PORT}")];
        if let Ok(interfaces) = if_addrs::get_if_addrs() {
            for interface in interfaces {
                if let if_addrs::IfAddr::V4(v4) = interface.addr {
                    if v4.ip.is_loopback() {
                        continue;
                    }
                    if let Some(broadcast) = v4.broadcast {
                        targets.push(format!("{broadcast}:{DEVICE_PORT}"));
                    }
                }
            }
        }
        targets.sort();
        targets.dedup();
        for target in &targets {
            let _ = socket.send_to(&scan, target).await;
        }
    }
    let deadline = Instant::now() + timeout;
    let mut found: Vec<DiscoveredGree> = Vec::new();
    let mut seen = HashSet::new();
    let mut buffer = [0_u8; 8192];
    while Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(Instant::now());
        let timeout = remaining.min(Duration::from_millis(500));
        match tokio::time::timeout(timeout, socket.recv_from(&mut buffer)).await {
            Ok(Ok((length, from))) => {
                let Ok(envelope) = serde_json::from_slice::<Value>(&buffer[..length]) else { continue };
                let host = from.ip().to_string();
                if let Some((expected, _)) = only_host {
                    if host != expected {
                        continue;
                    }
                }
                let port = only_host.map(|(_, port)| port).unwrap_or_else(|| from.port().max(DEVICE_PORT));
                if let Some(item) = discovery_view(&envelope, &host, port) {
                    if seen.insert(item.mac.clone()) {
                        found.push(item);
                    }
                }
            }
            Ok(Err(_)) => break,
            Err(_) => { /* 继续等到截止时间 */ }
        }
    }
    Ok(found)
}

async fn probe_new(host: &str, port: Option<u16>, name: &str) -> Result<(GreeConfig, GreeDeviceView), String> {
    let (resolved_host, resolved_port) = normalize_target(host, port)?;
    let found = scan_devices(Duration::from_millis(2200), Some((&resolved_host, resolved_port))).await?;
    let device = found
        .into_iter()
        .next()
        .ok_or_else(|| "没有在指定 IP 发现格力空调（请确认 IP 正确并已用 Gree+ App 连上 Wi-Fi）。".to_string())?;
    let config = GreeConfig {
        id: Uuid::new_v4().to_string(),
        name: if name.trim().is_empty() { device.name } else { name.trim().to_string() },
        host: resolved_host,
        port: resolved_port,
        mac: device.mac,
    };
    let view = refresh_config(&config).await;
    if !view.online {
        return Err(view.error.unwrap_or_else(|| "无法读取格力空调状态。".into()));
    }
    Ok((config, view))
}

pub fn install(app: &AppHandle) {
    let configs = load_configs();
    let devices = configs.iter().map(placeholder).collect();
    app.manage(Arc::new(GreeState {
        inner: Mutex::new(Inner { configs, devices, error: None }),
    }));
}

#[tauri::command]
pub async fn gree_snapshot(state: tauri::State<'_, Arc<GreeState>>) -> Result<GreeSnapshot, String> {
    Ok(refresh_all(&state.inner).await)
}

#[tauri::command]
pub async fn gree_refresh(
    app: AppHandle,
    state: tauri::State<'_, Arc<GreeState>>,
) -> Result<GreeSnapshot, String> {
    let snapshot = refresh_all(&state.inner).await;
    let _ = app.emit(CHANGE_EVENT, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn gree_discover() -> Result<Vec<DiscoveredGree>, String> {
    scan_devices(Duration::from_millis(2500), None).await
}

#[tauri::command]
pub async fn gree_add(
    app: AppHandle,
    state: tauri::State<'_, Arc<GreeState>>,
    host: String,
    name: String,
    port: Option<u16>,
) -> Result<GreeSnapshot, String> {
    let (config, view) = probe_new(&host, port, &name).await?;
    let mut inner = state.inner.lock().await;
    if inner
        .configs
        .iter()
        .any(|item| item.mac.eq_ignore_ascii_case(&config.mac) || (item.host == config.host && item.port == config.port))
    {
        return Err("这台格力空调已经添加过了。".into());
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
pub async fn gree_remove(
    app: AppHandle,
    state: tauri::State<'_, Arc<GreeState>>,
    id: String,
) -> Result<GreeSnapshot, String> {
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
pub async fn gree_control(
    app: AppHandle,
    state: tauri::State<'_, Arc<GreeState>>,
    id: String,
    power: Option<bool>,
    mode: Option<String>,
    target: Option<f32>,
) -> Result<GreeSnapshot, String> {
    let config = {
        let inner = state.inner.lock().await;
        inner
            .configs
            .iter()
            .find(|item| item.id == id)
            .cloned()
            .ok_or_else(|| "找不到这台格力空调，请刷新后重试。".to_string())?
    };
    let session = bind_session(&config.host, config.port, &config.mac).await?;
    let current = read_state(&session).await?;
    let next_power = power.unwrap_or_else(|| current.power());
    let next_mode = match mode.as_deref() {
        Some(value) if !value.is_empty() => {
            if mode_code(value).is_none() {
                return Err("不支持的模式，可选：auto / cool / dry / heat / fan。".into());
            }
            value.to_string()
        }
        _ => current.mode(),
    };
    if next_mode.is_empty() {
        return Err("没有读取到空调当前模式，请先刷新状态再试。".into());
    }
    let requested_target = target.unwrap_or_else(|| current.target_c().unwrap_or(26.0));
    if !(16.0..=30.0).contains(&requested_target) {
        return Err("设定温度需要在 16℃ 到 30℃ 之间。".into());
    }
    let target_c = requested_target.round().clamp(16.0, 30.0);
    let set_tem = if current.units_fahrenheit() {
        (target_c * 9.0 / 5.0 + 32.0).round() as i64
    } else {
        target_c as i64
    };
    let mut next = current.clone();
    next.insert("Pow", json!(if next_power { 1 } else { 0 }));
    next.insert("Mod", json!(mode_code(&next_mode).unwrap_or(1)));
    next.insert("SetTem", json!(set_tem));
    if next.values.contains_key("TemRec") {
        next.insert("TemRec", json!(0));
    }
    let writable = ["Pow", "Mod", "SetTem", "TemUn", "TemRec", "WdSpd"];
    let mut names = Vec::new();
    let mut values = Vec::new();
    for name in writable {
        if let Some(value) = next.values.get(name) {
            names.push(Value::String(name.to_string()));
            values.push(value.clone());
        }
    }
    let reply = session
        .request(json!({"t": "cmd", "mac": config.mac, "opt": names, "p": values}))
        .await?;
    if let Some(code) = reply.get("r").and_then(Value::as_i64) {
        if code != 200 {
            return Err(format!("格力空调拒绝了这次设置（错误码 {code}）。"));
        }
    }
    let state_after = read_state(&session).await?;
    let view = view_from_state(&config, &state_after);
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
    fn encrypts_v1_packets_like_reference() {
        let (encoded, tag) = encrypt_pack(CipherKind::V1, DEFAULT_V1_KEY, br#"{"t":"status"}"#).unwrap();
        assert_eq!(encoded, "3eNkRYk1kbWi4A8ZcN7CqQ==");
        assert!(tag.is_none());
        let decoded = decrypt_pack(CipherKind::V1, DEFAULT_V1_KEY, &encoded, None).unwrap();
        assert_eq!(decoded["t"], "status");
    }

    #[test]
    fn encrypts_v2_packets_like_reference() {
        let (encoded, tag) = encrypt_pack(CipherKind::V2, DEFAULT_V2_KEY, br#"{"t": "status"}"#).unwrap();
        assert_eq!(encoded, "JtoKliwv64On54jCKWsI");
        assert_eq!(tag.as_deref(), Some("Wh1flpKHFF27tZflZpeQCQ=="));
        let decoded = decrypt_pack(CipherKind::V2, DEFAULT_V2_KEY, &encoded, tag.as_deref()).unwrap();
        assert_eq!(decoded["t"], "status");
    }

    #[test]
    fn parses_status_columns_and_temperature_offset() {
        let pack = json!({
            "t": "dat",
            "cols": ["Pow", "Mod", "SetTem", "TemUn", "TemRec", "TemSen"],
            "dat": [1, 1, 24, 0, 0, 66],
        });
        let state = parse_status(&pack).unwrap();
        assert!(state.power());
        assert_eq!(state.mode(), "cool");
        assert_eq!(state.target_c(), Some(24.0));
        assert_eq!(state.current_c(), Some(26.0));

        let legacy = json!({"t": "dat", "cols": ["Pow", "Mod", "SetTem", "TemSen"], "dat": [0, 4, 22, 27]});
        let state = parse_status(&legacy).unwrap();
        assert!(!state.power());
        assert_eq!(state.mode(), "heat");
        assert_eq!(state.current_c(), Some(27.0));
    }

    #[test]
    fn normalizes_targets() {
        assert_eq!(normalize_target("192.168.1.60", None).unwrap(), ("192.168.1.60".into(), 7000));
        assert_eq!(normalize_target("192.168.1.60:7001", None).unwrap(), ("192.168.1.60".into(), 7001));
        assert!(normalize_target("not-an-ip", None).is_err());
    }
}