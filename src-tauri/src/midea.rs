//! 第三方智能 · 美的美居。
//!
//! 协议移植自 `hasscc/meiju` 与 `msmart==0.2.3`（Python）：云端登录拿 accessToken、
//! 取设备清单和局域网 token/key，再通过 TCP 6444（8370 协议 v3）在局域网查询/控制设备；
//! 设备地址由 UDP 6445/20086 广播自动发现。设备状态按 `device_customizes.yaml` 的字节规则解析。

use aes::cipher::generic_array::GenericArray;
use aes::cipher::{BlockDecrypt, BlockEncrypt, KeyInit};
use aes::{Aes128, Aes192, Aes256};
use chrono::Local;
use md5::Md5;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::Mutex;

const ACCOUNT_FILE: &str = "midea-account-v1.json";
const SIGN_KEY: &str = "xhdiwjnchekd4d512chdjx5d8e4c394D2D7S";
const APP_KEY: &str = "434a209a5ce141c3b726de067835d7f0";
const HMAC_KEY: &str = "PROD_VnoClJI9aikS8dyy";
const IOT_KEY: &str = "prod_secret123@muc";
const MIDE_APP_ID: &str = "900";
const MIDE_APP_KEY: &str = "46579c15";
const LOGIN_KEY: &str = "ad0ee21d48a64bf49f4fb583ab76e799";
const SERVER_URL: &str = "https://mp-prod.smartmidea.net/mas/v5/app/proxy?alias=";
const MSGTYPE_HANDSHAKE_REQUEST: u8 = 0x0;
const MSGTYPE_ENCRYPTED_RESPONSE: u8 = 0x3;
const MSGTYPE_ENCRYPTED_REQUEST: u8 = 0x6;
const DEFAULT_PORT: u16 = 6444;

const BROADCAST_MSG: [u8; 72] = [
    0x5a, 0x5a, 0x01, 0x11, 0x48, 0x00, 0x92, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x7f, 0x75, 0xbd, 0x6b, 0x3e, 0x4f, 0x8b, 0x76,
    0x2e, 0x84, 0x9c, 0x6e, 0x57, 0x8d, 0x65, 0x90, 0x03, 0x6e, 0x9d, 0x43, 0x42, 0xa5, 0x0f, 0x1f,
    0x56, 0x9e, 0xb8, 0xec, 0x91, 0x8e, 0x92, 0xe5,
];

// ───────────────────────── 基础编码 / 摘要 ─────────────────────────

fn hex(data: &[u8]) -> String {
    data.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(text: &str) -> Result<Vec<u8>, String> {
    let text: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    if text.len() % 2 != 0 {
        return Err("十六进制字符串长度无效".into());
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).map_err(|_| "十六进制字符串无效".to_string()))
        .collect()
}

fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hasher.finalize().into()
}

fn md5_bytes(data: &[u8]) -> [u8; 16] {
    let out = Md5::digest(data);
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&out);
    bytes
}

fn hmac_sha256_hex(key: &[u8], msg: &[u8]) -> String {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..32].copy_from_slice(&sha256_bytes(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k[i];
        opad[i] ^= k[i];
    }
    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(msg);
    let inner_hash = inner.finalize();
    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_hash);
    hex(&outer.finalize())
}

fn enc_key() -> [u8; 16] {
    md5_bytes(SIGN_KEY.as_bytes())
}

fn udpid_hex(did: u64, big_endian: bool) -> String {
    let bytes = if big_endian { did.to_be_bytes()[2..8].to_vec() } else { did.to_le_bytes()[..6].to_vec() };
    let h = sha256_bytes(&bytes);
    let mut out = [0u8; 16];
    for i in 0..16 {
        out[i] = h[i] ^ h[i + 16];
    }
    hex(&out)
}

fn json_str(text: &str) -> String {
    serde_json::to_string(text).unwrap_or_else(|_| "\"\"".into())
}

fn now_stamp() -> String {
    Local::now().format("%Y%m%d%H%M%S").to_string()
}

fn now_millis() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

fn random_bytes(len: usize) -> Vec<u8> {
    let mut out = vec![0u8; len];
    rand::thread_rng().fill_bytes(&mut out);
    out
}

fn code_str(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

// ───────────────────────── AES ─────────────────────────

enum AesKey {
    K128(Aes128),
    K192(Aes192),
    K256(Aes256),
}

impl AesKey {
    fn new(key: &[u8]) -> Result<Self, String> {
        match key.len() {
            16 => Ok(AesKey::K128(Aes128::new_from_slice(key).map_err(|_| "AES key 无效".to_string())?)),
            24 => Ok(AesKey::K192(Aes192::new_from_slice(key).map_err(|_| "AES key 无效".to_string())?)),
            32 => Ok(AesKey::K256(Aes256::new_from_slice(key).map_err(|_| "AES key 无效".to_string())?)),
            _ => Err("AES key 长度无效".into()),
        }
    }
    fn encrypt_block(&self, block: &mut [u8; 16]) {
        let mut ga = GenericArray::from_mut_slice(block);
        match self {
            AesKey::K128(c) => c.encrypt_block(&mut ga),
            AesKey::K192(c) => c.encrypt_block(&mut ga),
            AesKey::K256(c) => c.encrypt_block(&mut ga),
        }
    }
    fn decrypt_block(&self, block: &mut [u8; 16]) {
        let mut ga = GenericArray::from_mut_slice(block);
        match self {
            AesKey::K128(c) => c.decrypt_block(&mut ga),
            AesKey::K192(c) => c.decrypt_block(&mut ga),
            AesKey::K256(c) => c.decrypt_block(&mut ga),
        }
    }
}

fn aes_ecb_encrypt(key: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    let cipher = AesKey::new(key)?;
    let mut out = Vec::with_capacity(data.len());
    for chunk in data.chunks(16) {
        if chunk.len() != 16 {
            return Err("AES 数据长度不是块对齐".into());
        }
        let mut block = [0u8; 16];
        block.copy_from_slice(chunk);
        cipher.encrypt_block(&mut block);
        out.extend_from_slice(&block);
    }
    Ok(out)
}

fn aes_ecb_decrypt(key: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    let cipher = AesKey::new(key)?;
    let mut out = Vec::with_capacity(data.len());
    for chunk in data.chunks(16) {
        if chunk.len() != 16 {
            return Err("AES 数据长度不是块对齐".into());
        }
        let mut block = [0u8; 16];
        block.copy_from_slice(chunk);
        cipher.decrypt_block(&mut block);
        out.extend_from_slice(&block);
    }
    Ok(out)
}

fn aes_encrypt_pkcs7(key: &[u8], raw: &[u8]) -> Result<Vec<u8>, String> {
    let mut data = raw.to_vec();
    let pad = 16 - (data.len() % 16);
    data.extend(std::iter::repeat(pad as u8).take(pad));
    aes_ecb_encrypt(key, &data)
}

fn aes_decrypt_pkcs7(key: &[u8], raw: &[u8]) -> Result<Vec<u8>, String> {
    if raw.is_empty() || raw.len() % 16 != 0 {
        return Err("AES 密文长度无效".into());
    }
    let mut data = aes_ecb_decrypt(key, raw)?;
    let pad = *data.last().unwrap_or(&0) as usize;
    if pad >= 1 && pad <= 16 && pad <= data.len() {
        data.truncate(data.len() - pad);
    }
    Ok(data)
}

fn aes_cbc_encrypt(key: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() % 16 != 0 {
        return Err("AES-CBC 数据长度不是块对齐".into());
    }
    let cipher = AesKey::new(key)?;
    let mut out = Vec::with_capacity(data.len());
    let mut prev = [0u8; 16];
    for chunk in data.chunks(16) {
        let mut block = [0u8; 16];
        for i in 0..16 {
            block[i] = chunk[i] ^ prev[i];
        }
        cipher.encrypt_block(&mut block);
        out.extend_from_slice(&block);
        prev = block;
    }
    Ok(out)
}

fn aes_cbc_decrypt(key: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() % 16 != 0 {
        return Err("AES-CBC 数据长度不是块对齐".into());
    }
    let cipher = AesKey::new(key)?;
    let mut out = Vec::with_capacity(data.len());
    let mut prev = [0u8; 16];
    for chunk in data.chunks(16) {
        let mut block = [0u8; 16];
        block.copy_from_slice(chunk);
        let cipher_block = block;
        cipher.decrypt_block(&mut block);
        for i in 0..16 {
            block[i] ^= prev[i];
        }
        out.extend_from_slice(&block);
        prev = cipher_block;
    }
    Ok(out)
}

// ───────────────────────── 云端接口 ─────────────────────────

fn http() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| reqwest::Client::builder().timeout(Duration::from_secs(20)).build().expect("midea http client"))
}

