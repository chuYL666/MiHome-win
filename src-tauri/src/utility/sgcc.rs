//! 国家电网（网上国网 95598 网页接口 www.95598.cn/api）只读接入。
//!
//! 协议移植自社区公开实现（MiHomeHub 的 StateGridUtilityProvider）：
//! 握手用本地一次性密钥加密 `client_id`，`skey` 用服务端 SM2 公钥加密该密钥，
//! 之后的每个请求都是 SM4-CBC-PKCS7 密文 + SM3(cipher+timestamp) 摘要的信封；
//! 登录走账号 + MD5 大写密码摘要（站点题目挑战时自动补一次应答），再拿登录
//! 令牌换 PKCE 授权的 bearer，业务接口（户号 / 余额 / 年账单 / 日用电）都带
//! `_access_token`、`_t` 半段令牌。这里只做读；登录密码由上层用系统凭据库加密保存，用于登录态失效后自动重登。
use super::*;
use md5::{Digest as _, Md5};
use sm3::Digest as _;
use sm2::elliptic_curve::common::getrandom::SysRng;
use sm2::pke::EncryptingKey;
use sm3::Sm3;
use sm4::Sm4;
use std::time::Duration;

type Sm4CbcEnc = cbc::Encryptor<Sm4>;
type Sm4CbcDec = cbc::Decryptor<Sm4>;

use cbc::cipher::block_padding::Pkcs7;

const BASE_API: &str = "https://www.95598.cn/api";
const KEY_API: &str = "/oauth2-95598/outer/c02/f03";
const AUTHORIZE_API: &str = "/oauth2-95598/oauth/authorize";
const WEB_TOKEN_API: &str = "/oauth2-95598/outer/getWebToken";
const LOGIN_API: &str = "/osg-web0004/open/c44/f06";
const ACCOUNTS_API: &str = "/osg-open-uc0001/member/c9/f02";
const BALANCE_API: &str = "/osg-open-bc0001/member/c05/f01";
const BILL_API: &str = "/osg-open-bc0001/member/c01/f02";
const DAILY_API: &str = "/osg-web0004/member/c24/f01";
/// 带 bearer 头 / 信封里放半段令牌的接口（与原实现同一份清单，含未用到但线上存在的缴费接口）。
const AUTH_APIS: [&str; 5] = [
    ACCOUNTS_API,
    BALANCE_API,
    BILL_API,
    "/osg-open-bc0001/member/c04/f03",
    DAILY_API,
];
const STATE_VALUE: &str = "464606a4-184c-4beb-b442-2ab7761d0796";
const APP_KEY: &str = "0329843199564c55809c77959792b558";
/// 95598 网关的 SM2 公钥（未压缩点 04||X||Y）；握手成功后以服务端返回的为准。
const DEFAULT_SERVER_PUBLIC_KEY: &str = "04461932EDC916BFEF2EA324056296214E8281FDF9F962C82E28D59C7B98BB5ED479801B8AB8F86E933B73A136A431D40E0FF769A7209E63E67C8B9326F277A058";
const JSON_TYPE: &str = "application/json;charset=UTF-8";
const FORM_TYPE: &str = "application/x-www-form-urlencoded; charset=UTF-8";
const TOKEN_LIFE_SECONDS: i64 = 14 * 86400;
const VERIFIER_ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

// ---------- 国密原语：SM4-CBC-PKCS7 / SM3 / SM2(C1C3C2) ----------

fn to_hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(out, "{byte:02x}");
    }
    out
}

fn decode_hex(text: &str) -> Option<Vec<u8>> {
    let text = text.trim();
    if text.len() % 2 != 0 || !text.is_ascii() {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|index| u8::from_str_radix(text.get(index..index + 2)?, 16).ok())
        .collect()
}

/// 网关约定：字符串的 ASCII 字节再转成小写十六进制文本（SM2 明文、skey）。
fn hex_of_ascii(text: &str) -> String {
    to_hex(text.as_bytes())
}

fn random_hex(len: usize) -> String {
    use rand::RngCore;
    let mut bytes = vec![0u8; len / 2];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    to_hex(&bytes)
}

fn md5_hex_upper(text: &str) -> String {
    let mut hasher = Md5::new();
    hasher.update(text.as_bytes());
    to_hex(&hasher.finalize()).to_uppercase()
}

fn sm3_hex(text: &str) -> String {
    let mut hasher = Sm3::new();
    hasher.update(text.as_bytes());
    to_hex(&hasher.finalize())
}

/// SM4 密钥取 keyText 前 16 个 ASCII 字节，IV 取前 8 + 后 8 个 ASCII 字节。
fn sm4_key_iv(key_text: &str) -> ([u8; 16], [u8; 16]) {
    let bytes = key_text.as_bytes();
    let mut key = [0u8; 16];
    let key_len = bytes.len().min(16);
    key[..key_len].copy_from_slice(&bytes[..key_len]);
    let mut iv = [0u8; 16];
    let head = bytes.len().min(8);
    iv[..head].copy_from_slice(&bytes[..head]);
    let tail = bytes.len().min(8);
    iv[16 - tail..].copy_from_slice(&bytes[bytes.len() - tail..]);
    (key, iv)
}

fn sm4_cbc_encrypt_base64(key_text: &str, plain: &str) -> Result<String> {
    let (key, iv) = sm4_key_iv(key_text);
    let message = plain.as_bytes();
    let mut buffer = vec![0u8; message.len() + 16];
    buffer[..message.len()].copy_from_slice(message);
    let encrypted = Sm4CbcEnc::new(&key.into(), &iv.into())
        .encrypt_padded_mut::<Pkcs7>(&mut buffer, message.len())
        .map_err(|_| schema("国网请求加密失败"))?;
    Ok(B64.encode(encrypted))
}

fn sm4_cbc_decrypt_to_text(key_text: &str, base64_text: &str) -> Result<String> {
    let raw = B64.decode(base64_text.trim()).map_err(|_| schema("国网返回数据不是合法 Base64"))?;
    if raw.is_empty() || raw.len() % 16 != 0 {
        return Err(schema("国网返回数据长度异常"));
    }
    let (key, iv) = sm4_key_iv(key_text);
    let mut buffer = raw.clone();
    let decrypted = Sm4CbcDec::new(&key.into(), &iv.into())
        .decrypt_padded_mut::<Pkcs7>(&mut buffer)
        .map_err(|_| schema("国网返回数据解密失败"))?;
    Ok(String::from_utf8_lossy(decrypted).to_string())
}

