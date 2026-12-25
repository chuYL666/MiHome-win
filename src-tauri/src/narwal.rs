//! 第三方智能 · 云鲸扫地机器人局域网接入。
//!
//! 支持在局域网 9002 端口提供 WebSocket 二进制协议的云鲸机型（Flow、Flow 2、
//! Freo Z10 Pro/Turbo、Freo Z10 Ultra、Freo X10 Pro、Freo 20、JX 等）。
//! 协议没有鉴权，帧头为 `01 <topic 长度+2> 22 <topic 长度>`，后面是 MQTT 风格
//! 主题和 protobuf 负载；这里手写最小 protobuf 编解码读取电量与工作状态，并
//! 支持暂停、继续、回充、定位以及传统固件的全屋启动。只走本地局域网。

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::{
    net::Ipv4Addr,
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Mutex;
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

const STORE_FILE: &str = "third-party-narwal-v1.json";
const CHANGE_EVENT: &str = "narwal-changed";
const DEFAULT_PORT: u16 = 9002;
const CONNECT_TIMEOUT_SECONDS: u64 = 5;
const STATUS_TIMEOUT_MS: u64 = 2600;
const COMMAND_TIMEOUT_MS: u64 = 5000;

/// 已确认支持本地 WebSocket 协议的云鲸产品 key（来自社区逆向结果）。
const PRODUCT_KEYS: &[&str] = &[
    "QoEsI5qYXO", "QxMSPG6VSO", "iSuVlI1If2", "mkbqaprvrb", "DrzDKQ0MU8",
    "qV6BujoYLz", "hEA7OEshlx", "fjhpiem4ba", "ulonq49mm1", "BYWBPqSxeC",
    "CGjuB6dzq7", "tPQJmoIbEC", "HgArZ7KuJL", "Uuug39n0fD", "CNbforyZWI",
    "E9Q8aDzUbp", "jI5rHi4mKa", "UuTSLsMce4", "88OLXLpkjT", "3rIGshGNAj",
    "7sSZZ4XfTI", "OlkUn3oUCu", "mvlduyye85", "pcbfh2ldvx",
];

const BROADCAST_TOPICS: &[&str] = &[
    "status/robot_base_status",
    "status/working_status",
    "upgrade/upgrade_status",
    "status/download_status",
    "map/display_map",
    "status/time_line_status",
];

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NarwalConfig {
    id: String,
    name: String,
    host: String,
    port: u16,
    #[serde(default)]
    product_key: String,
    #[serde(default)]
    device_id: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NarwalDeviceView {
    pub id: String,
    pub name: String,
    pub host: String,
    pub online: bool,
    pub battery: Option<u8>,
    pub state: String,
    pub state_label: String,
    pub paused: bool,
    pub charging: bool,
    pub area: Option<f32>,
    pub elapsed: Option<u32>,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NarwalSnapshot {
    pub devices: Vec<NarwalDeviceView>,
    pub error: Option<String>,
}

struct Inner {
    configs: Vec<NarwalConfig>,
    devices: Vec<NarwalDeviceView>,
    error: Option<String>,
}

pub struct NarwalState {
    inner: Mutex<Inner>,
}

#[derive(Clone, Debug, Default)]
struct NarwalStatus {
    battery: Option<u8>,
    working_status: Option<i64>,
    paused: bool,
    returning: bool,
    docked_indicator: bool,
    area: Option<f32>,
    elapsed: Option<u32>,
}

#[derive(Clone, Debug)]
enum Wire {
    Varint(u64),
    Bytes(Vec<u8>),
    Fixed32([u8; 4]),
    Fixed64([u8; 8]),
}

fn read_varint(bytes: &[u8], index: &mut usize) -> Option<u64> {
    let mut result = 0_u64;
    let mut shift = 0_u32;
    while *index < bytes.len() && shift < 64 {
        let byte = bytes[*index];
        *index += 1;
        result |= ((byte & 0x7f) as u64) << shift;
        if byte & 0x80 == 0 {
            return Some(result);
        }
        shift += 7;
    }
    None
}

fn encode_varint(value: u64, out: &mut Vec<u8>) {
    let mut value = value;
    loop {
        let byte = (value & 0x7f) as u8;
        value >>= 7;
        if value == 0 {
            out.push(byte);
            break;
        }
        out.push(byte | 0x80);
    }
}

fn encode_varint_field(field: u32, value: u64) -> Vec<u8> {
    let mut out = Vec::new();
    encode_varint(((field << 3) | 0) as u64, &mut out);
    encode_varint(value, &mut out);
    out
}

fn encode_bytes_field(field: u32, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    encode_varint(((field << 3) | 2) as u64, &mut out);
    encode_varint(data.len() as u64, &mut out);
    out.extend_from_slice(data);
    out
}

fn decode_fields(bytes: &[u8]) -> Vec<(u32, Wire)> {
    let mut fields = Vec::new();
    let mut index = 0_usize;
    while index < bytes.len() {
        let Some(key) = read_varint(bytes, &mut index) else { break };
        let field = (key >> 3) as u32;
        let wire_type = (key & 0x7) as u8;
        if field == 0 {
            break;
        }
        match wire_type {
            0 => {
                let Some(value) = read_varint(bytes, &mut index) else { break };
                fields.push((field, Wire::Varint(value)));
            }
            1 => {
                if index + 8 > bytes.len() { break; }
                let mut data = [0_u8; 8];
                data.copy_from_slice(&bytes[index..index + 8]);
                index += 8;
                fields.push((field, Wire::Fixed64(data)));
            }
            2 => {
                let Some(length) = read_varint(bytes, &mut index) else { break };
                let length = length as usize;
                if index + length > bytes.len() { break; }
                fields.push((field, Wire::Bytes(bytes[index..index + length].to_vec())));
                index += length;
            }
            5 => {
                if index + 4 > bytes.len() { break; }
                let mut data = [0_u8; 4];
                data.copy_from_slice(&bytes[index..index + 4]);
                index += 4;
                fields.push((field, Wire::Fixed32(data)));
            }
            _ => break,
        }
    }
    fields
}

fn as_varint(fields: &[(u32, Wire)], field: u32) -> Option<u64> {
    fields.iter().find(|(number, _)| *number == field).and_then(|(_, wire)| match wire {
        Wire::Varint(value) => Some(*value),
        _ => None,
    })
}

fn as_bytes(fields: &[(u32, Wire)], field: u32) -> Option<&[u8]> {
    fields.iter().find(|(number, _)| *number == field).and_then(|(_, wire)| match wire {
        Wire::Bytes(value) => Some(value.as_slice()),
        _ => None,
    })
}

fn as_f32(fields: &[(u32, Wire)], field: u32) -> Option<f32> {
    fields.iter().find(|(number, _)| *number == field).and_then(|(_, wire)| match wire {
        Wire::Fixed32(data) => Some(f32::from_le_bytes(*data)),
        _ => None,
    })
}

fn apply_base_status(bytes: &[u8], status: &mut NarwalStatus) {
    let fields = decode_fields(bytes);
    if let Some(battery) = as_f32(&fields, 2) {
        if battery.is_finite() {
            status.battery = Some(battery.round().clamp(0.0, 100.0) as u8);
        }
    }
    if let Some(wire) = fields.iter().find(|(number, _)| *number == 3).map(|(_, wire)| wire) {
        let nested = match wire {
            Wire::Bytes(data) => Some(data.clone()),
            _ => None,
        };
        if let Some(nested) = nested {
            let sub = decode_fields(&nested[..]);
            if let Some(value) = as_varint(&sub, 1) {
                status.working_status = Some(value as i64);
            }
            status.paused = as_varint(&sub, 2).unwrap_or(0) != 0;
            status.returning = as_varint(&sub, 7).unwrap_or(0) != 0;
            let dock_presence = as_varint(&sub, 3).unwrap_or(0);
            let dock_sub = as_varint(&sub, 10).unwrap_or(0);
            if dock_presence == 1 || dock_presence == 6 || dock_sub == 1 {
                status.docked_indicator = true;
            }
            // 新固件在字段 4=3 时用状态 2 表示正在清扫。
            if status.working_status == Some(2) && as_varint(&sub, 4) == Some(3) {
                status.working_status = Some(3);
            }
        }
    }
    if let Some(value) = as_varint(&fields, 11) {
        if value >= 2 {
            status.docked_indicator = true;
        }
    }
    if let Some(value) = as_varint(&fields, 47) {
        if value == 1 || value == 3 {
            status.docked_indicator = true;
        }
    }
}

fn apply_working_status(bytes: &[u8], status: &mut NarwalStatus) {
    let fields = decode_fields(bytes);
    if let Some(area) = as_f32(&fields, 2) {
        if area.is_finite() && area >= 0.0 {
            status.area = Some((area * 10.0).round() / 10.0);
        }
    }
    if let Some(elapsed) = as_varint(&fields, 3) {
        status.elapsed = Some(elapsed.min(u32::MAX as u64) as u32);
    }
}

fn build_frame(topic: &str, payload: &[u8]) -> Result<Vec<u8>, String> {
    let topic_bytes = topic.as_bytes();
    if topic_bytes.is_empty() || topic_bytes.len() > 255 {
        return Err("云鲸主题长度不正确。".into());
    }
    let mut frame = Vec::with_capacity(topic_bytes.len() + payload.len() + 4);
    frame.push(0x01);
    frame.push((topic_bytes.len() + 2) as u8);
    frame.push(0x22);
    frame.push(topic_bytes.len() as u8);
    frame.extend_from_slice(topic_bytes);
    frame.extend_from_slice(payload);
    Ok(frame)
}

struct ParsedFrame {
    topic: String,
    payload: Vec<u8>,
    response: bool,
}

fn parse_frame(data: &[u8]) -> Option<ParsedFrame> {
    if data.len() < 4 || data[0] != 0x01 {
        return None;
    }
    let tag = data[2];
    if tag != 0x22 && tag != 0x2a {
        return None;
    }
    let topic_len = data[3] as usize;
    if data.len() < 4 + topic_len {
        return None;
    }
    let topic = String::from_utf8_lossy(&data[4..4 + topic_len]).to_string();
    let payload = data[4 + topic_len..].to_vec();
    Some(ParsedFrame { topic, payload, response: tag == 0x2a })
}

fn short_topic(topic: &str) -> String {
    let parts: Vec<&str> = topic.split('/').collect();
    if parts.len() >= 4 {
        parts[3..].join("/")
    } else {
        topic.to_string()
    }
}

fn subscription_payload(duration: u64) -> Vec<u8> {
    let mut out = Vec::new();
    for topic in BROADCAST_TOPICS {
        let mut inner = encode_bytes_field(1, topic.as_bytes());
        inner.extend(encode_varint_field(2, duration));
        out.extend(encode_bytes_field(1, &inner));
    }
    out
}

fn state_name(status: &NarwalStatus) -> (String, bool, bool) {
    let raw = status.working_status.unwrap_or(0);
    let active = matches!(raw, 3 | 4 | 5 | 7 | 17);
    let docked = matches!(raw, 10 | 14) || (raw == 2 && status.docked_indicator);
    if status.paused && active {
        return ("paused".into(), true, false);
    }
    if status.returning || raw == 19 {
        return ("returning".into(), false, false);
    }
    if matches!(raw, 3 | 4 | 5 | 17) {
        return ("cleaning".into(), false, false);
    }
    if raw == 7 {
        return ("mapping".into(), false, false);
    }
    if raw == 99 {
        return ("error".into(), false, false);
    }
    if docked || raw == 1 {
        let charging = raw == 14 || raw == 2 || raw == 10;
        return ("docked".into(), false, charging);
    }
    ("unknown".into(), false, false)
}

fn state_label(state: &str) -> &'static str {
    match state {
        "cleaning" => "清扫中",
        "paused" => "已暂停",
        "returning" => "返回基站中",
        "mapping" => "建图中",
        "docked" => "在基站",
        "error" => "故障",
        _ => "待机",
    }
}

fn store_path() -> Option<std::path::PathBuf> {
    crate::app_settings::directory().ok().map(|dir| dir.join(STORE_FILE))
}

fn load_configs() -> Vec<NarwalConfig> {
    let Some(path) = store_path() else { return Vec::new() };
    let Ok(bytes) = std::fs::read(path) else { return Vec::new() };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_configs(configs: &[NarwalConfig]) -> Result<(), String> {
    let Some(path) = store_path() else { return Err("无法取得本地存储目录。".into()) };
    let bytes = serde_json::to_vec(configs).map_err(|_| "保存云鲸配置失败。".to_string())?;
    crate::app_settings::atomic_write(&path, &bytes).map_err(|_| "保存云鲸配置失败。".to_string())
}

fn normalize_target(host: &str, port: Option<u16>) -> Result<(String, u16), String> {
    let raw = host.trim();
    if raw.is_empty() {
        return Err("请输入云鲸扫地机器人的 IP 地址。".into());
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
        .map_err(|_| "请输入正确的 IPv4 地址（例如 192.168.1.80）。".to_string())?;
    Ok((resolved, port.or(inline_port).unwrap_or(DEFAULT_PORT)))
}

fn placeholder(config: &NarwalConfig) -> NarwalDeviceView {
    NarwalDeviceView {
        id: config.id.clone(),
        name: config.name.clone(),
        host: format!("{}:{}", config.host, config.port),
        online: false,
        battery: None,
        state: String::new(),
        state_label: String::new(),
        paused: false,
        charging: false,
        area: None,
        elapsed: None,
        error: Some("尚未读取状态".into()),
    }
}

fn offline_view(config: &NarwalConfig, error: String) -> NarwalDeviceView {
    NarwalDeviceView {
        id: config.id.clone(),
        name: config.name.clone(),
        host: format!("{}:{}", config.host, config.port),
        online: false,
        battery: None,
        state: String::new(),
        state_label: String::new(),
        paused: false,
        charging: false,
        area: None,
        elapsed: None,
        error: Some(error),
    }
}

fn snapshot_inner(inner: &Inner) -> NarwalSnapshot {
    NarwalSnapshot { devices: inner.devices.clone(), error: inner.error.clone() }
}

async fn read_ws_frame(
    ws: &mut tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
    timeout: Duration,
) -> Option<ParsedFrame> {
    let deadline = Instant::now() + timeout;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return None;
        }
        match tokio::time::timeout(remaining, ws.next()).await {
            Ok(Some(Ok(Message::Binary(data)))) => {
                if let Some(frame) = parse_frame(&data) {
                    return Some(frame);
                }
            }
            Ok(Some(Ok(Message::Ping(payload)))) => {
                let _ = ws.send(Message::Pong(payload)).await;
            }
            Ok(Some(Ok(Message::Close(_)))) | Ok(None) | Ok(Some(Err(_))) => return None,
            Ok(Some(Ok(_))) => continue,
            Err(_) => return None,
        }
    }
}

async fn connect(
    host: &str,
    port: u16,
) -> Result<tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>, String> {
    let url = format!("ws://{host}:{port}");
    match tokio::time::timeout(Duration::from_secs(CONNECT_TIMEOUT_SECONDS), tokio_tungstenite::connect_async(url.as_str())).await {
        Ok(Ok((ws, _))) => Ok(ws),
        Ok(Err(error)) => Err(format!("连接云鲸失败：{error}")),
        Err(_) => Err("连接云鲸超时，请确认机器人在线且与电脑在同一局域网。".into()),
    }
}

/// 通过 `common/get_device_info` 与广播主题拿到产品 key 与设备 ID。
async fn discover_identity(
    ws: &mut tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
) -> Result<(String, String), String> {
    let commands = ["common/get_device_info", "common/active_robot_publish"];
    for key in PRODUCT_KEYS {
        for command in commands {
            let topic = format!("/{key}//{command}");
            if let Ok(frame) = build_frame(&topic, &[]) {
                let _ = ws.send(Message::Binary(frame.into())).await;
            }
        }
    }
    let deadline = Instant::now() + Duration::from_secs(6);
    while Instant::now() < deadline {
        let Some(frame) = read_ws_frame(ws, Duration::from_millis(800)).await else { continue };
        if frame.response {
            let fields = decode_fields(&frame.payload);
            let product_key = as_bytes(&fields, 1)
                .map(|bytes| String::from_utf8_lossy(bytes).trim().to_string())
                .unwrap_or_default();
            let device_id = as_bytes(&fields, 2)
                .map(|bytes| String::from_utf8_lossy(bytes).trim().to_string())
                .unwrap_or_default();
            if !device_id.is_empty() {
                return Ok((if product_key.is_empty() { PRODUCT_KEYS[0].into() } else { product_key }, device_id));
            }
        }
        let parts: Vec<&str> = frame.topic.split('/').collect();
        if parts.len() >= 4 && !parts[2].is_empty() {
            let key = parts[1].to_string();
            if !key.is_empty() {
                return Ok((key, parts[2].to_string()));
            }
        }
    }
    Err("已连接云鲸，但没有拿到设备标识。请确认该机型支持 9002 端口本地协议。".into())
}

async fn fetch_status_with_ws(
    ws: &mut tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
    product_key: &str,
    device_id: &str,
) -> Result<NarwalStatus, String> {
    let prefix = format!("/{product_key}/{device_id}");
    let _ = ws
        .send(Message::Binary(build_frame(&format!("{prefix}/common/notify_app_event"), &encode_varint_field(1, 1))?.into()))
        .await;
    let _ = ws
        .send(Message::Binary(build_frame(&format!("{prefix}/common/active_robot_publish"), &subscription_payload(600))?.into()))
        .await;
    let mut status = NarwalStatus::default();
    let mut got_base = false;
    let deadline = Instant::now() + Duration::from_millis(STATUS_TIMEOUT_MS);
    let mut last_query = Instant::now() - Duration::from_secs(1);
    while Instant::now() < deadline {
        if last_query.elapsed() >= Duration::from_millis(650) {
            let _ = ws
                .send(Message::Binary(build_frame(&format!("{prefix}/status/get_device_base_status"), &[])?.into()))
                .await;
            last_query = Instant::now();
        }
        let Some(frame) = read_ws_frame(ws, Duration::from_millis(450)).await else { continue };
        if frame.response {
            let fields = decode_fields(&frame.payload);
            if let Some(nested) = as_bytes(&fields, 2) {
                if !nested.is_empty() {
                    apply_base_status(nested, &mut status);
                    got_base = true;
                    break;
                }
            }
            continue;
        }
        match short_topic(&frame.topic).as_str() {
            "status/robot_base_status" => {
                apply_base_status(&frame.payload, &mut status);
                got_base = true;
            }
            "status/working_status" => apply_working_status(&frame.payload, &mut status),
            _ => {}
        }
        if got_base && status.working_status.is_some() {
            // 再等一小会儿，拿同一轮的 working_status 进度读数。
            if let Some(frame) = read_ws_frame(ws, Duration::from_millis(180)).await {
                if !frame.response && short_topic(&frame.topic) == "status/working_status" {
                    apply_working_status(&frame.payload, &mut status);
                }
            }
            break;
        }
    }
    if !got_base {
        return Err("机器人已连接，但没有返回状态数据。".into());
    }
    Ok(status)
}

struct Connection {
    ws: tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
    product_key: String,
    device_id: String,
}

async fn open_ready(config: &NarwalConfig) -> Result<Connection, String> {
    let mut ws = connect(&config.host, config.port).await?;
    let (product_key, device_id) = if !config.product_key.is_empty() && !config.device_id.is_empty() {
        (config.product_key.clone(), config.device_id.clone())
    } else {
        discover_identity(&mut ws).await?
    };
    Ok(Connection { ws, product_key, device_id })
}

async fn fetch_state(config: &NarwalConfig) -> Result<(NarwalStatus, String, String), String> {
    let mut connection = open_ready(config).await?;
    let status = fetch_status_with_ws(&mut connection.ws, &connection.product_key, &connection.device_id).await?;
    let _ = connection.ws.close(None).await;
    Ok((status, connection.product_key, connection.device_id))
}

async fn refresh_config(config: &NarwalConfig) -> NarwalDeviceView {
    match tokio::time::timeout(Duration::from_secs(12), fetch_state(config)).await {
        Ok(Ok((status, _, _))) => {
            let (state, paused, charging) = state_name(&status);
            NarwalDeviceView {
                id: config.id.clone(),
                name: config.name.clone(),
                host: format!("{}:{}", config.host, config.port),
                online: true,
                battery: status.battery,
                state_label: state_label(&state).to_string(),
                state,
                paused,
                charging,
                area: status.area,
                elapsed: status.elapsed,
                error: None,
            }
        }
        Ok(Err(error)) => offline_view(config, error),
        Err(_) => offline_view(config, "读取云鲸状态超时。".into()),
    }
}

async fn refresh_all(inner: &Mutex<Inner>) -> NarwalSnapshot {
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

async fn probe_new(host: &str, port: Option<u16>, name: &str) -> Result<(NarwalConfig, NarwalDeviceView), String> {
    let (resolved_host, resolved_port) = normalize_target(host, port)?;
    let mut config = NarwalConfig {
        id: Uuid::new_v4().to_string(),
        name: name.trim().to_string(),
        host: resolved_host.clone(),
        port: resolved_port,
        product_key: String::new(),
        device_id: String::new(),
    };
    let (status, product_key, device_id) = fetch_state(&config).await?;
    config.product_key = product_key;
    config.device_id = device_id;
    if config.name.is_empty() {
        config.name = format!("云鲸扫地机器人 {resolved_host}");
    }
    let (state, paused, charging) = state_name(&status);
    let view = NarwalDeviceView {
        id: config.id.clone(),
        name: config.name.clone(),
        host: format!("{}:{}", config.host, config.port),
        online: true,
        battery: status.battery,
        state_label: state_label(&state).to_string(),
        state,
        paused,
        charging,
        area: status.area,
        elapsed: status.elapsed,
        error: None,
    };
    Ok((config, view))
}

async fn run_command(config: &NarwalConfig, topic: &str, payload: &[u8], timeout: Duration) -> Result<(), String> {
    let mut connection = open_ready(config).await?;
    let full_topic = format!("/{}/{}/{}", connection.product_key, connection.device_id, topic);
    let frame = build_frame(&full_topic, payload)?;
    connection.ws.send(Message::Binary(frame.into())).await.map_err(|error| format!("发送云鲸命令失败：{error}"))?;
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        let Some(frame) = read_ws_frame(&mut connection.ws, deadline.saturating_duration_since(Instant::now()).min(Duration::from_millis(600))).await else { continue };
        if !frame.response {
            continue;
        }
        let fields = decode_fields(&frame.payload);
        if let Some(code) = as_varint(&fields, 1) {
            let _ = connection.ws.close(None).await;
            return match code {
                1 => Ok(()),
                2 => Err("云鲸当前状态不支持这个操作。".into()),
                3 => Err("云鲸已经在执行这个操作。".into()),
                4 => Err("机器人还没准备好（请确认已回到基站后再试）。".into()),
                other => Err(format!("云鲸拒绝了这次操作（代码 {other}）。")),
            };
        }
    }
    let _ = connection.ws.close(None).await;
    Err("云鲸没有响应这次操作，请稍后重试。".into())
}

pub fn install(app: &AppHandle) {
    let configs = load_configs();
    let devices = configs.iter().map(placeholder).collect();
    app.manage(Arc::new(NarwalState {
        inner: Mutex::new(Inner { configs, devices, error: None }),
    }));
}

#[tauri::command]
pub async fn narwal_snapshot(state: tauri::State<'_, Arc<NarwalState>>) -> Result<NarwalSnapshot, String> {
    Ok(refresh_all(&state.inner).await)
}

#[tauri::command]
pub async fn narwal_refresh(
    app: AppHandle,
    state: tauri::State<'_, Arc<NarwalState>>,
) -> Result<NarwalSnapshot, String> {
    let snapshot = refresh_all(&state.inner).await;
    let _ = app.emit(CHANGE_EVENT, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn narwal_add(
    app: AppHandle,
    state: tauri::State<'_, Arc<NarwalState>>,
    host: String,
    name: String,
    port: Option<u16>,
) -> Result<NarwalSnapshot, String> {
    let (config, view) = probe_new(&host, port, &name).await?;
    {
        let mut inner = state.inner.lock().await;
        if inner.configs.iter().any(|item| item.host == config.host && item.port == config.port) {
            return Err("这个 IP 的云鲸机器人已经添加过了。".into());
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
pub async fn narwal_remove(
    app: AppHandle,
    state: tauri::State<'_, Arc<NarwalState>>,
    id: String,
) -> Result<NarwalSnapshot, String> {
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
pub async fn narwal_control(
    app: AppHandle,
    state: tauri::State<'_, Arc<NarwalState>>,
    id: String,
    action: String,
) -> Result<NarwalSnapshot, String> {
    let config = {
        let inner = state.inner.lock().await;
        inner
            .configs
            .iter()
            .find(|item| item.id == id)
            .cloned()
            .ok_or_else(|| "找不到这台云鲸机器人，请刷新后重试。".to_string())?
    };
    match action.as_str() {
        "start" => run_command(&config, "clean/plan/start", &[], Duration::from_millis(COMMAND_TIMEOUT_MS)).await?,
        "pause" => run_command(&config, "task/pause", &[], Duration::from_millis(COMMAND_TIMEOUT_MS)).await?,
        "resume" => run_command(&config, "task/resume", &[], Duration::from_millis(COMMAND_TIMEOUT_MS)).await?,
        "dock" => run_command(&config, "supply/recall", &[], Duration::from_millis(COMMAND_TIMEOUT_MS)).await?,
        "locate" => run_command(&config, "common/yell", &[], Duration::from_millis(COMMAND_TIMEOUT_MS)).await?,
        "stop" => run_command(&config, "task/force_end", &[], Duration::from_secs(15)).await?,
        _ => return Err("不支持的云鲸操作。".into()),
    }
    tokio::time::sleep(Duration::from_millis(600)).await;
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

    fn varint(value: u64) -> Vec<u8> {
        let mut out = Vec::new();
        encode_varint(value, &mut out);
        out
    }

    fn fixed32(value: f32) -> Vec<u8> {
        let mut out = vec![0x15];
        out.extend_from_slice(&value.to_le_bytes());
        out
    }

    #[test]
    fn decodes_base_status_and_working_status() {
        let mut status_payload = Vec::new();
        status_payload.push(0x15);
        status_payload.extend_from_slice(&83.0_f32.to_le_bytes());
        status_payload.extend(encode_bytes_field(3, &[0x08, 0x04, 0x10, 0x01, 0x40, 0x01]));
        let mut status = NarwalStatus::default();
        apply_base_status(&status_payload, &mut status);
        assert_eq!(status.battery, Some(83));
        assert_eq!(status.working_status, Some(4));
        assert!(status.paused);
        assert!(status.returning);
        let working = [fixed32(0.65), encode_varint_field(3, 120)].concat();
        apply_working_status(&working, &mut status);
        assert_eq!(status.elapsed, Some(120));
        assert!((status.area.unwrap() - 0.7).abs() < 0.1);
    }

    #[test]
    fn frames_and_subscriptions_round_trip() {
        let frame = build_frame("/QoEsI5qYXO/abc/status/get_device_base_status", &[]).unwrap();
        let parsed = parse_frame(&frame).unwrap();
        assert!(!parsed.response);
        assert_eq!(short_topic(&parsed.topic), "status/get_device_base_status");
        let subscription = subscription_payload(600);
        assert!(!subscription.is_empty());
        let _ = varint(1);
    }

    #[test]
    fn normalizes_targets() {
        assert_eq!(normalize_target("192.168.1.80", None).unwrap(), ("192.168.1.80".into(), 9002));
        assert_eq!(normalize_target("ws://192.168.1.80:9003/", None).unwrap_or(("".into(), 0)), ("".into(), 0));
        assert!(normalize_target("192.168.1.80:9003", None).is_ok());
    }
}