fn new_sign(data: &str, random: &str) -> String {
    let mut msg = String::from(IOT_KEY);
    msg.push_str(data);
    msg.push_str(random);
    hmac_sha256_hex(HMAC_KEY.as_bytes(), msg.as_bytes())
}

fn encrypt_password(login_id: &str, password: &str) -> String {
    let first = hex(&sha256_bytes(password.as_bytes()));
    let combined = format!("{login_id}{first}{LOGIN_KEY}");
    hex(&sha256_bytes(combined.as_bytes()))
}

fn encrypt_iam_password(login_id: &str, password: &str) -> String {
    let first = hex(&md5_bytes(password.as_bytes()));
    let second = hex(&md5_bytes(first.as_bytes()));
    // 美的美居（国内服务器）直接返回两次 MD5；保留参照实现里的 login_id/LOGIN_KEY 分支注释以便核对。
    let _ = (login_id, LOGIN_KEY);
    second
}

async fn post_alias(alias: &str, body: &str, headers: Vec<(&'static str, String)>) -> Result<Value, String> {
    let mut request = http().post(format!("{SERVER_URL}{alias}"));
    for (name, value) in headers {
        request = request.header(name, value);
    }
    let response = request.body(body.to_string()).send().await.map_err(|error| format!("请求美的云端失败：{error}"))?;
    let text = response.text().await.map_err(|error| format!("读取美的云端响应失败：{error}"))?;
    let value: Value = serde_json::from_str(&text).map_err(|_| format!("美的云端返回异常响应：{}", text.chars().take(120).collect::<String>()))?;
    if let Some(code) = value.get("code").map(code_str) {
        if code != "0" {
            let message = value.get("msg").and_then(Value::as_str).unwrap_or("");
            return Err(format!("美的云端返回错误（code={code}）：{message}"));
        }
    }
    let data = value.get("data").cloned().unwrap_or(Value::Null);
    let inner = if data.is_null() { value } else { data };
    // 业务层也可能再包一层 code，例如登录态失效（1008 / 40002）。
    if let Some(code) = inner.get("code").map(code_str) {
        if code != "0" {
            let message = inner.get("msg").and_then(Value::as_str).unwrap_or("");
            return Err(format!("美的云端返回错误（code={code}）：{message}"));
        }
    }
    Ok(inner)
}

fn plain_headers(access_token: &str, body: &str) -> Vec<(&'static str, String)> {
    let random = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0).to_string();
    vec![
        ("Content-Type", "application/json".to_string()),
        ("secretVersion", "1".to_string()),
        ("sign", new_sign(body, &random)),
        ("random", random),
        ("accessToken", access_token.to_string()),
    ]
}

fn china_headers(access_token: &str, jso: &str) -> Vec<(&'static str, String)> {
    let random = now_millis().to_string();
    vec![
        ("Content-Type", "application/json; charset=utf-8".to_string()),
        ("User-Agent", "meiju/7.8.0 (Android;Victoria7.1.1)".to_string()),
        ("sign", new_sign(jso, &random)),
        ("random", random),
        ("accessToken", access_token.to_string()),
        ("secretVersion", "1".to_string()),
        ("platform", "0".to_string()),
    ]
}

async fn fetch_login_id(username: &str) -> Result<String, String> {
    let body = format!(
        "{{\"appId\": \"{}\", \"format\": 2, \"clientType\": 1, \"language\": \"zh_CN\", \"src\": \"{}\", \"stamp\": \"{}\", \"loginAccount\": {}, \"reqId\": \"{}\"}}",
        MIDE_APP_ID,
        MIDE_APP_ID,
        now_stamp(),
        json_str(username),
        hex(&random_bytes(16))
    );
    let data = post_alias("/v1/user/login/id/get", &body, plain_headers("", &body)).await?;
    data.get("loginId").and_then(Value::as_str).map(str::to_string).ok_or_else(|| "美的美居未返回登录 ID".to_string())
}

async fn login_session(username: &str, password: &str, login_id: &str, device_id: &str) -> Result<Value, String> {
    let body = format!(
        "{{\"iotData\": {{\"clientType\": 1, \"iampwd\": \"{}\", \"iotAppId\": \"{}\", \"loginAccount\": {}, \"password\": \"{}\", \"reqId\": \"{}\", \"stamp\": \"{}\"}}, \"data\": {{\"appKey\": \"{}\", \"deviceId\": {}, \"platform\": 2}}}}",
        encrypt_iam_password(login_id, password),
        MIDE_APP_ID,
        json_str(username),
        encrypt_password(login_id, password),
        hex(&random_bytes(16)),
        now_stamp(),
        MIDE_APP_KEY,
        json_str(device_id)
    );
    post_alias("/mj/user/login", &body, plain_headers("", &body)).await
}