/// 用 95598 服务端 SM2 公钥加密字符串的 ASCII 字节，返回小写 hex（04 开头，C1C3C2）。
fn sm2_wrap_hex(plain_ascii: &str, public_key_hex: &str) -> Result<String> {
    let key_bytes = decode_hex(public_key_hex).ok_or_else(|| schema("国网服务端公钥格式异常"))?;
    let key = EncryptingKey::from_sec1_bytes(&key_bytes).map_err(|_| schema("国网服务端公钥格式异常"))?;
    let output = key
        .encrypt(&mut SysRng, plain_ascii.as_bytes())
        .map_err(|_| schema("国网参数加密失败"))?;
    let mut hex = to_hex(&output);
    if !hex.starts_with("04") {
        hex.insert_str(0, "04");
    }
    Ok(hex)
}

// ---------- 会话 ----------

#[derive(Clone, Default)]
pub(super) struct Session {
    pub account: String,
    pub key_code: String,
    pub public_key: String,
    pub token: String,
    pub access_token: String,
    pub access_deadline: i64,
    pub expires_at: i64,
    pub user_info: String,
}

impl Session {
    pub(super) fn from_account(account: &GridAccount) -> Self {
        Self {
            account: account.phone.clone(),
            key_code: account.key_code.clone(),
            public_key: account.public_key.clone(),
            token: account.token.clone(),
            access_token: account.access_token.clone(),
            access_deadline: account.access_deadline,
            expires_at: account.token_expires_at,
            user_info: account.user_info.clone(),
        }
    }

    /// 把刷新后的令牌写回账号（只存令牌与口令摘要之外的东西，不存密码）。
    pub(super) fn write_to(&self, account: &mut GridAccount) {
        account.key_code = self.key_code.clone();
        account.public_key = self.public_key.clone();
        account.token = self.token.clone();
        account.access_token = self.access_token.clone();
        account.access_deadline = self.access_deadline;
        account.token_expires_at = self.expires_at;
        account.user_info = self.user_info.clone();
    }

    fn info(&self) -> Value {
        if self.user_info.trim().is_empty() {
            return Value::Null;
        }
        serde_json::from_str(&self.user_info).unwrap_or(Value::Null)
    }

    fn user_id(&self) -> String {
        text(&self.info(), &["userId"])
    }

    /// 国网登录用户名：优先 loginAccount，没有就用昵称。
    fn login_name(&self) -> String {
        let info = self.info();
        let name = text(&info, &["loginAccount"]);
        if !name.is_empty() {
            name
        } else {
            text(&info, &["nickname"])
        }
    }
}

fn half_head(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    chars[..chars.len() / 2].iter().collect()
}

fn half_tail(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    chars[chars.len() / 2..].iter().collect()
}

fn base64_url(bytes: &[u8]) -> String {
    B64.encode(bytes).trim_end_matches('=').replace('+', "-").replace('/', "_")
}

/// PKCE：32 字节随机数映射到 64 字符 URL-safe 字母表，再做 base64url。
fn generate_code_verifier() -> String {
    use rand::RngCore;
    let mut random = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut random);
    let chars: Vec<u8> = random
        .iter()
        .map(|byte| VERIFIER_ALPHABET[(*byte as usize) % VERIFIER_ALPHABET.len()])
        .collect();
    base64_url(&chars)
}

fn generate_code_challenge(verifier: &str) -> String {
    let mut hasher = Sm3::new();
    hasher.update(verifier.as_bytes());
    base64_url(&hasher.finalize())
}

// ---------- 网关响应字段 ----------

/// 业务层：data.bizrt（如有）否则 data，否则根节点本身。
fn payload(root: &Value) -> Option<&Value> {
    root.as_object()?;
    if let Some(data) = root.get("data").filter(|data| data.is_object()) {
        if let Some(biz) = data.get("bizrt").filter(|biz| biz.is_object()) {
            return Some(biz);
        }
        return Some(data);
    }
    Some(root)
}

fn service_result(root: &Value) -> Option<&Value> {
    root.get("data")?.get("srvrt")
}

fn service_result_code(root: &Value) -> String {
    service_result(root).map(|srvrt| text(srvrt, &["resultCode"])).unwrap_or_default()
}

/// 网关 code=1 只代表信封成功，业务结果码在 data.srvrt.resultCode。
fn check_ok(root: &Value) -> bool {
    let code = text(root, &["code"]);
    if !matches!(code.as_str(), "1" | "0000" | "000000") {
        return false;
    }
    let result_code = service_result_code(root);
    result_code.is_empty() || result_code == "0000" || result_code == "0"
}

fn message_of(root: &Value) -> String {
    let result_message = service_result(root).map(|srvrt| text(srvrt, &["resultMessage"])).unwrap_or_default();
    if !result_message.is_empty() {
        return result_message;
    }
    let message = text(root, &["message"]);
    if !message.is_empty() {
        return message;
    }
    text(root, &["errmsg"])
}

/// 网关请求异常码：message 形如「请求异常【GB014】」。
fn gateway_tag(message: &str) -> String {
    let Some(start) = message.find('【') else { return String::new() };
    let rest = &message[start + '【'.len_utf8()..];
    let Some(end) = rest.find('】') else { return String::new() };
    let tag = rest[..end].trim();
    if tag.starts_with("GB") || tag.starts_with("GC") {
        tag.to_string()
    } else {
        String::new()
    }
}

fn is_gateway_timeout(code: &str, message: &str) -> bool {
    code == "11401" || message.contains("网络连接超时") || message.contains("RK001")
}

fn classify(code: &str, message: &str, fallback: &str) -> AppError {
    if code == "RK001" {
        return transient("国家电网今日登录尝试次数已达上限（RK001），电脑端与手机 App 的每日额度是分开的，请明天再试");
    }
    if is_gateway_timeout(code, message) {
        return transient("国家电网接口响应超时，请稍后重试");
    }
    if code == "-200" || code == "-201" {
        return auth(format!("国家电网登录已失效（code={code}），请重新登录"));
    }
    if code.is_empty() {
        return transient(format!("{fallback}：接口返回为空或网络异常"));
    }
    let tag = gateway_tag(message);
    if tag == "GB016" {
        return auth("国家电网登录校验本机时间失败，请校准电脑系统时间后重试");
    }
    if tag == "GB013" || tag == "GB014" {
        return transient("国家电网登录握手校验未通过，请重试");
    }
    if !tag.is_empty() {
        return transient(format!("国家电网登录服务暂时不可用（{tag}），请稍后重试"));
    }
    let detail = if message.is_empty() { "站点返回异常" } else { message };
    schema(format!("{fallback}（code={code}）：{detail}"))
}