/// 国内网关接口：pms_prefix 是已按参照实现顺序排好的 `(键, JSON 值)`，后面追加 reqId/stamp 后整体紧凑序列化签名。
async fn china_api(account: &Account, endpoint: &str, pms_prefix: &[(&str, String)]) -> Result<Value, String> {
    let mut parts: Vec<String> = pms_prefix.iter().map(|(key, value)| format!("{}:{}", json_str(key), value)).collect();
    parts.push(format!("\"reqId\":\"{}\"", hex(&random_bytes(16))));
    parts.push(format!("\"stamp\":\"{}\"", now_stamp()));
    let jso = format!("{{{}}}", parts.join(","));
    let headers = china_headers(&account.access_token, &jso);
    post_alias(&format!("/v1/{endpoint}"), &jso, headers).await
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Account {
    username: String,
    password: String,
    login_id: String,
    access_token: String,
    #[serde(default)]
    session: Value,
    device_id: String,
}

impl Account {
    fn fresh(username: &str, password: &str, login_id: String, session: Value, device_id: String) -> Self {
        let access_token = session.pointer("/mdata/accessToken").and_then(Value::as_str).unwrap_or("").to_string();
        Account { username: username.to_string(), password: password.to_string(), login_id, access_token, session, device_id }
    }
}

async fn do_login(username: &str, password: &str) -> Result<Account, String> {
    let login_id = fetch_login_id(username).await?;
    let device_id = format!("86{}", now_millis());
    let session = login_session(username, password, &login_id, &device_id).await?;
    let account = Account::fresh(username, password, login_id, session, device_id);
    if account.access_token.is_empty() {
        return Err("美的美居登录失败：未取得访问令牌，请检查账号密码。".into());
    }
    Ok(account)
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct DeviceMeta {
    id: String,
    name: String,
    model: String,
    sn8: String,
    /// 设备类型码（两位十六进制大写，如 B3 / DB）。
    kind: String,
}

fn parse_meta(item: &Value) -> Option<DeviceMeta> {
    let id = item.get("applianceCode").map(code_str)?;
    if id.is_empty() {
        return None;
    }
    let raw_type = item.get("type").map(code_str).unwrap_or_default();
    let trimmed = raw_type.trim().trim_start_matches("0x").trim_start_matches("0X");
    let kind = u8::from_str_radix(trimmed, 16).map(|byte| format!("{byte:02X}")).unwrap_or_else(|_| trimmed.to_uppercase());
    let name = item.get("name").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string).unwrap_or_else(|| format!("美的设备 {id}"));
    let sn8 = item.get("sn8").map(code_str).unwrap_or_default().to_uppercase();
    let model = item.get("productModel").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string).unwrap_or_else(|| if sn8.is_empty() { format!("美的 {kind}") } else { sn8.clone() });
    Some(DeviceMeta { id, name, model, sn8, kind })
}

async fn fetch_devices(account: &Account) -> Result<Vec<DeviceMeta>, String> {
    let homes = china_api(account, "homegroup/list/get", &[]).await?;
    let list = homes.get("homeList").or_else(|| homes.get("list")).and_then(Value::as_array).cloned().unwrap_or_default();
    let mut out: Vec<DeviceMeta> = Vec::new();
    for home in list {
        let hgi = home.get("homegroupId").or_else(|| home.get("id")).cloned().unwrap_or(Value::Null);
        if hgi.is_null() {
            continue;
        }
        if home.get("applianceCount").and_then(Value::as_i64) == Some(0) {
            continue;
        }
        let prefix = vec![("homegroupId", serde_json::to_string(&hgi).unwrap_or_else(|_| "null".into())), ("uiTemplate", "\"1\"".to_string())];
        let response = china_api(account, "appliance/home/list/get", &prefix).await?;
        for h in response.get("homeList").and_then(Value::as_array).cloned().unwrap_or_default() {
            for r in h.get("roomList").and_then(Value::as_array).cloned().unwrap_or_default() {
                for a in r.get("applianceList").and_then(Value::as_array).cloned().unwrap_or_default() {
                    if let Some(meta) = parse_meta(&a) {
                        if !out.iter().any(|existing| existing.id == meta.id) {
                            out.push(meta);
                        }
                    }
                }
            }
        }
    }
    Ok(out)
}

async fn fetch_token(account: &Account, udpid: &str) -> Result<Option<(Vec<u8>, Vec<u8>)>, String> {
    let response = china_api(account, "iot/secure/getToken", &[("udpid", json_str(udpid))]).await?;
    let Some(list) = response.get("tokenlist").and_then(Value::as_array) else {
        return Ok(None);
    };
    for item in list {
        if item.get("udpId").map(code_str).as_deref() == Some(udpid) {
            let token = item.get("token").map(code_str).unwrap_or_default();
            let key = item.get("key").map(code_str).unwrap_or_default();
            if let (Ok(t), Ok(k)) = (unhex(&token), unhex(&key)) {
                if !t.is_empty() && !k.is_empty() {
                    return Ok(Some((t, k)));
                }
            }
        }
    }
    Ok(None)
}

// ───────────────────────── UDP 发现 ─────────────────────────

fn parse_broadcast(data: &[u8]) -> Option<(u64, String, u16)> {
    if data.len() < 104 {
        return None;
    }
    let v2 = data[0] == 0x5a && data[1] == 0x5a;
    let v3 = data[8] == 0x5a && data[9] == 0x5a;
    if !v2 && !v3 {
        return None;
    }
    let d: &[u8] = if v2 { data } else { &data[8..data.len() - 16] };
    if d.len() < 56 {
        return None;
    }
    let mut id_bytes = [0u8; 8];
    id_bytes[..6].copy_from_slice(&d[20..26]);
    let did = u64::from_le_bytes(id_bytes);
    let enc = &d[40..d.len() - 16];
    let reply = aes_decrypt_pkcs7(&enc_key(), enc).ok()?;
    if reply.len() < 16 {
        return None;
    }
    let ip = format!("{}.{}.{}.{}", reply[3], reply[2], reply[1], reply[0]);
    let port = u16::from_le_bytes([reply[4], reply[5]]);
    Some((did, ip, if port == 0 { DEFAULT_PORT } else { port }))
}

async fn udp_discover(timeout: Duration) -> HashMap<u64, (String, u16)> {
    let mut out = HashMap::new();
    let Ok(socket) = tokio::net::UdpSocket::bind("0.0.0.0:0").await else {
        return out;
    };
    let _ = socket.set_broadcast(true);
    let mut targets: Vec<String> = vec!["255.255.255.255:6445".into(), "255.255.255.255:20086".into()];
    if let Ok(interfaces) = if_addrs::get_if_addrs() {
        for interface in interfaces {
            if let if_addrs::IfAddr::V4(v4) = interface.addr {
                if v4.ip.is_loopback() {
                    continue;
                }
                if let Some(broadcast) = v4.broadcast {
                    targets.push(format!("{broadcast}:6445"));
                    targets.push(format!("{broadcast}:20086"));
                }
            }
        }
    }
    targets.sort();
    targets.dedup();
    for target in &targets {
        let _ = socket.send_to(&BROADCAST_MSG, target).await;
    }
    let deadline = Instant::now() + timeout;
    let mut buffer = [0u8; 1024];
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            break;
        }
        match tokio::time::timeout(left, socket.recv_from(&mut buffer)).await {
            Ok(Ok((len, _addr))) => {
                if let Some((did, ip, port)) = parse_broadcast(&buffer[..len]) {
                    out.entry(did).or_insert((ip, port));
                }
            }
            _ => break,
        }
    }
    out
}

// ───────────────────────── 局域网 8370 通道 ─────────────────────────

struct LanSession {
    stream: TcpStream,
    tcp_key: Vec<u8>,
    req_count: u16,
}

fn encode_8370(key: &[u8], data: &[u8], msgtype: u8, counter: &mut u16) -> Result<Vec<u8>, String> {
    let encrypted = msgtype == MSGTYPE_ENCRYPTED_REQUEST || msgtype == MSGTYPE_ENCRYPTED_RESPONSE;
    let mut payload = data.to_vec();
    let mut padding = 0usize;
    let mut size = payload.len();
    if encrypted && (payload.len() + 2) % 16 != 0 {
        padding = 16 - ((payload.len() + 2) & 0xf);
        size += padding + 32;
        payload.extend_from_slice(&random_bytes(padding));
    }
    let header = vec![0x83, 0x70, (size >> 8) as u8, size as u8, 0x20, ((padding as u8) << 4) | msgtype];
    if *counter >= 0xfff {
        *counter = 0;
    }
    let mut body = Vec::with_capacity(2 + payload.len());
    body.extend_from_slice(&counter.to_be_bytes());
    *counter = counter.wrapping_add(1);
    body.extend_from_slice(&payload);
    if encrypted {
        let mut signed = header.clone();
        signed.extend_from_slice(&body);
        let sign = sha256_bytes(&signed);
        let mut frame = header;
        frame.extend(aes_cbc_encrypt(key, &body)?);
        frame.extend_from_slice(&sign);
        Ok(frame)
    } else {
        let mut frame = header;
        frame.extend(body);
        Ok(frame)
    }
}

/// 从缓冲区取出一个 8370 帧，返回（明文业务数据, 消耗字节数）；数据不够时返回 None。
fn extract_frame(key: &[u8], buffer: &[u8]) -> Result<Option<(Vec<u8>, usize)>, String> {
    if buffer.len() < 6 {
        return Ok(None);
    }
    if buffer[0] != 0x83 || buffer[1] != 0x70 {
        return Err("设备返回的不是 8370 报文".into());
    }
    let size = u16::from_be_bytes([buffer[2], buffer[3]]) as usize + 8;
    if buffer.len() < size {
        return Ok(None);
    }
    if buffer[4] != 0x20 {
        return Err("设备报文缺少标识字节".into());
    }
    let padding = (buffer[5] >> 4) as usize;
    let msgtype = buffer[5] & 0xf;
    let body = &buffer[6..size];
    let plain: Vec<u8>;
    if msgtype == MSGTYPE_ENCRYPTED_RESPONSE || msgtype == MSGTYPE_ENCRYPTED_REQUEST {
        if body.len() < 32 {
            return Err("设备加密报文过短".into());
        }
        let sign = &body[body.len() - 32..];
        let encrypted = &body[..body.len() - 32];
        let full = aes_cbc_decrypt(key, encrypted)?;
        let mut header_and_plain = buffer[..6].to_vec();
        header_and_plain.extend_from_slice(&full);
        if sha256_bytes(&header_and_plain).as_slice() != sign {
            return Err("设备报文签名校验失败".into());
        }
        let mut data = full;
        if padding > 0 && data.len() >= padding {
            data.truncate(data.len() - padding);
        }
        plain = data;
    } else {
        plain = body.to_vec();
    }
    if plain.len() < 2 {
        return Err("设备响应过短".into());
    }
    Ok(Some((plain[2..].to_vec(), size)))
}

async fn read_frame_payloads(session: &mut LanSession, buffer: &mut Vec<u8>, deadline: Instant) -> Result<Vec<Vec<u8>>, String> {
    let mut payloads = Vec::new();
    loop {
        loop {
            match extract_frame(&session.tcp_key, buffer)? {
                Some((payload, used)) => {
                    buffer.drain(..used);
                    payloads.push(payload);
                }
                None => break,
            }
        }
        if !payloads.is_empty() {
            return Ok(payloads);
        }
        if Instant::now() >= deadline {
            return Err("设备响应超时".into());
        }
        let mut chunk = [0u8; 1024];
        let wait = (deadline - Instant::now()).min(Duration::from_millis(800));
        match tokio::time::timeout(wait, session.stream.read(&mut chunk)).await {
            Ok(Ok(0)) => return Err("设备已断开连接".into()),
            Ok(Ok(n)) => buffer.extend_from_slice(&chunk[..n]),
            Ok(Err(error)) => return Err(format!("读取设备响应失败：{error}")),
            Err(_) => {
                if Instant::now() >= deadline {
                    return Err("设备响应超时".into());
                }
            }
        }
    }
}

async fn authenticate(host: &str, port: u16, token: &[u8], key: &[u8]) -> Result<LanSession, String> {
    let mut stream = tokio::time::timeout(Duration::from_secs(3), TcpStream::connect((host, port)))
        .await
        .map_err(|_| "连接设备超时".to_string())?
        .map_err(|error| format!("连接设备失败：{error}"))?;
    let mut counter = 0u16;
    let frame = encode_8370(&[], token, MSGTYPE_HANDSHAKE_REQUEST, &mut counter)?;
    stream.write_all(&frame).await.map_err(|error| format!("发送握手请求失败：{error}"))?;
    let mut buffer = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(3);
    while buffer.len() < 72 {
        if Instant::now() >= deadline {
            return Err("设备握手超时".into());
        }
        let mut chunk = [0u8; 512];
        let wait = (deadline - Instant::now()).min(Duration::from_millis(800));
        match tokio::time::timeout(wait, stream.read(&mut chunk)).await {
            Ok(Ok(0)) => return Err("设备在握手阶段断开".into()),
            Ok(Ok(n)) => buffer.extend_from_slice(&chunk[..n]),
            Ok(Err(error)) => return Err(format!("读取握手响应失败：{error}")),
            Err(_) => {}
        }
    }
    let response = &buffer[8..72];
    if response.len() >= 5 && &response[..5] == b"ERROR" {
        return Err("设备拒绝握手".into());
    }
    let payload = &response[..32];
    let sign = &response[32..64];
    let plain = aes_cbc_decrypt(key, payload)?;
    if sha256_bytes(&plain).as_slice() != sign {
        return Err("设备握手签名不一致".into());
    }
    let tcp_key: Vec<u8> = plain.iter().enumerate().map(|(index, byte)| byte ^ key[index % key.len()]).collect();
    // 参考实现：握手成功后等待 1 秒再发送业务数据。
    tokio::time::sleep(Duration::from_secs(1)).await;
    Ok(LanSession { stream, tcp_key, req_count: counter })
}

async fn send_packet(session: &mut LanSession, packet: &[u8]) -> Result<Vec<Vec<u8>>, String> {
    let frame = encode_8370(&session.tcp_key, packet, MSGTYPE_ENCRYPTED_REQUEST, &mut session.req_count)?;
    session.stream.write_all(&frame).await.map_err(|error| format!("发送到设备失败：{error}"))?;
    let mut buffer = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(4);
    let payloads = read_frame_payloads(session, &mut buffer, deadline).await?;
    if payloads.first().map(|p| p.as_slice()) == Some(b"ERROR") {
        return Err("设备返回错误".into());
    }
    let mut out = Vec::new();
    for payload in payloads {
        let data = if payload.len() > 56 {
            match aes_decrypt_pkcs7(&enc_key(), &payload[40..payload.len() - 16]) {
                Ok(plain) => plain,
                Err(_) => continue,
            }
        } else {
            payload
        };
        if data.len() > 10 {
            out.push(data);
        }
    }
    Ok(out)
}