// ---------- HTTP ----------

pub(super) fn client() -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| transient("无法创建网络连接"))
}

fn base_headers(ts_text: &str) -> Vec<(String, String)> {
    vec![
        ("Accept".into(), JSON_TYPE.into()),
        ("Content-Type".into(), JSON_TYPE.into()),
        ("version".into(), "1.0".into()),
        ("source".into(), "0901".into()),
        ("timestamp".into(), ts_text.into()),
        ("wsgwType".into(), "web".into()),
        ("appKey".into(), APP_KEY.into()),
    ]
}

fn build_headers(ts_text: &str, key_code: &str, bearer: Option<(&str, &str)>) -> Vec<(String, String)> {
    let mut headers = base_headers(ts_text);
    if !key_code.is_empty() {
        headers.push(("keyCode".into(), key_code.into()));
    }
    if let Some((access_token, token)) = bearer {
        if !access_token.is_empty() {
            headers.push(("Authorization".into(), format!("Bearer {}", half_head(access_token))));
            headers.push(("t".into(), half_head(token)));
        }
    }
    headers
}

async fn post_raw(client: &reqwest::Client, url: &str, body: String, headers: Vec<(String, String)>) -> Result<Value> {
    let mut request = client.post(url);
    for (name, value) in headers {
        request = request.header(name, value);
    }
    let response = request.body(body.into_bytes()).send().await.map_err(|error| {
        if error.is_timeout() {
            transient("国家电网接口请求超时，请检查网络后重试")
        } else {
            transient("国家电网接口网络请求失败，请检查网络后重试")
        }
    })?;
    let status = response.status().as_u16();
    if status == 401 || status == 403 {
        return Err(auth(format!("国家电网登录态已失效（HTTP {status}）")));
    }
    if status == 429 || status >= 500 {
        return Err(transient(format!("国家电网接口暂时不可用（HTTP {status}）")));
    }
    if !(200..300).contains(&status) {
        return Err(schema(format!("国家电网接口返回异常（HTTP {status}）")));
    }
    let raw = response.text().await.map_err(|_| transient("读取国家电网响应失败"))?;
    let trimmed = raw.trim();
    if !trimmed.starts_with('{') {
        return Err(transient("国家电网接口返回的不是 JSON（可能触发了验证或限流）"));
    }
    serde_json::from_str::<Value>(trimmed).map_err(|_| schema("国家电网接口返回的 JSON 解析失败"))
}

fn compact(value: &Value) -> Result<String> {
    serde_json::to_string(value).map_err(|_| schema("国网请求序列化失败"))
}

/// 回包有两种形状：{"encryptData":...} 或 {"data":"<密文>"}，用本次请求的 SM4 密钥解开。
fn decrypt_response(plain: Value, key: &str) -> Value {
    let mut blob = text(&plain, &["encryptData"]);
    if blob.is_empty() {
        if let Some(Value::String(data)) = plain.get("data") {
            blob = data.clone();
        }
    }
    if blob.is_empty() {
        return plain;
    }
    let Ok(decrypted) = sm4_cbc_decrypt_to_text(key, &blob) else { return plain };
    serde_json::from_str::<Value>(&decrypted).unwrap_or(plain)
}

// ---------- 信封与登录 ----------

fn build_envelope(payload_value: &Value, session: &Session, ts: i64, wrap: bool, request_key: &str) -> Result<Value> {
    let inner = if !wrap {
        payload_value.clone()
    } else {
        json!({
            "_access_token": half_tail(&session.access_token),
            "_t": half_tail(&session.token),
            "_data": payload_value,
            "timestamp": ts,
        })
    };
    let inner_text = compact(&inner)?;
    let cipher = sm4_cbc_encrypt_base64(request_key, &inner_text)?;
    let ts_text = ts.to_string();
    let public_key = if session.public_key.is_empty() { DEFAULT_SERVER_PUBLIC_KEY } else { session.public_key.as_str() };
    Ok(json!({
        "data": format!("{cipher}{}", sm3_hex(&format!("{cipher}{ts_text}"))),
        "skey": sm2_wrap_hex(&hex_of_ascii(request_key), public_key)?,
        "timestamp": ts_text,
    }))
}

/// 发一个加密信封请求，返回用本次一次性密钥解密后的 JSON。
async fn post_envelope(
    client: &reqwest::Client,
    api: &str,
    payload_value: &Value,
    session: &Session,
    wrap: bool,
    ts: i64,
) -> Result<Value> {
    let request_key = random_hex(32);
    let envelope = build_envelope(payload_value, session, ts, wrap, &request_key)?;
    let ts_text = ts.to_string();
    let bearer = if AUTH_APIS.contains(&api) && !session.access_token.is_empty() {
        Some((session.access_token.as_str(), session.token.as_str()))
    } else {
        None
    };
    let headers = build_headers(&ts_text, &session.key_code, bearer);
    let raw = post_raw(client, &format!("{BASE_API}{api}"), compact(&envelope)?, headers).await?;
    Ok(decrypt_response(raw, &request_key))
}

fn is_handshake_retryable(code: &str, message: &str) -> bool {
    if code != "10003" && code != "10004" {
        return false;
    }
    let tag = gateway_tag(message);
    tag == "GB013" || tag == "GB014"
}

/// 握手换会话密钥：GB013/GB014 换新密钥重试一次，第三次改用旧版 raw 写法兼容旧节点。
async fn handshake(client: &reqwest::Client, session: &mut Session) -> Result<()> {
    let max_attempts = 3;
    let mut local_key = random_hex(32);
    let mut code = String::new();
    let mut message = String::new();
    for attempt in 0..max_attempts {
        if attempt > 0 {
            local_key = random_hex(32);
            tokio::time::sleep(Duration::from_millis(350 * attempt as u64)).await;
        }
        let ts = now_ms();
        let ts_text = ts.to_string();
        let inner = compact(&json!({ "client_id": APP_KEY }))?;
        let cipher = sm4_cbc_encrypt_base64(&local_key, &inner)?;
        let skey_plain = if attempt == max_attempts - 1 { local_key.clone() } else { hex_of_ascii(&local_key) };
        let body = json!({
            "data": format!("{cipher}{}", sm3_hex(&format!("{cipher}{ts_text}"))),
            "skey": sm2_wrap_hex(&skey_plain, DEFAULT_SERVER_PUBLIC_KEY)?,
            "client_id": APP_KEY,
            "timestamp": ts_text,
        });
        let raw = post_raw(client, &format!("{BASE_API}{KEY_API}"), compact(&body)?, base_headers(&ts_text)).await?;
        let decrypted = decrypt_response(raw, &local_key);
        let key_code = payload(&decrypted).map(|biz| text(biz, &["keyCode"])).unwrap_or_default();
        if !key_code.is_empty() {
            session.key_code = key_code;
            let public_key = payload(&decrypted).map(|biz| text(biz, &["publicKey"])).unwrap_or_default();
            session.public_key = if public_key.is_empty() { DEFAULT_SERVER_PUBLIC_KEY.into() } else { public_key };
            return Ok(());
        }
        code = text(&decrypted, &["code"]);
        message = message_of(&decrypted);
        if !is_handshake_retryable(&code, &message) {
            break;
        }
    }
    Err(classify(&code, &message, "握手没拿到会话密钥"))
}

/// PKCE 授权换取访问令牌；已有未过期的访问令牌时直接返回。
async fn ensure_bearer(client: &reqwest::Client, session: &mut Session) -> Result<()> {
    if !session.access_token.is_empty() && now_secs() < session.access_deadline {
        return Ok(());
    }
    if session.token.is_empty() {
        return Err(auth("国家电网登录已过期，请重新登录"));
    }
    let code_verifier = generate_code_verifier();
    let code_challenge = generate_code_challenge(&code_verifier);
    let ts = now_ms();
    let ts_text = ts.to_string();
    let form = [
        ("client_id", APP_KEY.to_string()),
        ("response_type", "code".to_string()),
        ("redirect_url", "/test".to_string()),
        ("timestamp", ts_text.clone()),
        ("rsi", session.token.clone()),
        ("code_challenge", code_challenge),
        ("code_challenge_method", "sm3".to_string()),
    ];
    let form_text = form
        .iter()
        .map(|(key, value)| {
            let encode = |text: &str| url::form_urlencoded::byte_serialize(text.as_bytes()).collect::<String>();
            format!("{}={}", encode(key), encode(value))
        })
        .collect::<Vec<_>>()
        .join("&");
    let mut headers = build_headers(&ts_text, &session.key_code, None);
    if let Some(slot) = headers.iter_mut().find(|(name, _)| name == "Content-Type") {
        slot.1 = FORM_TYPE.into();
    }
    let auth_raw = post_raw(client, &format!("{BASE_API}{AUTHORIZE_API}"), form_text, headers).await?;
    // 授权接口的回包是用登录令牌本身加密的。
    let auth_plain = decrypt_response(auth_raw, &session.token);
    let redirect = payload(&auth_plain).map(|node| text(node, &["redirect_url"])).unwrap_or_default();
    let Some(code_at) = redirect.find("code=") else {
        let code = text(&auth_plain, &["code"]);
        return Err(auth(format!("国家电网登录态已失效（换取授权码失败 code={code}），请重新登录")));
    };
    let code32: String = redirect[code_at + 5..].chars().take(32).collect();
    let token_payload = json!({
        "grant_type": "authorization_code",
        "sign": sm3_hex(&format!("{APP_KEY}{ts_text}")),
        "state": STATE_VALUE,
        "key_code": session.key_code,
        "client_id": APP_KEY,
        "timestamp": ts,
        "code": code32,
        "code_verifier": code_verifier,
    });
    let token_plain = post_envelope(client, WEB_TOKEN_API, &token_payload, session, false, ts).await?;
    let access_token = payload(&token_plain).map(|biz| text(biz, &["access_token"])).unwrap_or_default();
    if access_token.is_empty() {
        return Err(auth("国家电网登录态已失效（换取访问令牌失败），请重新登录"));
    }
    let expires_in = payload(&token_plain)
        .and_then(|biz| number(biz, &["expiresIn"]))
        .unwrap_or(1800.0);
    session.access_token = access_token;
    session.access_deadline = now_secs() + (expires_in as i64 - 300).max(60);
    Ok(())
}

fn build_login_body(account: &str, digest_upper: &str, with_answer: bool) -> Value {
    let mut body = json!({
        "params": {
            "uscInfo": {
                "devciceIp": "",
                "tenant": "state_grid",
                "member": "0902",
                "devciceId": "",
            },
            "quInfo": {
                "optSys": "android",
                "pushId": "000000",
                "addressProvince": "110100",
                "password": digest_upper,
                "addressRegion": "110101",
                "account": account,
                "addressCity": "330100",
            },
        },
    });
    if with_answer {
        body["complexSliderRet"] = json!(0);
        body["complexSliderType"] = json!("clickImg");
    }
    body
}