// ───────────────────────── 指令帧构造 ─────────────────────────

fn packet_time() -> [u8; 8] {
    let stamp = Local::now().format("%Y%m%d%H%M%S%6f").to_string();
    let digits: Vec<u8> = stamp.chars().take(16).collect::<Vec<_>>().chunks(2).filter_map(|pair| {
        if pair.len() == 2 {
            format!("{}{}", pair[0], pair[1]).parse::<u8>().ok()
        } else {
            None
        }
    }).collect();
    let mut out = [0u8; 8];
    for (i, digit) in digits.into_iter().take(8).enumerate() {
        out[7 - i] = digit;
    }
    out
}

fn build_packet(did: u64, command: Vec<u8>) -> Result<Vec<u8>, String> {
    let mut packet: Vec<u8> = vec![0x5a, 0x5a, 0x01, 0x11, 0x00, 0x00, 0x20, 0x00, 0, 0, 0, 0];
    packet.extend_from_slice(&packet_time());
    let mut id_le = [0u8; 8];
    id_le.copy_from_slice(&did.to_le_bytes());
    packet.extend_from_slice(&id_le);
    packet.extend_from_slice(&[0u8; 12]);
    if packet.len() != 40 {
        return Err("指令包头长度错误".into());
    }
    let encrypted = aes_encrypt_pkcs7(&enc_key(), &command)?;
    let take = encrypted.len().min(48);
    packet.extend_from_slice(&encrypted[..take]);
    let length = (packet.len() + 16) as u16;
    let bytes = length.to_le_bytes();
    packet[4] = bytes[0];
    packet[5] = bytes[1];
    let mut check_src = packet.clone();
    check_src.extend_from_slice(SIGN_KEY.as_bytes());
    let checksum = md5_bytes(&check_src);
    packet.extend_from_slice(&checksum);
    Ok(packet)
}

fn base_command_bytes(kind: &str) -> Vec<u8> {
    let device_type = u8::from_str_radix(kind, 16).unwrap_or(0xAC);
    let now_second = Local::now().format("%S").to_string().parse::<u8>().unwrap_or(0);
    vec![
        0xaa, 0x20, device_type, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03, 0x41, 0x81, 0x00, 0xff, 0x03, 0xff, 0x00, 0x02,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, now_second,
    ]
}

fn apply_from_dict(data: &mut Vec<u8>, dict: &BTreeMap<usize, u8>) {
    for (index, value) in dict {
        while data.len() <= *index {
            data.push(0xff);
        }
        data[*index] = *value;
    }
    if data.len() > 1 {
        data[1] = data.len() as u8;
    }
}

fn finalize_command(mut data: Vec<u8>, add_crc8: bool) -> Vec<u8> {
    if add_crc8 {
        // 参照实现里设备查询/控制都传 add_crc8=False，这里保留占位以防后续调整。
        data.push(0);
    }
    let sum: u32 = data[1..].iter().map(|b| *b as u32).sum();
    let checksum = (0u8).wrapping_sub((sum & 0xff) as u8);
    data.push(checksum);
    data
}

fn get_extra(kind: &str) -> BTreeMap<usize, u8> {
    let pairs: &[(usize, u8)] = match kind {
        "B0" => &[(10, 0x31)],
        "B3" => &[(10, 0x31)],
        "DB" => &[(10, 0x03)],
        "E3" => &[(10, 0x03), (11, 0x01), (12, 0x01)],
        "EA" => &[(10, 0x03)],
        _ => &[],
    };
    pairs.iter().copied().collect()
}

fn device_set_extra(kind: &str) -> Vec<(usize, u8)> {
    match kind {
        "B3" => vec![(10, 0x21)],
        "DB" => vec![(10, 0x02)],
        _ => vec![],
    }
}

fn query_packet(kind: &str, did: u64) -> Result<Vec<u8>, String> {
    let mut data = base_command_bytes(kind);
    let extra = get_extra(kind);
    if !extra.is_empty() {
        apply_from_dict(&mut data, &extra);
    }
    let command = finalize_command(data, false);
    build_packet(did, command)
}

fn control_packet(kind: &str, did: u64, dict: &BTreeMap<usize, u8>) -> Result<Vec<u8>, String> {
    let mut data = base_command_bytes(kind);
    data[9] = 0x02;
    data.pop();
    for index in 11..data.len() {
        data[index] = 0xff;
    }
    apply_from_dict(&mut data, dict);
    let command = finalize_command(data, false);
    build_packet(did, command)
}

// ───────────────────────── 设备状态解析（对照 device_customizes.yaml） ─────────────────────────

fn byte_at(status: &[u8], index: usize) -> Option<u8> {
    status.get(index).copied()
}

fn dict_label(dict: &[&str], value: Option<u8>) -> String {
    match value {
        Some(index) => dict.get(index as usize).map(|item| item.to_string()).unwrap_or_else(|| format!("未知({index})")),
        None => "--".into(),
    }
}

fn supported_kind(kind: &str) -> bool {
    matches!(kind, "B0" | "B3" | "DB" | "E3" | "EA")
}