/// 账号密码登录：握手 → 登录换令牌（含站点挑战自动应答与网关超时重试一次）→ 换 bearer。
pub(super) async fn login(client: &reqwest::Client, account: &str, password: &str) -> Result<Session> {
    let account = account.trim();
    if account.is_empty() {
        return Err(invalid("请先填写国网账号（手机号）"));
    }
    if password.is_empty() {
        return Err(invalid("请先填写国网密码"));
    }
    let mut session = Session { account: account.to_string(), ..Session::default() };
    handshake(client, &mut session).await?;

    let digest = md5_hex_upper(password);
    let mut retried_timeout = false;
    let mut plain;
    loop {
        let ts = now_ms();
        plain = post_envelope(client, LOGIN_API, &build_login_body(account, &digest, false), &session, true, ts).await?;
        let mut code = text(&plain, &["code"]);
        let mut token = payload(&plain).map(|biz| text(biz, &["token"])).unwrap_or_default();
        if token.is_empty() && (code == "RK1003" || code == "RK007" || code == "RK008") {
            // 空手那一发可能回站点挑战：补上题目答案再发一次。
            let ts = now_ms();
            plain = post_envelope(client, LOGIN_API, &build_login_body(account, &digest, true), &session, true, ts).await?;
            code = text(&plain, &["code"]);
            token = payload(&plain).map(|biz| text(biz, &["token"])).unwrap_or_default();
        }
        if token.is_empty()
            && !retried_timeout
            && code != "RK007"
            && code != "RK008"
            && code != "RK1003"
            && is_gateway_timeout(&code, &message_of(&plain))
        {
            retried_timeout = true;
            tokio::time::sleep(Duration::from_millis(900)).await;
            continue;
        }
        if !token.is_empty() {
            session.token = token;
            session.expires_at = now_secs() + TOKEN_LIFE_SECONDS;
            let user_info = payload(&plain)
                .and_then(|biz| biz.get("userInfo").cloned())
                .and_then(|info| match info {
                    Value::Array(items) => items.into_iter().next(),
                    other => Some(other),
                });
            session.user_info = user_info.map(|info| info.to_string()).unwrap_or_else(|| "{}".into());
            ensure_bearer(client, &mut session).await?;
            return Ok(session);
        }
        break;
    }

    let code = text(&plain, &["code"]);
    let result_code = service_result_code(&plain);
    let message = message_of(&plain);
    // 95598 网页通道按登录标识计日额度：RK001 / 11401 常伴随「网络连接超时（RK001）」，当天重试无用。
    if code == "RK001" || code == "11401" || result_code == "RK001" || message.contains("RK001") {
        return Err(transient(
            "国家电网今日登录尝试次数已达上限（RK001），电脑端与手机 App 的每日额度是分开的，请明天再试",
        ));
    }
    if code == "RK007" || code == "RK008" || code == "RK1003" {
        return Err(auth(format!(
            "国家电网登录需要完成滑块/安全验证（{code}），请稍后再试或先在官方网上国网 App 登录一次"
        )));
    }
    if is_gateway_timeout(&code, &message) {
        return Err(transient("国家电网登录服务响应超时，请稍后重试"));
    }
    if code == "-200" || code == "-201" {
        return Err(auth("国家电网登录已失效，请重新登录"));
    }
    // 网关信封成功不代表登录成功，真正的业务原因在 data.srvrt.resultCode / resultMessage。
    if result_code == "0050" || result_code == "0100" || result_code == "0101" || message.contains("密码") {
        let detail = if message.is_empty() { "账号或密码错误" } else { message.as_str() };
        return Err(auth(format!("国家电网登录失败：{detail}")));
    }
    let shown_code = if result_code.is_empty() { code } else { result_code };
    let detail = if !message.is_empty() && message != "成功" && message != "请求成功!" && message != "请求成功" {
        message
    } else {
        "账号或密码不正确，或站点要求额外验证".into()
    };
    Err(auth(format!("国家电网登录失败（code={shown_code}）：{detail}")))
}

/// 调一个业务接口，返回解密后的响应 JSON；要求网关与业务结果码都成功。
async fn call(client: &reqwest::Client, session: &mut Session, api: &str, payload_value: &Value) -> Result<Value> {
    ensure_bearer(client, session).await?;
    let mut plain = post_envelope(client, api, payload_value, session, true, now_ms()).await?;
    let mut code = text(&plain, &["code"]);
    if code == "-200" || code == "-201" {
        return Err(auth(format!("国家电网登录已失效（code={code}），请重新登录")));
    }
    // 网关回 10002 通常表示访问令牌已被服务端提前回收：清掉本地 access_token，
    // 用登录令牌重新换一次 bearer 后重试一次业务请求；若登录令牌也已失效，
    // ensure_bearer 会走 auth 分类，由上层触发「密码重登」链路。
    if code == "10002" && !session.token.is_empty() {
        session.access_token.clear();
        session.access_deadline = 0;
        ensure_bearer(client, session).await?;
        plain = post_envelope(client, api, payload_value, session, true, now_ms()).await?;
        code = text(&plain, &["code"]);
        if code == "-200" || code == "-201" {
            return Err(auth(format!("国家电网登录已失效（code={code}），请重新登录")));
        }
    }
    if !check_ok(&plain) {
        let message = message_of(&plain);
        let srv_code = service_result_code(&plain);
        let shown = if srv_code.is_empty() { code } else { srv_code };
        let detail = if message.is_empty() { "未知错误".to_string() } else { message };
        return Err(schema(format!("国家电网接口返回错误（code={shown}）：{detail}")));
    }
    Ok(plain)
}

// ---------- 业务请求与解析 ----------

#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct PowerUser {
    pub cons_no: String,
    pub cons_no_dst: String,
    pub pro_no: String,
    pub org_no: String,
    pub cons_type: String,
    pub scene_type: String,
    pub name: String,
}

fn usc_info() -> Value {
    json!({ "member": "0902", "devciceIp": "", "devciceId": "", "tenant": "state_grid" })
}

fn accounts_payload(session: &Session) -> Value {
    json!({
        "serviceCode": "01010049",
        "source": "0902",
        "target": "-1",
        "uscInfo": usc_info(),
        "quInfo": { "userId": session.user_id() },
        "token": session.token,
    })
}

fn balance_payload(session: &Session, user: &PowerUser) -> Value {
    json!({
        "data": {
            "srvCode": "",
            "serialNo": "",
            "channelCode": "0902",
            "funcCode": "WEBA1007200",
            "acctId": session.user_id(),
            "userName": session.login_name(),
            "promotType": "1",
            "promotCode": "1",
            "userAccountId": session.user_id(),
            "list": [{
                "consNoSrc": user.cons_no_dst,
                "proCode": user.pro_no,
                "sceneType": user.scene_type,
                "consNo": user.cons_no,
                "orgNo": user.org_no,
            }],
        },
        "serviceCode": "0101143",
        "source": "SGAPP",
        "target": user.pro_no,
    })
}

fn bill_payload(session: &Session, user: &PowerUser, year: i32) -> Value {
    json!({
        "data": {
            "acctId": session.user_id(),
            "channelCode": "0902",
            "clearCache": "11",
            "consType": user.cons_type,
            "funcCode": "ALIPAY_01",
            "orgNo": user.org_no,
            "proCode": user.pro_no,
            "promotCode": "1",
            "promotType": "1",
            "serialNo": "",
            "srvCode": "",
            "userName": "",
            "provinceCode": user.pro_no,
            "userAccountId": session.user_id(),
            "consNo": user.cons_no_dst,
            "queryYear": year,
        },
        "serviceCode": "BCP_000026",
        "source": "app",
        "target": user.pro_no,
    })
}