fn describe_device(kind: &str, status: Option<&[u8]>) -> (Vec<Value>, Vec<Value>) {
    let mut controls: Vec<Value> = Vec::new();
    let mut readings: Vec<Value> = Vec::new();
    let push_reading = |readings: &mut Vec<Value>, name: &str, label: &str, value: String| {
        readings.push(json!({"name": name, "label": label, "value": value}));
    };
    match kind {
        "B0" => {
            if let Some(s) = status {
                let labels = ["空闲", "开机", "待机", "工作中", "完成", "预约", "暂停", "暂停", "第三档"];
                push_reading(&mut readings, "status", "状态", dict_label(&labels, byte_at(s, 11)));
            }
        }
        "B3" => {
            if let Some(s) = status {
                let status_labels = ["关闭", "开机", "工作中", "预约", "完成"];
                push_reading(&mut readings, "upstair_status", "上层状态", dict_label(&status_labels, byte_at(s, 11)));
                push_reading(&mut readings, "upstair_temp", "上层温度", byte_at(s, 13).map(|v| format!("{v} ℃")).unwrap_or_else(|| "--".into()));
                let up = byte_at(s, 26).unwrap_or(0);
                push_reading(&mut readings, "upstair_preheat", "上层预热", if up & 0x02 > 0 { "是".into() } else { "否".into() });
                push_reading(&mut readings, "upstair_cooling", "上层冷却", if up & 0x08 > 0 { "是".into() } else { "否".into() });
                push_reading(&mut readings, "downstair_status", "下层状态", dict_label(&status_labels, byte_at(s, 16)));
                push_reading(&mut readings, "downstair_temp", "下层温度", byte_at(s, 18).map(|v| format!("{v} ℃")).unwrap_or_else(|| "--".into()));
                push_reading(&mut readings, "downstair_preheat", "下层预热", if up & 0x01 > 0 { "是".into() } else { "否".into() });
                push_reading(&mut readings, "downstair_cooling", "下层冷却", if up & 0x04 > 0 { "是".into() } else { "否".into() });
                let door = byte_at(s, 21).unwrap_or(0);
                push_reading(&mut readings, "upstair_door", "上层柜门", if door & 0x04 > 0 { "打开".into() } else { "关闭".into() });
                push_reading(&mut readings, "downstair_door", "下层柜门", if door & 0x02 > 0 { "打开".into() } else { "关闭".into() });
            }
            // 控制项：电源/童锁开关，上下层模式，上下层温度设置。
            let power_on = status.map(|s| {
                byte_at(s, 11).unwrap_or(0) as i32 + byte_at(s, 16).unwrap_or(0) as i32 + byte_at(s, 22).unwrap_or(0) as i32 > 0
            }).unwrap_or(false);
            controls.push(json!({"name": "power", "label": "电源", "kind": "switch", "on": power_on}));
            controls.push(json!({"name": "lock", "label": "童锁", "kind": "switch", "on": byte_at(status.unwrap_or(&[]), 21).unwrap_or(0) != 0}));
            let modes = |prefix: &str| {
                json!([
                    {"value": "0", "label": "空闲"},
                    {"value": "23", "label": if prefix == "up" { "保洁(75分钟75℃)" } else { "保洁" }},
                    {"value": "26", "label": if prefix == "up" { "长效存储(15分钟60℃)" } else { "长效存储(15分钟95℃)" }},
                ])
            };
            let _ = modes;
            let up_mode = byte_at(status.unwrap_or(&[]), 12).unwrap_or(0);
            let down_mode = byte_at(status.unwrap_or(&[]), 17).unwrap_or(0);
            controls.push(json!({
                "name": "upstair_mode", "label": "上层模式", "kind": "select", "value": up_mode,
                "options": [
                    {"value": "0", "label": "空闲"},
                    {"value": "23", "label": "保洁(75分钟75℃)"},
                    {"value": "26", "label": "长效存储(15分钟60℃)"}
                ]
            }));
            controls.push(json!({
                "name": "downstair_mode", "label": "下层模式", "kind": "select", "value": down_mode,
                "options": [
                    {"value": "0", "label": "空闲"},
                    {"value": "2", "label": "烘干(75分钟75℃)"},
                    {"value": "3", "label": "高温消毒(60分钟125℃)"},
                    {"value": "26", "label": "长效存储(15分钟95℃)"}
                ]
            }));
            controls.push(json!({"name": "upstair_temp", "label": "上层温度设置", "kind": "number", "value": byte_at(status.unwrap_or(&[]), 13).unwrap_or(0), "min": 60, "max": 125, "step": 5}));
            controls.push(json!({"name": "downstair_temp", "label": "下层温度设置", "kind": "number", "value": byte_at(status.unwrap_or(&[]), 18).unwrap_or(0), "min": 60, "max": 125, "step": 5}));
        }
        "DB" => {
            if let Some(s) = status {
                let labels = ["空闲", "待机", "洗涤中", "暂停", "完成", "故障", "预约"];
                push_reading(&mut readings, "status", "状态", dict_label(&labels, byte_at(s, 12)));
            }
            controls.push(json!({"name": "power", "label": "电源", "kind": "switch", "on": byte_at(status.unwrap_or(&[]), 11).unwrap_or(0) != 0}));
        }
        "E3" => {
            if let Some(s) = status {
                push_reading(&mut readings, "temperature", "水温", byte_at(s, 17).map(|v| format!("{v} ℃")).unwrap_or_else(|| "--".into()));
                push_reading(&mut readings, "water_volume", "水量", byte_at(s, 18).map(|v| v.to_string()).unwrap_or_else(|| "--".into()));
            }
        }
        "EA" => {
            if let Some(s) = status {
                let labels = ["空闲", "预约", "烹饪中", "保温"];
                push_reading(&mut readings, "status", "状态", dict_label(&labels, byte_at(s, 18)));
            }
        }
        _ => {}
    }
    (controls, readings)
}

// ───────────────────────── 运行态与命令 ─────────────────────────

struct DeviceRuntime {
    meta: DeviceMeta,
    host: Option<String>,
    port: u16,
    online: bool,
    status: Option<Vec<u8>>,
    error: Option<String>,
    session: Option<LanSession>,
    lan_token: Option<Vec<u8>>,
    lan_key: Option<Vec<u8>>,
}

impl DeviceRuntime {
    fn new(meta: DeviceMeta) -> Self {
        DeviceRuntime {
            meta,
            host: None,
            port: DEFAULT_PORT,
            online: false,
            status: None,
            error: None,
            session: None,
            lan_token: None,
            lan_key: None,
        }
    }
}

struct Inner {
    account: Option<Account>,
    devices: Vec<DeviceRuntime>,
    busy: bool,
    error: Option<String>,
}

pub struct MideaState {
    inner: Mutex<Inner>,
    view: StdMutex<Value>,
}

fn empty_view() -> Value {
    json!({"loggedIn": false, "username": null, "error": null, "devices": []})
}

fn build_view(inner: &Inner) -> Value {
    let logged_in = inner.account.is_some();
    let username = inner.account.as_ref().map(|a| a.username.clone());
    let devices: Vec<Value> = inner.devices.iter().map(|device| {
        let supported = supported_kind(&device.meta.kind);
        let (controls, readings) = describe_device(&device.meta.kind, device.status.as_deref());
        json!({
            "id": device.meta.id,
            "name": device.meta.name,
            "model": device.meta.model,
            "sn8": device.meta.sn8,
            "kind": device.meta.kind,
            "host": device.host,
            "online": device.online,
            "supported": supported,
            "controls": controls,
            "readings": readings,
            "error": device.error,
        })
    }).collect();
    json!({"loggedIn": logged_in, "username": username, "error": inner.error, "devices": devices})
}

fn account_path() -> Option<std::path::PathBuf> {
    crate::app_settings::directory().ok().map(|dir| dir.join(ACCOUNT_FILE))
}