fn daily_payload(session: &Session, user: &PowerUser, year: i32, start: NaiveDate, end: NaiveDate) -> Value {
    json!({
        "params1": {
            "serviceCode": "01010049",
            "source": "0902",
            "target": "-1",
            "uscInfo": usc_info(),
            "quInfo": { "userId": session.user_id() },
            "token": session.token,
        },
        "params3": {
            "data": {
                "acctId": session.user_id(),
                "consNo": user.cons_no_dst,
                "consType": "01",
                "endTime": end.format("%Y-%m-%d").to_string(),
                "orgNo": user.org_no,
                "queryYear": year,
                "proCode": user.pro_no,
                "serialNo": "",
                "srvCode": "",
                "startTime": start.format("%Y-%m-%d").to_string(),
                "userName": session.login_name(),
                "funcCode": "WEBALIPAY_01",
                "channelCode": "0902",
                "clearCache": "11",
                "promotCode": "1",
                "promotType": "1",
            },
            "serviceCode": "BCP_000026",
            "source": "app",
            "target": user.pro_no,
        },
        "params4": "010103",
    })
}

/// 解析绑定的国网户号：过滤 elecTypeCode=05 的无关类型，字段名按原实现逐项兜底。
pub(super) fn parse_accounts(plain: &Value) -> Vec<PowerUser> {
    let data = plain.get("data");
    let list_node = data
        .and_then(|data| data.get("bizrt"))
        .and_then(|biz| biz.get("powerUserList"))
        .or_else(|| data.and_then(|data| data.get("powerUserList")));
    let Some(Value::Array(list)) = list_node else { return Vec::new() };
    let mut users = Vec::new();
    for row in list {
        let mut cons_no = text(row, &["consNo"]);
        let mut cons_no_dst = text(row, &["consNo_dst"]);
        if cons_no_dst.is_empty() {
            cons_no_dst = cons_no.clone();
        }
        if cons_no.is_empty() {
            cons_no = cons_no_dst.clone();
        }
        if cons_no.is_empty() {
            continue;
        }
        let elec_type_code = text(row, &["elecTypeCode"]);
        if elec_type_code == "05" {
            continue;
        }
        let mut pro_no = text(row, &["proNo"]);
        if pro_no.is_empty() {
            pro_no = text(row, &["provinceId"]);
        }
        let org_no = text(row, &["orgNo"]);
        let mut cons_type = text(row, &["constType"]);
        if cons_type.is_empty() {
            cons_type = text(row, &["consType"]);
        }
        if cons_type.is_empty() {
            cons_type = if elec_type_code.is_empty() { "01".into() } else { elec_type_code.clone() };
        }
        let mut scene_type = text(row, &["consSortCode"]);
        if scene_type.is_empty() {
            scene_type = elec_type_code;
        }
        let mut name = text(row, &["newConsName_dst"]);
        if name.is_empty() {
            name = text(row, &["consName_dst"]);
        }
        if name.is_empty() {
            name = text(row, &["consName"]);
        }
        users.push(PowerUser { cons_no, cons_no_dst, pro_no, org_no, cons_type, scene_type, name });
    }
    users
}

/// 余额 / 欠费：取 data.list[0]，按预付费 / 后付费与是否智能缴费区分。
pub(super) fn parse_balance(plain: &Value) -> (Option<f64>, Option<f64>) {
    let Some(list) = plain.get("data").and_then(|data| data.get("list")) else { return (None, None) };
    let row = match list {
        Value::Array(items) => items.first(),
        Value::Object(_) => Some(list),
        _ => None,
    };
    let Some(row) = row else { return (None, None) };
    let account_balance = number(row, &["accountBalance"]);
    let sum_money = number(row, &["sumMoney"]);
    let cons_type = text(row, &["consType"]);
    let is_ment = text(row, &["isMent"]);
    let balance = if let Some(balance) = account_balance.filter(|value| value.abs() > 0.000_001) {
        Some(balance)
    } else if cons_type == "1" {
        // 预付费账户：sumMoney 就是可用余额
        sum_money
    } else if cons_type == "0" && is_ment == "1" {
        // 账单制已缴清：sumMoney 是上期账单金额，余额以 accountBalance 为准（常为 0）
        Some(account_balance.unwrap_or(0.0))
    } else if cons_type == "0" {
        // 非智能缴费的账单制：sumMoney 按欠费展示为负数
        sum_money.map(|owed| -owed.abs())
    } else {
        account_balance.or(sum_money)
    };
    (balance, number(row, &["historyOwe"]))
}

#[derive(Clone, Debug, PartialEq)]
pub(super) struct MonthlyBill {
    pub month: String,
    pub cost: Option<f64>,
    pub usage: Option<f64>,
}

/// 年度逐月账单：data.mothEleList[{month, monthEleCost, monthEleNum}] 与 data.dataInfo 汇总。
pub(super) fn parse_year_bills(plain: &Value) -> (Vec<MonthlyBill>, Option<f64>, Option<f64>) {
    let Some(data) = plain.get("data") else { return (Vec::new(), None, None) };
    let mut bills = Vec::new();
    if let Some(Value::Array(rows)) = data.get("mothEleList") {
        for row in rows {
            let mut month = text(row, &["month"]);
            if month.is_empty() {
                month = text(row, &["yearMonth"]);
            }
            if month.is_empty() {
                continue;
            }
            let cost = number(row, &["monthEleCost"]).or_else(|| number(row, &["actualTotalAmount"]));
            let usage = number(row, &["monthEleNum"]).or_else(|| number(row, &["billingElectricity"]));
            if cost.is_none() && usage.is_none() {
                continue;
            }
            bills.push(MonthlyBill { month, cost, usage });
        }
    }
    let info = data.get("dataInfo");
    let total_usage = info.and_then(|info| number(info, &["totalEleNum"]));
    let total_cost = info.and_then(|info| number(info, &["totalEleCost"]));
    (bills, total_usage, total_cost)
}

/// 日用电：data.sevenEleList[{day/date, dayElePq}]。
pub(super) fn parse_daily_usage(plain: &Value) -> Vec<DailyRow> {
    let Some(Value::Array(rows)) = plain.get("data").and_then(|data| data.get("sevenEleList")) else {
        return Vec::new();
    };
    let mut result = Vec::new();
    for row in rows {
        let day_value = row
            .get("day")
            .filter(|value| !text_of(Some(value)).is_empty())
            .or_else(|| row.get("date"));
        let Some(date) = parse_date(day_value) else { continue };
        let Some(kwh) = number(row, &["dayElePq"]) else { continue };
        result.push(DailyRow {
            date: date.format("%Y-%m-%d").to_string(),
            kwh: (kwh * 100.0).round() / 100.0,
            temperature: None,
        });
    }
    result
}