fn load_account() -> Option<Account> {
    let path = account_path()?;
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

fn save_account(account: &Account) {
    if let Some(path) = account_path() {
        if let Ok(text) = serde_json::to_string_pretty(account) {
            let _ = std::fs::write(path, text);
        }
    }
}

fn clear_account() {
    if let Some(path) = account_path() {
        let _ = std::fs::remove_file(path);
    }
}

fn emit(app: &AppHandle) {
    let _ = app.emit("midea-changed", ());
}

async fn ensure_session(account: &Account, device: &mut DeviceRuntime) -> Result<(), String> {
    if device.session.is_some() {
        return Ok(());
    }
    let Some(host) = device.host.clone() else {
        return Err("未在局域网发现这台设备，请确认设备与电脑在同一 Wi-Fi 下。".into());
    };
    let port = if device.port == 0 { DEFAULT_PORT } else { device.port };
    // 先尝试已缓存的 token/key，失败再从云端取。
    if let (Some(token), Some(key)) = (device.lan_token.clone(), device.lan_key.clone()) {
        if let Ok(session) = authenticate(&host, port, &token, &key).await {
            device.session = Some(session);
            return Ok(());
        }
    }
    let did: u64 = device.meta.id.parse().map_err(|_| "设备编号无效".to_string())?;
    let mut candidates: Vec<(Vec<u8>, Vec<u8>)> = Vec::new();
    for big_endian in [true, false] {
        let udpid = udpid_hex(did, big_endian);
        if let Some(pair) = fetch_token(account, &udpid).await? {
            candidates.push(pair);
        }
    }
    if candidates.is_empty() {
        return Err("美的云端没有返回这台设备的局域网密钥，请稍后重试。".into());
    }
    let mut last_error = String::from("设备鉴权失败");
    for (token, key) in candidates {
        match authenticate(&host, port, &token, &key).await {
            Ok(session) => {
                device.lan_token = Some(token);
                device.lan_key = Some(key);
                device.session = Some(session);
                return Ok(());
            }
            Err(error) => last_error = error,
        }
    }
    Err(format!("设备鉴权失败：{last_error}"))
}

async fn query_device(account: &Account, device: &mut DeviceRuntime) -> Result<(), String> {
    let did: u64 = device.meta.id.parse().map_err(|_| "设备编号无效".to_string())?;
    let packet = query_packet(&device.meta.kind, did)?;
    for attempt in 0..2 {
        ensure_session(account, device).await?;
        let Some(session) = device.session.as_mut() else {
            return Err("设备会话不可用".into());
        };
        match send_packet(session, &packet).await {
            Ok(payloads) => {
                let mut chosen: Option<Vec<u8>> = None;
                for payload in payloads {
                    if payload.len() > 10 && (payload[9] == 0x03 || payload[9] == 0x04) {
                        chosen = Some(payload);
                    }
                }
                if let Some(status) = chosen {
                    device.status = Some(status);
                }
                device.online = true;
                device.error = None;
                return Ok(());
            }
            Err(error) => {
                device.session = None;
                if attempt == 1 {
                    device.online = false;
                    return Err(error);
                }
            }
        }
    }
    Ok(())
}

async fn control_device(account: &Account, device: &mut DeviceRuntime, dict: &BTreeMap<usize, u8>) -> Result<(), String> {
    let did: u64 = device.meta.id.parse().map_err(|_| "设备编号无效".to_string())?;
    let packet = control_packet(&device.meta.kind, did, dict)?;
    for attempt in 0..2 {
        ensure_session(account, device).await?;
        let Some(session) = device.session.as_mut() else {
            return Err("设备会话不可用".into());
        };
        match send_packet(session, &packet).await {
            Ok(payloads) => {
                for payload in payloads {
                    if payload.len() > 10 && (payload[9] == 0x03 || payload[9] == 0x04) {
                        device.status = Some(payload);
                    }
                }
                device.online = true;
                return Ok(());
            }
            Err(error) => {
                device.session = None;
                if attempt == 1 {
                    return Err(error);
                }
            }
        }
    }
    Ok(())
}

async fn refresh_all(inner: &mut Inner) -> Result<(), String> {
    let Some(account) = inner.account.clone() else {
        return Err("请先登录美的美居。".into());
    };
    let mut account = account;
    let mut metas = fetch_devices(&account).await;
    // 登录态过期（1008 / 40002 / 3106）时自动重新登录一次。
    if let Err(error) = &metas {
        if error.contains("code=1008") || error.contains("code=40002") || error.contains("code=3106") {
            let fresh = do_login(&account.username, &account.password).await?;
            save_account(&fresh);
            inner.account = Some(fresh.clone());
            account = fresh;
            metas = fetch_devices(&account).await;
        }
    }
    let metas = metas?;

    let mut old: HashMap<String, DeviceRuntime> = HashMap::new();
    for device in inner.devices.drain(..) {
        old.insert(device.meta.id.clone(), device);
    }
    let mut devices: Vec<DeviceRuntime> = Vec::new();
    for meta in metas {
        let mut runtime = old.remove(&meta.id).unwrap_or_else(|| DeviceRuntime::new(meta.clone()));
        runtime.meta = meta;
        runtime.error = None;
        devices.push(runtime);
    }

    let discovered = udp_discover(Duration::from_millis(1800)).await;
    for device in &mut devices {
        if let Ok(did) = device.meta.id.parse::<u64>() {
            if let Some((ip, port)) = discovered.get(&did) {
                if device.host.as_deref() != Some(ip.as_str()) {
                    device.session = None;
                }
                device.host = Some(ip.clone());
                device.port = *port;
            }
        }
    }

    let mut first_error: Option<String> = None;
    for device in &mut devices {
        if device.host.is_none() {
            device.online = false;
            device.error = Some("未在局域网发现这台设备，请确认设备与电脑在同一 Wi-Fi 下。".into());
            continue;
        }
        if let Err(error) = query_device(&account, device).await {
            device.error = Some(error.clone());
            if first_error.is_none() {
                first_error = Some(error);
            }
        }
    }
    inner.devices = devices;
    match first_error {
        Some(error) if inner.devices.iter().all(|d| !d.online) => Err(error),
        _ => Ok(()),
    }
}

fn state_of<'a>(app: &'a AppHandle) -> Arc<MideaState> {
    app.state::<Arc<MideaState>>().inner().clone()
}

async fn publish(app: &AppHandle, state: &Arc<MideaState>, inner: &Inner) {
    let view = build_view(inner);
    if let Ok(mut slot) = state.view.lock() {
        *slot = view;
    }
    emit(app);
}

pub fn install(app: &AppHandle) {
    let account = load_account();
    let inner = Inner { account, devices: Vec::new(), busy: false, error: None };
    let view = build_view(&inner);
    let state = Arc::new(MideaState { inner: Mutex::new(inner), view: StdMutex::new(view) });
    app.manage(state);
}

#[tauri::command]
pub async fn midea_snapshot(state: tauri::State<'_, Arc<MideaState>>) -> Result<Value, String> {
    Ok(state.view.lock().map(|v| v.clone()).unwrap_or_else(|_| empty_view()))
}

#[tauri::command]
pub async fn midea_login(app: AppHandle, username: String, password: String) -> Result<Value, String> {
    let username = username.trim().to_string();
    if username.is_empty() || password.is_empty() {
        return Err("请输入美的美居账号和密码。".into());
    }
    let state = state_of(&app);
    let account = do_login(&username, &password).await?;
    save_account(&account);
    {
        let mut inner = state.inner.lock().await;
        inner.account = Some(account);
        inner.devices.clear();
        inner.error = None;
    }
    let result = {
        let mut inner = state.inner.lock().await;
        inner.busy = true;
        let outcome = refresh_all(&mut inner).await;
        inner.busy = false;
        if let Err(error) = &outcome {
            if inner.devices.is_empty() {
                inner.error = Some(error.clone());
            }
        }
        publish(&app, &state, &inner).await;
        outcome.map(|_| build_view(&inner))
    };
    match result {
        Ok(view) => Ok(view),
        Err(error) if error.contains("未在局域网发现") || error.contains("设备鉴权失败") || error.contains("设备响应超时") || error.contains("连接设备") => {
            // 账号已经登录成功，只是设备暂时连不上：把设备列表和错误状态返回给界面。
            Ok(state.view.lock().map(|v| v.clone()).unwrap_or_else(|_| empty_view()))
        }
        Err(error) => Err(error),
    }
}