/// 登录后拉取绑定的全部户号。
pub(super) async fn discover_accounts(client: &reqwest::Client, session: &mut Session) -> Result<Vec<PowerUser>> {
    let response = call(client, session, ACCOUNTS_API, &accounts_payload(session)).await?;
    Ok(parse_accounts(&response))
}

/// 拉一次某个国网户号的快照：余额/欠费、上月+本月的逐日用电、本年度逐月账单。
pub(super) async fn fetch_snapshot(client: &reqwest::Client, session: &mut Session, account_no: &str) -> Result<Snapshot> {
    if session.key_code.is_empty() || session.token.is_empty() {
        return Err(auth("国网会话缺少令牌，请重新登录"));
    }
    if session.public_key.is_empty() {
        session.public_key = DEFAULT_SERVER_PUBLIC_KEY.into();
    }
    let today = Local::now().date_naive();

    let accounts_response = call(client, session, ACCOUNTS_API, &accounts_payload(session)).await?;
    let users = parse_accounts(&accounts_response);
    let matched = users
        .iter()
        .find(|user| user.cons_no_dst.eq_ignore_ascii_case(account_no) || user.cons_no.eq_ignore_ascii_case(account_no));
    let user = match matched {
        Some(user) => user.clone(),
        None if account_no.is_empty() && !users.is_empty() => users[0].clone(),
        None => {
            let known = if users.is_empty() {
                "该账号下没有绑定户号".to_string()
            } else {
                format!(
                    "已绑定：{}",
                    users.iter().map(|user| user.cons_no_dst.clone()).collect::<Vec<_>>().join("、")
                )
            };
            return Err(auth(format!("当前国网账号下找不到户号 {account_no}（{known}），请重新授权对应账号")));
        }
    };

    // 余额 / 欠费
    let balance_response = call(client, session, BALANCE_API, &balance_payload(session, &user)).await?;
    let (balance, arrears) = parse_balance(&balance_response);

    // 上月 + 本月的逐日用电：某个月失败不拖累余额、另一月与月度账单。
    let mut daily = Vec::new();
    let this_month = today.with_day(1).unwrap_or(today);
    let previous_month = if this_month.month() == 1 {
        NaiveDate::from_ymd_opt(this_month.year() - 1, 12, 1)
    } else {
        NaiveDate::from_ymd_opt(this_month.year(), this_month.month() - 1, 1)
    };
    let mut seen = std::collections::BTreeSet::new();
    for month in previous_month.into_iter().chain(std::iter::once(this_month)) {
        let next_first = month
            .checked_add_months(chrono::Months::new(1))
            .unwrap_or(month);
        let month_end = next_first.pred_opt().unwrap_or(month);
        let end = if month_end >= today { today.pred_opt().unwrap_or(today) } else { month_end };
        if end < month {
            continue;
        }
        match call(client, session, DAILY_API, &daily_payload(session, &user, month.year(), month, end)).await {
            Ok(response) => {
                for row in parse_daily_usage(&response) {
                    if !seen.insert(row.date.clone()) {
                        continue;
                    }
                    daily.push(row);
                }
            }
            Err(error) if error.kind == "utilityAuth" => return Err(error),
            Err(_) => {}
        }
    }
    daily.sort_by(|first, second| first.date.cmp(&second.date));

    // 年度逐月账单
    let mut bills = Vec::new();
    match call(client, session, BILL_API, &bill_payload(session, &user, today.year())).await {
        Ok(response) => {
            let (monthly, _total_usage, _total_cost) = parse_year_bills(&response);
            for bill in monthly {
                let month = normalize_period(&bill.month);
                if month.len() < 7 {
                    continue;
                }
                bills.push(BillRow {
                    month,
                    amount: Some(((bill.cost.unwrap_or(0.0)) * 100.0).round() / 100.0),
                    kwh: bill.usage.map(|usage| (usage * 100.0).round() / 100.0),
                });
            }
            bills.sort_by(|first, second| first.month.cmp(&second.month));
        }
        Err(error) if error.kind == "utilityAuth" => return Err(error),
        Err(_) => {}
    }

    Ok(Snapshot { balance, arrears, metering_point_id: String::new(), daily, bills })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sm3_matches_standard_vector() {
        // GB/T 32905-2016 示例：SM3("abc")
        assert_eq!(sm3_hex("abc"), "66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0");
    }

    #[test]
    fn sm4_key_and_iv_follow_key_text_rules() {
        let (key, iv) = sm4_key_iv("0123456789abcdef0123456789abcdef");
        assert_eq!(&key, b"0123456789abcdef");
        assert_eq!(&iv[..8], b"01234567");
        assert_eq!(&iv[8..], b"89abcdef");
    }

    #[test]
    fn sm4_cbc_pkcs7_round_trips() {
        let key = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
        let plain = r#"{"client_id":"0329843199564c55809c77959792b558"}"#;
        let cipher = sm4_cbc_encrypt_base64(key, plain).expect("encrypt");
        assert_ne!(cipher, plain);
        assert_eq!(sm4_cbc_decrypt_to_text(key, &cipher).expect("decrypt"), plain);
    }

    #[test]
    fn sm2_wrap_returns_prefixed_hex_that_decrypts_with_the_matching_key() {
        // 取一对测试密钥，确认 sm2 密文是 04 开头的未压缩点格式，且能用私钥解回原文。
        use sm2::elliptic_curve::Generate;
        use sm2::pke::{DecryptingKey, Mode};
        let secret = sm2::SecretKey::generate();
        let public = secret.public_key();
        let public_hex = to_hex(&public.to_sec1_bytes());
        let plain = hex_of_ascii("a1b2c3d4");
        let wrapped = sm2_wrap_hex(&plain, &public_hex).expect("wrap");
        assert!(wrapped.starts_with("04"));
        let decrypting = DecryptingKey::new_with_mode(secret.to_nonzero_scalar(), Mode::C1C3C2);
        let bytes = decode_hex(&wrapped).expect("hex");
        let decrypted = decrypting.decrypt(&bytes).expect("decrypt");
        assert_eq!(String::from_utf8(decrypted).unwrap(), plain);
    }

    #[test]
    fn md5_digest_is_upper_hex() {
        assert_eq!(md5_hex_upper("123456"), "E10ADC3949BA59ABBE56E057F20F883E");
    }

    #[test]
    fn gateway_tag_extracts_gb_codes_only() {
        assert_eq!(gateway_tag("请求异常【GB014】"), "GB014");
        assert_eq!(gateway_tag("请求异常【GC01】"), "GC01");
        assert_eq!(gateway_tag("请求异常【XX01】"), "");
        assert_eq!(gateway_tag("普通错误"), "");
    }

    #[test]
    fn parse_accounts_filters_type_05_and_falls_back_fields() {
        let plain = json!({"data":{"bizrt":{"powerUserList":[
            {"consNo":"1101","consNo_dst":"1101-D","proNo":"11","orgNo":"01","elecTypeCode":"01","consName_dst":"张三家"},
            {"consNo":"1102","elecTypeCode":"05","consName":"无关"},
            {"consNo_dst":"1103","provinceId":"31","consSortCode":"02","newConsName_dst":"李四家"},
        ]}}});
        let users = parse_accounts(&plain);
        assert_eq!(users.len(), 2);
        assert_eq!(users[0].cons_no_dst, "1101-D");
        assert_eq!(users[0].cons_type, "01");
        assert_eq!(users[0].name, "张三家");
        assert_eq!(users[1].cons_no, "1103");
        assert_eq!(users[1].pro_no, "31");
        assert_eq!(users[1].scene_type, "02");
        assert_eq!(users[1].name, "李四家");
    }

    #[test]
    fn parse_balance_distinguishes_prepaid_and_bill_accounts() {
        let prepaid = json!({"data":{"list":[{"accountBalance":"0","sumMoney":"45.6","consType":"1","historyOwe":"0"}]}});
        assert_eq!(parse_balance(&prepaid), (Some(45.6), Some(0.0)));
        let postpaid = json!({"data":{"list":[{"accountBalance":"12.5","sumMoney":"100","consType":"0","isMent":"0","historyOwe":"20"}]}});
        assert_eq!(parse_balance(&postpaid), (Some(12.5), Some(20.0)));
        let settled = json!({"data":{"list":{"accountBalance":"0","sumMoney":"88","consType":"0","isMent":"1"}}});
        assert_eq!(parse_balance(&settled), (Some(0.0), None));
        let owed = json!({"data":{"list":[{"accountBalance":"0","sumMoney":"66.5","consType":"0","isMent":"0"}]}});
        assert_eq!(parse_balance(&owed), (Some(-66.5), None));
    }

    #[test]
    fn parse_year_bills_and_daily_usage() {
        let bills = json!({"data":{"mothEleList":[
            {"month":"202601","monthEleCost":"88.5","monthEleNum":"150"},
            {"yearMonth":"2026-02","actualTotalAmount":"90","billingElectricity":"160"},
            {"month":"202603"},
        ],"dataInfo":{"totalEleNum":"310","totalEleCost":"178.5"}}});
        let (monthly, total_usage, total_cost) = parse_year_bills(&bills);
        assert_eq!(monthly.len(), 2);
        assert_eq!(monthly[0], MonthlyBill { month: "202601".into(), cost: Some(88.5), usage: Some(150.0) });
        assert_eq!(monthly[1].month, "2026-02");
        assert_eq!((total_usage, total_cost), (Some(310.0), Some(178.5)));

        let daily = json!({"data":{"sevenEleList":[
            {"day":"2026-12-21","dayElePq":"4.567"},
            {"date":"20261222","dayElePq":5},
            {"day":"bad","dayElePq":"1"},
        ]}});
        let rows = parse_daily_usage(&daily);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].date, "2026-12-21");
        assert_eq!(rows[0].kwh, 4.57);
        assert_eq!(rows[1].date, "2026-12-22");
    }

    #[test]
    fn payload_prefers_bizrt_then_data_then_root() {
        let with_biz = json!({"code":"1","data":{"bizrt":{"token":"t"},"other":1}});
        assert_eq!(payload(&with_biz).unwrap()["token"], "t");
        let with_data = json!({"code":"1","data":{"token":"d"}});
        assert_eq!(payload(&with_data).unwrap()["token"], "d");
        let root = json!({"code":"RK1003","message":"需要验证"});
        assert_eq!(payload(&root).unwrap()["code"], "RK1003");
    }

    #[test]
    fn envelope_has_signature_and_decrypts_back_to_payload() {
        let session = Session {
            token: "0123456789abcdeffedcba9876543210".into(),
            access_token: "fedcba98765432100123456789abcdef".into(),
            public_key: DEFAULT_SERVER_PUBLIC_KEY.into(),
            ..Session::default()
        };
        let key = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
        let ts = 1_700_000_000_000_i64;
        let envelope = build_envelope(&json!({"x": 1}), &session, ts, true, key).expect("envelope");
        let data = envelope["data"].as_str().unwrap();
        let (cipher, signature) = data.split_at(data.len() - 64);
        // 签名是 SM3(密文 + 毫秒时间戳)，密文用本次一次性密钥 SM4 加密。
        assert_eq!(signature, sm3_hex(&format!("{cipher}{ts}")));
        let decrypted = sm4_cbc_decrypt_to_text(key, cipher).expect("decrypt");
        let parsed: Value = serde_json::from_str(&decrypted).expect("json");
        assert_eq!(parsed["_data"]["x"], 1);
        assert_eq!(parsed["timestamp"], ts);
        // 信封里放的是半段令牌：_access_token / _t 取后半段。
        assert_eq!(parsed["_t"], "fedcba9876543210");
        assert_eq!(parsed["_access_token"], "0123456789abcdef");
        assert_eq!(envelope["timestamp"], ts.to_string());
        assert!(envelope["skey"].as_str().unwrap().starts_with("04"));
    }

    #[test]
    fn half_tokens_split_head_and_tail() {
        assert_eq!(half_head("0123456789abcdeffedcba9876543210"), "0123456789abcdef");
        assert_eq!(half_tail("0123456789abcdeffedcba9876543210"), "fedcba9876543210");
        assert_eq!(half_head(""), "");
        assert_eq!(half_tail(""), "");
    }

}