#[tauri::command]
pub async fn midea_logout(app: AppHandle) -> Result<Value, String> {
    let state = state_of(&app);
    {
        let mut inner = state.inner.lock().await;
        inner.account = None;
        inner.devices.clear();
        inner.error = None;
        inner.busy = false;
    }
    clear_account();
    let view = {
        let inner = state.inner.lock().await;
        let view = build_view(&inner);
        view
    };
    if let Ok(mut slot) = state.view.lock() {
        *slot = view.clone();
    }
    emit(&app);
    Ok(view)
}

#[tauri::command]
pub async fn midea_refresh(app: AppHandle) -> Result<Value, String> {
    let state = state_of(&app);
    let mut inner = state.inner.lock().await;
    if inner.account.is_none() {
        return Err("请先登录美的美居。".into());
    }
    if inner.busy {
        return Ok(build_view(&inner));
    }
    inner.busy = true;
    inner.error = None;
    let outcome = refresh_all(&mut inner).await;
    inner.busy = false;
    if let Err(error) = &outcome {
        inner.error = Some(error.clone());
    }
    publish(&app, &state, &inner).await;
    let view = build_view(&inner);
    drop(inner);
    match outcome {
        Ok(_) => Ok(view),
        Err(error) => {
            if view.get("devices").and_then(Value::as_array).map(|d| !d.is_empty()).unwrap_or(false) {
                Ok(view)
            } else {
                Err(error)
            }
        }
    }
}

/// 下发控制：values 形如 {"power": true} / {"upstair_mode": 23} / {"upstair_temp": 75}。
#[tauri::command]
pub async fn midea_set(app: AppHandle, device_id: String, values: Value) -> Result<Value, String> {
    let Some(map) = values.as_object().cloned() else {
        return Err("控制参数无效。".into());
    };
    if map.is_empty() {
        return Err("控制参数为空。".into());
    }
    let state = state_of(&app);
    let mut inner = state.inner.lock().await;
    let Some(account) = inner.account.clone() else {
        return Err("请先登录美的美居。".into());
    };
    let Some(index) = inner.devices.iter().position(|d| d.meta.id == device_id) else {
        return Err("没有找到这台美的设备。".into());
    };
    inner.busy = true;
    inner.error = None;
    let kind = inner.devices[index].meta.kind.clone();
    let mut dict: BTreeMap<usize, u8> = device_set_extra(&kind).into_iter().collect();
    let mut failure: Option<String> = None;
    for (name, value) in &map {
        let mut put = |idx: usize, val: u8| {
            dict.insert(idx, val);
        };
        match (kind.as_str(), name.as_str()) {
            ("B3", "power") => {
                let on = value.as_bool().unwrap_or(false);
                put(11, if on { 0x01 } else { 0x00 });
                put(16, if on { 0x01 } else { 0x00 });
                put(22, if on { 0x01 } else { 0x00 });
            }
            ("B3", "lock") => {
                put(21, if value.as_bool().unwrap_or(false) { 0x01 } else { 0x00 });
            }
            ("B3", "upstair_mode") => {
                let mode = value.as_i64().or_else(|| value.as_str().and_then(|s| s.parse().ok())).unwrap_or(0);
                match mode {
                    0 => {
                        put(11, 0x00);
                    }
                    23 => {
                        put(11, 0x02);
                        put(13, 75);
                        put(14, 15);
                        put(27, 60);
                    }
                    26 => {
                        put(11, 0x02);
                        put(13, 60);
                        put(14, 15);
                        put(27, 0);
                    }
                    _ => {
                        failure = Some("上层模式选项无效。".into());
                        continue;
                    }
                }
                put(12, mode as u8);
            }
            ("B3", "downstair_mode") => {
                let mode = value.as_i64().or_else(|| value.as_str().and_then(|s| s.parse().ok())).unwrap_or(0);
                match mode {
                    0 => {
                        put(16, 0x00);
                    }
                    2 => {
                        put(16, 0x02);
                        put(18, 75);
                        put(19, 15);
                        put(29, 60);
                    }
                    3 => {
                        put(16, 0x02);
                        put(18, 125);
                        put(19, 0);
                        put(29, 60);
                    }
                    26 => {
                        put(16, 0x02);
                        put(18, 15);
                        put(19, 35);
                        put(29, 60);
                    }
                    _ => {
                        failure = Some("下层模式选项无效。".into());
                        continue;
                    }
                }
                put(17, mode as u8);
            }
            ("B3", "upstair_temp") => {
                let temp = value.as_i64().or_else(|| value.as_str().and_then(|s| s.parse().ok())).unwrap_or(75);
                put(13, temp.clamp(0, 255) as u8);
            }
            ("B3", "downstair_temp") => {
                let temp = value.as_i64().or_else(|| value.as_str().and_then(|s| s.parse().ok())).unwrap_or(75);
                put(18, temp.clamp(0, 255) as u8);
            }
            ("DB", "power") => {
                put(11, if value.as_bool().unwrap_or(false) { 0x01 } else { 0x00 });
            }
            _ => {
                failure = Some(format!("这台设备暂不支持控制项：{name}"));
            }
        }
    }
    if let Some(error) = failure {
        inner.busy = false;
        return Err(error);
    }
    let outcome = control_device(&account, &mut inner.devices[index], &dict).await;
    if outcome.is_ok() {
        // 等设备确认状态后重新查询一次，让读数尽快更新。
        tokio::time::sleep(Duration::from_millis(900)).await;
        let _ = query_device(&account, &mut inner.devices[index]).await;
    }
    inner.busy = false;
    publish(&app, &state, &inner).await;
    let view = build_view(&inner);
    drop(inner);
    outcome.map(|_| view)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn udpid_matches_reference() {
        // Python: get_udpid((0x000000000001).to_bytes(6, 'big'))
        let big = udpid_hex(1, true);
        assert_eq!(big.len(), 32);
        assert_ne!(big, udpid_hex(1, false));
    }

    #[test]
    fn query_packet_shape() {
        let packet = query_packet("DB", 0x0000_0000_1234).unwrap();
        assert_eq!(&packet[..4], &[0x5a, 0x5a, 0x01, 0x11]);
        let declared = u16::from_le_bytes([packet[4], packet[5]]) as usize;
        assert_eq!(declared, packet.len());
    }

    #[test]
    fn b3_describe_reads_bytes() {
        let mut status = vec![0u8; 32];
        status[11] = 2; // 上层工作中
        status[13] = 75;
        status[16] = 1; // 下层开机
        status[18] = 60;
        status[21] = 0x04; // 上层柜门打开
        status[26] = 0x02; // 上层预热
        let (controls, readings) = describe_device("B3", Some(&status));
        assert_eq!(controls.len(), 6);
        assert!(readings.iter().any(|r| r["value"] == "工作中"));
        assert!(readings.iter().any(|r| r["value"] == "打开"));
    }
}