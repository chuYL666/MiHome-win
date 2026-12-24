//! 电网用电接入（只读）：南方电网「南网在线」95598.csg.cn 与本文件同目录的 `sgcc` 子模块
//! （国家电网 95598 网页接口）。
//!
//! 协议参考社区公开的抓包实现（MiHomeHub 的 CsgUtilityProvider）：
//! 登录参数整体走 AES-128-CBC 零填充（固定 key/iv），部分新版接口的 `data`
//! 也是同一把钥匙加密的 Base64；登录用短信验证码换 `x-auth-token`，再用
//! `custNumber` 头去查绑定的缴费户号、余额、逐日用电与年度账单。
//! 这里只做读：不发短信以外的任何写请求；国网登录密码用系统凭据库加密保存，登录态失效时用于自动重登。
use crate::error::{AppError, Result};
use aes::Aes128;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use cbc::cipher::{block_padding::NoPadding, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use chrono::{Datelike, Local, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::Mutex,
    time::Duration,
};

mod sgcc;

type Aes128CbcEnc = cbc::Encryptor<Aes128>;
type Aes128CbcDec = cbc::Decryptor<Aes128>;

const CSG_BASE: &str = "https://95598.csg.cn/ucs/ma/zt/";
/// 与 95598.csg.cn 前端 JS 同一组参数加密钥匙（固定值，站点改版才需要更新）。
const CSG_PARAM_KEY: &[u8; 16] = b"cOdHFNHUNkZrjNaN";
const CSG_PARAM_IV: &[u8; 16] = b"oMChoRLZnTivcQyR";
const CSG_AREA_FALLBACK: &str = "030000";
const CSG_USER_AGENT: &str =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const CSG_NO_BINDS_MESSAGE: &str =
    "该账号还没有绑定用电户号，请先到南方电网官网（95598.csg.cn）登录后绑定户号后再试";
const DAILY_RETENTION_DAYS: usize = 400;

static STORE_LOCK: Mutex<()> = Mutex::new(());

fn storage(error: impl std::fmt::Display) -> AppError {
    AppError::new("utilityStorage", format!("保存电网账号失败：{error}"), false)
}
fn invalid(message: &str) -> AppError {
    AppError::new("utilityInvalid", message, false)
}
fn auth(message: impl Into<String>) -> AppError {
    AppError::new("utilityAuth", message, false)
}
fn transient(message: impl Into<String>) -> AppError {
    AppError::new("utilityNetwork", message, true)
}
fn schema(message: impl Into<String>) -> AppError {
    AppError::new("utilitySchema", message, false)
}

// ---------- 存储 ----------

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct UtilityStore {
    accounts: Vec<GridAccount>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct GridAccount {
    id: String,
    provider: String,
    phone: String,
    token: String,
    /// 国网会话（只在 provider 为 sgcc 时使用）：握手密钥、服务端公钥、访问令牌与用户信息。
    key_code: String,
    public_key: String,
    access_token: String,
    access_deadline: i64,
    token_expires_at: i64,
    /// 国网自动重登的冷却截止时间（秒）：重登失败后到点前不再尝试登录，
    /// 避免把国网每日登录次数上限（RK001）用完。
    relogin_after: i64,
    user_info: String,
    cust_number: String,
    account_no: String,
    area_code: String,
    ele_cust_id: String,
    address: String,
    user_name: String,
    metering_point_id: String,
    balance: Option<f64>,
    arrears: Option<f64>,
    daily: Vec<DailyRow>,
    bills: Vec<BillRow>,
    updated_at: Option<i64>,
    last_error: Option<String>,
}

impl Default for GridAccount {
    fn default() -> Self {
        Self {
            id: String::new(),
            provider: "csg".into(),
            phone: String::new(),
            token: String::new(),
            key_code: String::new(),
            public_key: String::new(),
            access_token: String::new(),
            access_deadline: 0,
            token_expires_at: 0,
            relogin_after: 0,
            user_info: String::new(),
            cust_number: String::new(),
            account_no: String::new(),
            area_code: String::new(),
            ele_cust_id: String::new(),
            address: String::new(),
            user_name: String::new(),
            metering_point_id: String::new(),
            balance: None,
            arrears: None,
            daily: Vec::new(),
            bills: Vec::new(),
            updated_at: None,
            last_error: None,
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct DailyRow {
    date: String,
    kwh: f64,
    temperature: Option<f64>,
}
impl Default for DailyRow {
    fn default() -> Self {
        Self { date: String::new(), kwh: 0.0, temperature: None }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct BillRow {
    month: String,
    amount: Option<f64>,
    kwh: Option<f64>,
}
impl Default for BillRow {
    fn default() -> Self {
        Self { month: String::new(), amount: None, kwh: None }
    }
}

/// 国网登录密码用系统凭据库（Windows 凭据管理器 / macOS 钥匙串 / Linux Secret Service）加密保存，
/// 登录态失效时读回来静默重登。keyring 不可用时保存/读取都静默降级，不影响登录本身。
fn sgcc_password_entry(account: &str) -> std::result::Result<keyring::Entry, keyring::Error> {
    keyring::Entry::new("io.mijiadesktop.client.sgcc.v1", account)
}

fn save_sgcc_password(account: &str, password: &str) {
    if let Ok(entry) = sgcc_password_entry(account) {
        let _ = entry.set_password(password);
    }
}

fn load_sgcc_password(account: &str) -> Option<String> {
    let entry = sgcc_password_entry(account).ok()?;
    match entry.get_password() {
        Ok(password) => Some(password),
        Err(_) => None,
    }
}

fn delete_sgcc_password(account: &str) {
    if let Ok(entry) = sgcc_password_entry(account) {
        let _ = entry.delete_credential();
    }
}

fn store_path() -> Result<PathBuf> {
    Ok(PathBuf::from(
        crate::platform_paths::local_data_dir()
            .ok_or_else(|| storage("无法取得本机数据目录"))?,
    )
    .join("io.mijiadesktop.client")
    .join("utility.json"))
}

fn load_store() -> UtilityStore {
    let Ok(path) = store_path() else { return UtilityStore::default() };
    let Ok(bytes) = std::fs::read(&path) else { return UtilityStore::default() };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_store(store: &UtilityStore) -> Result<()> {
    let path = store_path()?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(storage)?;
    }
    let bytes = serde_json::to_vec_pretty(store).map_err(storage)?;
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, &bytes).map_err(storage)?;
    std::fs::rename(&temporary, &path).map_err(storage)?;
    Ok(())
}

/// 手机号脱敏后才发给界面：中间四位打码。
fn mask_phone(phone: &str) -> String {
    let chars: Vec<char> = phone.chars().collect();
    if chars.len() < 7 {
        return "***".into();
    }
    format!(
        "{}****{}",
        chars[..3].iter().collect::<String>(),
        chars[chars.len() - 4..].iter().collect::<String>()
    )
}

fn now_secs() -> i64 {
    chrono::Utc::now().timestamp()
}

fn view_account(account: &GridAccount) -> Value {
    json!({
        "id": account.id,
        "provider": account.provider,
        "phone": mask_phone(&account.phone),
        "accountNo": account.account_no,
        "address": account.address,
        "userName": account.user_name,
        "balance": account.balance,
        "arrears": account.arrears,
        "updatedAt": account.updated_at,
        "lastError": account.last_error,
        "daily": account.daily.iter().map(|row| json!({
            "date": row.date, "kwh": row.kwh, "temperature": row.temperature,
        })).collect::<Vec<_>>(),
        "bills": account.bills.iter().map(|row| json!({
            "month": row.month, "amount": row.amount, "kwh": row.kwh,
        })).collect::<Vec<_>>(),
    })
}

fn store_view(store: &UtilityStore) -> Value {
    json!({
        "accounts": store.accounts.iter().map(view_account).collect::<Vec<_>>(),
    })
}

// ---------- 加解密 ----------

/// 登录参数：紧凑 JSON 的 UTF-8 字节按 16 字节零填充 → AES-128-CBC → Base64。
fn encrypt_params(json_text: &str) -> Result<String> {
    let plain = json_text.as_bytes();
    let pad = 16 - plain.len() % 16;
    let mut padded = Vec::with_capacity(plain.len() + pad);
    padded.extend_from_slice(plain);
    padded.resize(plain.len() + pad, 0);
    let mut buffer = padded.clone();
    let encrypted = Aes128CbcEnc::new(CSG_PARAM_KEY.into(), CSG_PARAM_IV.into())
        .encrypt_padded_mut::<NoPadding>(&mut buffer, padded.len())
        .map_err(|_| schema("电网参数加密失败"))?;
    Ok(B64.encode(encrypted))
}

/// 新版接口响应里的 `data` 是 Base64 的 AES-CBC 密文，解出来去掉尾部零填充。
fn decrypt_params(base64_text: &str) -> Result<String> {
    let raw = B64.decode(base64_text.trim()).map_err(|_| schema("电网返回数据不是合法 Base64"))?;
    if raw.is_empty() || raw.len() % 16 != 0 {
        return Err(schema("电网返回数据长度异常"));
    }
    let mut buffer = raw.clone();
    let decrypted = Aes128CbcDec::new(CSG_PARAM_KEY.into(), CSG_PARAM_IV.into())
        .decrypt_padded_mut::<NoPadding>(&mut buffer)
        .map_err(|_| schema("电网返回数据解密失败"))?;
    let text = String::from_utf8_lossy(decrypted)
        .trim_end_matches('\0')
        .to_string();
    Ok(text)
}

// ---------- JSON 取值 ----------

fn field<'a>(value: &'a Value, names: &[&str]) -> Option<&'a Value> {
    let object = value.as_object()?;
    for name in names {
        if let Some(found) = object.get(*name) {
            return Some(found);
        }
    }
    // 个别接口大小写不稳定：做一次不区分大小写的兜底。
    for name in names {
        for (key, found) in object {
            if key.eq_ignore_ascii_case(name) {
                return Some(found);
            }
        }
    }
    None
}

fn text_of(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.trim().to_string(),
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::Bool(flag)) => flag.to_string(),
        _ => String::new(),
    }
}

fn text(value: &Value, names: &[&str]) -> String {
    text_of(field(value, names))
}

fn number_of(value: Option<&Value>) -> Option<f64> {
    match value? {
        Value::Number(number) => number.as_f64(),
        Value::String(raw) => raw
            .trim()
            .trim_start_matches('¥')
            .trim_start_matches('￥')
            .trim_end_matches('元')
            .replace(',', "")
            .parse::<f64>()
            .ok(),
        _ => None,
    }
}

fn number(value: &Value, names: &[&str]) -> Option<f64> {
    number_of(field(value, names))
}

/// 日期字段：常见 "yyyy-MM-dd" / "yyyyMMdd" / "yyyy/M/d" / 带时间，或 Unix 秒 / 毫秒。
fn parse_date(value: Option<&Value>) -> Option<NaiveDate> {
    let value = value?;
    if let Some(unix) = value.as_i64() {
        let millis = if unix > 1_000_000_000_000 {
            unix
        } else if unix > 100_000_000 {
            unix * 1000
        } else {
            return None;
        };
        return chrono::DateTime::from_timestamp_millis(millis).map(|at| at.with_timezone(&Local).date_naive());
    }
    let raw = value.as_str()?.trim();
    if raw.is_empty() {
        return None;
    }
    let head: String = raw
        .split(|c: char| c == ' ' || c == 'T')
        .next()
        .unwrap_or(raw)
        .replace('/', "-")
        .replace('.', "-");
    for format in ["%Y-%m-%d", "%Y%m%d", "%Y-%m-%d%H:%M:%S"] {
        if let Ok(date) = NaiveDate::parse_from_str(&head, format) {
            return Some(date);
        }
    }
    if let Ok(date) = NaiveDate::parse_from_str(&head.replace('-', ""), "%Y%m%d") {
        return Some(date);
    }
    None
}

/// 账单期间统一成 yyyy-MM：接口可能是 202611、2026-11、2026/11。
fn normalize_period(raw: &str) -> String {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() < 6 {
        return raw.trim().to_string();
    }
    format!("{}-{}", &digits[..4], &digits[4..6])
}

fn first_row(value: &Value) -> Option<&Value> {
    match value {
        Value::Array(items) => items.first(),
        Value::Object(_) => Some(value),
        _ => None,
    }
}

fn rows_from(data: &Value) -> Vec<Value> {
    if let Some(array) = data.as_array() {
        return array.clone();
    }
    if let Some(list) = data.get("list").and_then(Value::as_array) {
        return list.clone();
    }
    Vec::new()
}

// ---------- 南网在线客户端 ----------

fn csg_client() -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent(CSG_USER_AGENT)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| transient("无法创建网络连接"))
}

fn csg_ensure_success(root: &Value) -> Result<()> {
    let sta = text(root, &["sta"]);
    if sta == "00" {
        return Ok(());
    }
    let message = text(root, &["message"]);
    let detail = if message.is_empty() { format!("南网接口返回错误（sta={sta}）：未知错误") } else { message };
    if sta == "04" {
        return Err(auth(if detail.contains("未知错误") { "南网登录态已失效，请重新登录".into() } else { detail }));
    }
    if sta == "0500" {
        return Err(auth(CSG_NO_BINDS_MESSAGE));
    }
    Err(schema(detail))
}

fn unwrap_crypto_data(mut root: Value) -> Value {
    let Some(cipher) = root.get("data").and_then(Value::as_str).map(str::to_string) else {
        return root;
    };
    if cipher.trim().is_empty() {
        return root;
    }
    let Ok(plain) = decrypt_params(&cipher) else { return root };
    let Ok(parsed) = serde_json::from_str::<Value>(&plain) else { return root };
    if let Some(object) = root.as_object_mut() {
        object.insert("data".into(), parsed);
    }
    root
}

async fn csg_post(
    client: &reqwest::Client,
    path: &str,
    body: Value,
    token: Option<&str>,
    cust_number: Option<&str>,
    need_crypto: bool,
) -> Result<(Value, reqwest::header::HeaderMap)> {
    let payload = if need_crypto {
        let raw = serde_json::to_string(&body).map_err(|_| schema("电网请求序列化失败"))?;
        json!({ "param": encrypt_params(&raw)? })
    } else {
        body
    };
    let mut request = client
        .post(format!("{CSG_BASE}{path}"))
        .header("Accept", "application/json, text/plain, */*")
        .header("Accept-Language", "zh-CN,cn;q=0.9")
        .header("Origin", "file://")
        .header("Content-Type", "application/json")
        .body(serde_json::to_vec(&payload).map_err(|_| schema("电网请求序列化失败"))?);
    if let Some(token) = token.filter(|value| !value.is_empty()) {
        request = request.header("x-auth-token", token);
    }
    if let Some(cust) = cust_number.filter(|value| !value.is_empty()) {
        request = request.header("custNumber", cust);
    }
    if need_crypto {
        request = request.header("need-crypto", "true");
    }
    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            transient("南网接口请求超时，请检查网络后重试")
        } else {
            transient("南网接口网络请求失败，请检查网络后重试")
        }
    })?;
    let status = response.status().as_u16();
    let headers = response.headers().clone();
    if status == 401 || status == 403 {
        return Err(auth(format!("南网登录态已失效（HTTP {status}）")));
    }
    if status == 429 || status >= 500 {
        return Err(transient(format!("南网接口暂时不可用（HTTP {status}）")));
    }
    if !(200..300).contains(&status) {
        return Err(schema(format!("南网接口返回异常（HTTP {status}）")));
    }
    let raw = response.text().await.map_err(|_| transient("读取南网响应失败"))?;
    let start = raw.find('{');
    let end = raw.rfind('}');
    let Some((start, end)) = start.zip(end).filter(|(start, end)| end > start) else {
        return Err(schema("南网接口返回的不是有效 JSON"));
    };
    let mut root: Value = serde_json::from_str(&raw[start..=end])
        .map_err(|_| schema("南网接口返回的 JSON 解析失败"))?;
    if need_crypto {
        root = unwrap_crypto_data(root);
    }
    Ok((root, headers))
}

async fn csg_call(
    client: &reqwest::Client,
    path: &str,
    body: Value,
    token: Option<&str>,
    cust_number: Option<&str>,
    need_crypto: bool,
) -> Result<Value> {
    let (root, _) = csg_post(client, path, body, token, cust_number, need_crypto).await?;
    csg_ensure_success(&root)?;
    Ok(root.get("data").cloned().unwrap_or(Value::Null))
}

struct CsgBinding {
    account_no: String,
    area_code: String,
    ele_cust_id: String,
    address: String,
    user_name: String,
}

async fn csg_send_code(client: &reqwest::Client, phone: &str) -> Result<()> {
    let phone = phone.trim();
    if phone.len() < 6 || !phone.chars().all(|c| c.is_ascii_digit()) {
        return Err(invalid("请填写正确的手机号"));
    }
    let (root, _) = csg_post(
        client,
        "center/sendMsg",
        json!({
            "areaCode": CSG_AREA_FALLBACK,
            "phoneNumber": phone,
            "vcType": "1",
            "msgType": "1",
        }),
        None,
        None,
        false,
    )
    .await?;
    csg_ensure_success(&root)
}

async fn csg_login(client: &reqwest::Client, phone: &str, code: &str) -> Result<(String, String, Vec<CsgBinding>)> {
    let phone = phone.trim();
    let code = code.trim();
    if phone.is_empty() {
        return Err(invalid("请先填写手机号"));
    }
    if code.is_empty() {
        return Err(invalid("请先获取并填写短信验证码"));
    }
    let (root, headers) = csg_post(
        client,
        "center/login",
        json!({
            "areaCode": CSG_AREA_FALLBACK,
            "acctId": phone,
            "logonChan": "4",
            "credType": "11",
            "code": code,
        }),
        None,
        None,
        true,
    )
    .await?;
    let token = headers
        .get("x-auth-token")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    if token.is_none() {
        let message = text(&root, &["message"]);
        return Err(auth(if message.is_empty() { "南网登录未返回令牌，请检查验证码".into() } else { message }));
    }
    csg_ensure_success(&root)?;
    let token = token.unwrap_or_default();

    let user_info = csg_call(client, "user/getUserInfo", json!({}), Some(&token), None, false).await?;
    let cust_number = text(&user_info, &["custNumber"]);
    if cust_number.is_empty() {
        return Err(auth("南网登录态无效：拿不到客户编号，请重新登录"));
    }

    let bound = csg_call(
        client,
        "eleCustNumber/queryBindEleUsers",
        json!({}),
        Some(&token),
        Some(&cust_number),
        false,
    )
    .await?;
    let mut bindings = Vec::new();
    for row in rows_from(&bound) {
        let mut account_no = text(&row, &["eleCustNumber", "eleCustNo", "accountNumber"]);
        let mut ele_cust_id = text(&row, &["bindingId", "eleCustId", "customerId"]);
        if account_no.is_empty() && ele_cust_id.is_empty() {
            continue;
        }
        if account_no.is_empty() {
            account_no = ele_cust_id.clone();
        }
        if ele_cust_id.is_empty() {
            ele_cust_id = account_no.clone();
        }
        bindings.push(CsgBinding {
            account_no,
            area_code: text(&row, &["areaCode"]),
            ele_cust_id,
            address: text(&row, &["eleAddress", "address"]),
            user_name: text(&row, &["userName", "consName"]),
        });
    }
    Ok((token, cust_number, bindings))
}

struct Snapshot {
    balance: Option<f64>,
    arrears: Option<f64>,
    metering_point_id: String,
    daily: Vec<DailyRow>,
    bills: Vec<BillRow>,
}

async fn csg_fetch_month_daily(
    client: &reqwest::Client,
    token: &str,
    cust: &str,
    area_code: &str,
    ele_cust_id: &str,
    metering_point_id: &str,
    year_month: &str,
) -> Result<Vec<DailyRow>> {
    let data = csg_call(
        client,
        "charge/queryDayElectricByMPoint",
        json!({
            "areaCode": area_code,
            "eleCustId": ele_cust_id,
            "yearMonth": year_month,
            "meteringPointId": metering_point_id,
        }),
        Some(token),
        Some(cust),
        true,
    )
    .await?;
    let mut rows = Vec::new();
    let mut seen = std::collections::BTreeSet::new();
    let list = data
        .get("result")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for row in list {
        let Some(date) = parse_date(row.get("date")) else { continue };
        let Some(kwh) = number(&row, &["power"]) else { continue };
        let key = date.format("%Y-%m-%d").to_string();
        if !seen.insert(key.clone()) {
            continue;
        }
        rows.push(DailyRow {
            date: key,
            kwh: (kwh * 100.0).round() / 100.0,
            temperature: number(&row, &["averageTemperature"]).map(|value| (value * 10.0).round() / 10.0),
        });
    }
    rows.sort_by(|first, second| first.date.cmp(&second.date));
    Ok(rows)
}

/// 拉一次某个户号的快照。单个字段失败不拖累其他字段；登录态失效直接返回 Err(auth)。
async fn csg_fetch_snapshot(client: &reqwest::Client, account: &GridAccount) -> Result<Snapshot> {
    let token = account.token.as_str();
    let cust = account.cust_number.as_str();
    let area_code = if account.area_code.is_empty() { CSG_AREA_FALLBACK } else { account.area_code.as_str() };
    let ele_cust_id = if account.ele_cust_id.is_empty() { account.account_no.as_str() } else { account.ele_cust_id.as_str() };

    // 余额 / 欠费
    let mut balance = None;
    let mut arrears = None;
    let surplus = csg_call(
        client,
        "charge/queryUserAccountNumberSurplus",
        json!({ "areaCode": area_code, "eleCustId": ele_cust_id }),
        Some(token),
        Some(cust),
        false,
    )
    .await;
    match surplus {
        Ok(data) => {
            if let Some(row) = first_row(&data) {
                balance = number(row, &["balance"]);
                arrears = number(row, &["arrears"]);
            }
        }
        Err(error) if error.kind == "utilityAuth" => return Err(error),
        Err(_) => {}
    }

    // 表计编号：逐日用电要用
    let mut metering_point_id = account.metering_point_id.clone();
    if metering_point_id.is_empty() {
        let metering = csg_call(
            client,
            "charge/queryMeteringPoint",
            json!({
                "areaCode": area_code,
                "eleCustNumberList": [{ "eleCustId": ele_cust_id, "areaCode": area_code }],
            }),
            Some(token),
            Some(cust),
            false,
        )
        .await;
        match metering {
            Ok(data) => {
                if let Some(row) = first_row(&data) {
                    metering_point_id = text(row, &["meteringPointId"]);
                }
            }
            Err(error) if error.kind == "utilityAuth" => return Err(error),
            Err(_) => {}
        }
    }

    // 逐日用电：拉上月 + 本月，界面可翻看上一月；更早的月份已经在本地缓存里。
    let mut daily = Vec::new();
    if !metering_point_id.is_empty() {
        let now = Local::now();
        let current = format!("{:04}{:02}", now.year(), now.month());
        let (previous_year, previous_month) = if now.month() == 1 {
            (now.year() - 1, 12)
        } else {
            (now.year(), now.month() - 1)
        };
        let previous = format!("{previous_year:04}{previous_month:02}");
        for year_month in [previous.as_str(), current.as_str()] {
            match csg_fetch_month_daily(client, token, cust, area_code, ele_cust_id, &metering_point_id, year_month).await {
                Ok(rows) => daily.extend(rows),
                Err(error) if error.kind == "utilityAuth" => return Err(error),
                Err(_) => {}
            }
        }
    }

    // 年度逐月账单
    let mut bills = Vec::new();
    let year = Local::now().year();
    match csg_call(
        client,
        "charge/getAnalyzeFeeDetails",
        json!({
            "areaCode": area_code,
            "electricityBillYear": year,
            "eleCustId": ele_cust_id,
            "meteringPointId": Value::Null,
        }),
        Some(token),
        Some(cust),
        false,
    )
    .await
    {
        Ok(data) => {
            let list = data
                .get("electricAndChargeList")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            for row in list {
                let month = normalize_period(&text(&row, &["yearMonth"]));
                let amount = number(&row, &["actualTotalAmount"]);
                if month.is_empty() || amount.is_none() {
                    continue;
                }
                bills.push(BillRow {
                    month,
                    amount: Some((amount.unwrap_or(0.0) * 100.0).round() / 100.0),
                    kwh: number(&row, &["billingElectricity"]).map(|value| (value * 100.0).round() / 100.0),
                });
            }
            bills.sort_by(|first, second| first.month.cmp(&second.month));
        }
        Err(error) if error.kind == "utilityAuth" => return Err(error),
        Err(_) => {}
    }

    Ok(Snapshot { balance, arrears, metering_point_id, daily, bills })
}

/// 把新拉到的逐日/账单并进本地缓存：同一天以最新为准，保留最近 400 天。
fn merge_daily(existing: &[DailyRow], incoming: &[DailyRow]) -> Vec<DailyRow> {
    let mut by_date: std::collections::BTreeMap<String, DailyRow> = std::collections::BTreeMap::new();
    for row in existing.iter().chain(incoming.iter()) {
        by_date.insert(row.date.clone(), row.clone());
    }
    let mut merged: Vec<DailyRow> = by_date.into_values().collect();
    if merged.len() > DAILY_RETENTION_DAYS {
        merged = merged.split_off(merged.len() - DAILY_RETENTION_DAYS);
    }
    merged
}

fn merge_bills(existing: &[BillRow], incoming: &[BillRow]) -> Vec<BillRow> {
    let mut by_month: std::collections::BTreeMap<String, BillRow> = std::collections::BTreeMap::new();
    for row in existing.iter().chain(incoming.iter()) {
        by_month.insert(row.month.clone(), row.clone());
    }
    by_month.into_values().collect()
}

async fn refresh_csg_account(client: &reqwest::Client, account: &mut GridAccount) {
    match csg_fetch_snapshot(client, account).await {
        Ok(snapshot) => {
            if snapshot.balance.is_some() {
                account.balance = snapshot.balance;
            }
            if snapshot.arrears.is_some() {
                account.arrears = snapshot.arrears;
            }
            if !snapshot.metering_point_id.is_empty() {
                account.metering_point_id = snapshot.metering_point_id;
            }
            if !snapshot.daily.is_empty() {
                account.daily = merge_daily(&account.daily, &snapshot.daily);
            }
            if !snapshot.bills.is_empty() {
                account.bills = merge_bills(&account.bills, &snapshot.bills);
            }
            account.updated_at = Some(now_secs());
            account.last_error = None;
        }
        Err(error) => {
            account.last_error = Some(error.message);
        }
    }
}

/// 用系统凭据库里加密保存的密码重新登录国网，换一个全新会话。
async fn relogin_sgcc(client: &reqwest::Client, account: &GridAccount, password: &str) -> Result<sgcc::Session> {
    sgcc::login(client, &account.phone, password).await
}

/// 国网自动重登失败后的冷却截止时间（秒）。国网登录接口有每日次数上限（RK001），
/// 失败后不能每次刷新都重试，否则会把当天的额度耗光。
fn relogin_cooldown_until(error: &AppError) -> i64 {
    let now = now_secs();
    if error.message.contains("RK001") || error.message.contains("今日尝试次数已达上限") {
        // 每日上限按自然日重置：到次日 00:05（本地时间）再允许自动重登。
        let tomorrow = Local::now().date_naive() + chrono::Days::new(1);
        return tomorrow
            .and_hms_opt(0, 5, 0)
            .and_then(|at| at.and_local_timezone(Local).single())
            .map(|at| at.timestamp())
            .unwrap_or(now + 3600);
    }
    now + 3600
}

/// 刷新一个国网户号：令牌与访问令牌写回账号，余额/逐日/账单并入本地缓存。
async fn refresh_sgcc_account(client: &reqwest::Client, account: &mut GridAccount) {
    let mut session = sgcc::Session::from_account(account);
    let mut outcome = sgcc::fetch_snapshot(client, &mut session, &account.account_no).await;
    // 登录态失效（换取授权码/访问令牌失败、-200/-201 等）时，用加密保存的密码静默重登一次，
    // 成功后继续拉数据、不再提示；重登也失败时才把真实原因留给用户。
    // 重登失败后进入冷却（RK001 到次日，其余 1 小时），冷却期内不再打登录接口，
    // 避免把国网每日登录次数额度耗光。
    if matches!(&outcome, Err(error) if error.kind == "utilityAuth") {
        if now_secs() < account.relogin_after && account.last_error.is_some() {
            outcome = Err(transient(account.last_error.clone().unwrap_or_default()));
        } else if let Some(password) = load_sgcc_password(&account.phone) {
            match relogin_sgcc(client, account, &password).await {
                Ok(fresh) => {
                    session = fresh;
                    account.relogin_after = 0;
                    outcome = sgcc::fetch_snapshot(client, &mut session, &account.account_no).await;
                }
                Err(error) => {
                    account.relogin_after = relogin_cooldown_until(&error);
                    outcome = Err(error);
                }
            }
        }
    }
    session.write_to(account);
    match outcome {
        Ok(snapshot) => {
            if snapshot.balance.is_some() {
                account.balance = snapshot.balance;
            }
            if snapshot.arrears.is_some() {
                account.arrears = snapshot.arrears;
            }
            if !snapshot.daily.is_empty() {
                account.daily = merge_daily(&account.daily, &snapshot.daily);
            }
            if !snapshot.bills.is_empty() {
                account.bills = merge_bills(&account.bills, &snapshot.bills);
            }
            account.updated_at = Some(now_secs());
            account.last_error = None;
        }
        Err(error) => {
            if error.kind == "utilityAuth" {
                // 登录态失效时清掉访问令牌，下次刷新会重新尝试用登录令牌换 bearer。
                account.access_token.clear();
                account.access_deadline = 0;
            }
            account.last_error = Some(error.message);
        }
    }
}

// ---------- Tauri 命令 ----------

/// 只回显本地保存的账号与缓存数据，不触发网络请求。
#[tauri::command]
pub async fn utility_state() -> Result<Value> {
    let _guard = STORE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    Ok(store_view(&load_store()))
}

/// 给南网账号绑定的手机号发登录验证码。
#[tauri::command]
pub async fn utility_csg_send_code(phone: String) -> Result<Value> {
    let client = csg_client()?;
    csg_send_code(&client, &phone).await?;
    Ok(json!({ "ok": true }))
}

/// 短信验证码登录南网，自动保存该手机号下绑定的全部缴费户号并拉一次数据。
#[tauri::command]
pub async fn utility_csg_login(phone: String, code: String) -> Result<Value> {
    let client = csg_client()?;
    let phone = phone.trim().to_string();
    let (token, cust_number, bindings) = csg_login(&client, &phone, &code).await?;
    if bindings.is_empty() {
        return Err(auth(CSG_NO_BINDS_MESSAGE));
    }
    let mut store = {
        let _guard = STORE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        load_store()
    };
    let previous: Vec<GridAccount> = store.accounts.iter().filter(|account| account.phone == phone).cloned().collect();
    store.accounts.retain(|account| account.phone != phone);
    let mut added = Vec::new();
    for binding in bindings {
        let id = format!("csg:{}", binding.account_no);
        let cached = previous.iter().find(|account| account.account_no == binding.account_no);
        let account = GridAccount {
            id,
            provider: "csg".into(),
            phone: phone.clone(),
            token: token.clone(),
            cust_number: cust_number.clone(),
            account_no: binding.account_no,
            area_code: binding.area_code,
            ele_cust_id: binding.ele_cust_id,
            address: binding.address,
            user_name: binding.user_name,
            metering_point_id: cached.map(|value| value.metering_point_id.clone()).unwrap_or_default(),
            balance: cached.and_then(|value| value.balance),
            arrears: cached.and_then(|value| value.arrears),
            daily: cached.map(|value| value.daily.clone()).unwrap_or_default(),
            bills: cached.map(|value| value.bills.clone()).unwrap_or_default(),
            updated_at: cached.and_then(|value| value.updated_at),
            last_error: None,
            ..GridAccount::default()
        };
        added.push(account);
    }
    for account in added.iter_mut() {
        refresh_csg_account(&client, account).await;
        if account.updated_at.is_none() && account.last_error.is_none() {
            account.last_error = Some("登录成功，但这次没读到用电数据，稍后点刷新重试".into());
        }
    }
    store.accounts.extend(added);
    {
        let _guard = STORE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        save_store(&store)?;
    }
    Ok(store_view(&store))
}

/// 国网账号密码登录：自动保存该账号下绑定的全部户号并各拉一次数据。密码会用系统凭据库加密保存，用于登录态失效后自动重登。
#[tauri::command]
pub async fn utility_sgcc_login(account: String, password: String) -> Result<Value> {
    let account = account.trim().to_string();
    // 国网登录接口有每日次数上限（RK001）：当天额度用尽进入冷却后，手动再点登录也不再打接口，
    // 直接复用上次的限流提示，避免反复尝试把额度进一步耗光，也让用户知道要等到次日额度重置。
    // 仅拦截 RK001 这类「当日额度耗尽」的冷却；密码错误等其它冷却仍放行，让用户能立即重试。
    {
        let _guard = STORE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let store = load_store();
        if let Some(existing) = store
            .accounts
            .iter()
            .find(|item| item.provider == "sgcc" && item.phone == account)
        {
            if now_secs() < existing.relogin_after {
                if let Some(last) = &existing.last_error {
                    if last.contains("RK001") || last.contains("今日登录尝试次数已达上限") {
                        return Err(transient(last.clone()));
                    }
                }
            }
        }
    }
    let client = sgcc::client()?;
    let mut session = sgcc::login(&client, &account, &password).await?;
    let users = sgcc::discover_accounts(&client, &mut session).await?;
    if users.is_empty() {
        return Err(auth(
            "该国家电网账号下没有查到绑定的用电户号，请先在官方网上国网 App 确认已绑定户号后再试",
        ));
    }
    let mut store = {
        let _guard = STORE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        load_store()
    };
    let previous: Vec<GridAccount> = store
        .accounts
        .iter()
        .filter(|item| item.provider == "sgcc" && item.phone == account)
        .cloned()
        .collect();
    store.accounts.retain(|item| !(item.provider == "sgcc" && item.phone == account));
    let mut added = Vec::new();
    for user in users {
        let id = format!("sgcc:{}", user.cons_no_dst);
        let cached = previous.iter().find(|item| item.account_no == user.cons_no_dst);
        let mut item = GridAccount {
            id,
            provider: "sgcc".into(),
            phone: account.clone(),
            account_no: user.cons_no_dst.clone(),
            user_name: user.name.clone(),
            balance: cached.and_then(|value| value.balance),
            arrears: cached.and_then(|value| value.arrears),
            daily: cached.map(|value| value.daily.clone()).unwrap_or_default(),
            bills: cached.map(|value| value.bills.clone()).unwrap_or_default(),
            updated_at: cached.and_then(|value| value.updated_at),
            last_error: None,
            ..GridAccount::default()
        };
        session.write_to(&mut item);
        item.phone = account.clone();
        added.push(item);
    }
    for item in added.iter_mut() {
        refresh_sgcc_account(&client, item).await;
        if item.updated_at.is_none() && item.last_error.is_none() {
            item.last_error = Some("登录成功，但这次没读到用电数据，稍后点刷新重试".into());
        }
    }
    store.accounts.extend(added);
    // 登录成功后把密码加密存进系统凭据库，登录态失效时用于静默自动重登。
    save_sgcc_password(&account, &password);
    {
        let _guard = STORE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        save_store(&store)?;
    }
    Ok(store_view(&store))
}

/// 刷新全部已保存账号的余额与逐日用电（应用启动、看板定时刷新与「立即刷新」都会调）。
#[tauri::command]
pub async fn utility_refresh() -> Result<Value> {
    let client = csg_client()?;
    let mut store = {
        let _guard = STORE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        load_store()
    };
    if store.accounts.is_empty() {
        return Ok(store_view(&store));
    }
    for account in store.accounts.iter_mut() {
        match account.provider.as_str() {
            "csg" => refresh_csg_account(&client, account).await,
            "sgcc" => refresh_sgcc_account(&client, account).await,
            _ => {}
        }
    }
    {
        let _guard = STORE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        save_store(&store)?;
    }
    Ok(store_view(&store))
}

/// 移除一个缴费户号的本地记录（只删本地，不会动电网账号本身）。
#[tauri::command]
pub async fn utility_remove_account(id: String) -> Result<Value> {
    let mut store = {
        let _guard = STORE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        load_store()
    };
    let removed = store.accounts.iter().find(|account| account.id == id).cloned();
    store.accounts.retain(|account| account.id != id);
    if let Some(removed) = removed {
        // 该账号名下没有其它国网户号时，一并清掉系统凭据库里加密保存的密码。
        let still_bound = store
            .accounts
            .iter()
            .any(|account| account.provider == "sgcc" && account.phone == removed.phone);
        if !still_bound {
            delete_sgcc_password(&removed.phone);
        }
    }
    {
        let _guard = STORE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        save_store(&store)?;
    }
    Ok(store_view(&store))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn param_crypto_round_trips_and_trims_zero_padding() {
        let plain = r#"{"areaCode":"030000","acctId":"13800000000","code":"123456"}"#;
        let cipher = encrypt_params(plain).expect("encrypt");
        assert!(!cipher.is_empty());
        assert_eq!(decrypt_params(&cipher).expect("decrypt"), plain);
    }

    #[test]
    fn mask_phone_hides_middle_digits() {
        assert_eq!(mask_phone("13812345678"), "138****5678");
        assert_eq!(mask_phone("123"), "***");
    }

    #[test]
    fn normalize_period_accepts_compact_and_dashed() {
        assert_eq!(normalize_period("202611"), "2026-11");
        assert_eq!(normalize_period("2026-11"), "2026-11");
        assert_eq!(normalize_period("2026/1"), "2026/1");
    }

    #[test]
    fn parse_date_handles_common_shapes() {
        assert_eq!(parse_date(Some(&json!("2026-12-21"))).unwrap().to_string(), "2026-12-21");
        assert_eq!(parse_date(Some(&json!("20261221"))).unwrap().to_string(), "2026-12-21");
        assert_eq!(parse_date(Some(&json!("2026/12/21"))).unwrap().to_string(), "2026-12-21");
        assert!(parse_date(Some(&json!(""))).is_none());
    }

    #[test]
    fn merge_daily_keeps_latest_value_for_same_day() {
        let existing = vec![DailyRow { date: "2026-12-20".into(), kwh: 1.0, temperature: None }, DailyRow { date: "2026-12-21".into(), kwh: 2.0, temperature: None }];
        let incoming = vec![DailyRow { date: "2026-12-21".into(), kwh: 2.5, temperature: Some(18.0) }, DailyRow { date: "2026-12-22".into(), kwh: 3.0, temperature: None }];
        let merged = merge_daily(&existing, &incoming);
        assert_eq!(merged.len(), 3);
        assert_eq!(merged[1].kwh, 2.5);
        assert_eq!(merged[2].date, "2026-12-22");
    }

    #[test]
    fn number_and_text_tolerate_strings_with_currency() {
        let row = json!({"balance": "¥1,234.50元", "eleCustNumber": " 0001234567 ", "power": "2.34"});
        assert_eq!(number(&row, &["balance"]), Some(1234.5));
        assert_eq!(number(&row, &["power"]), Some(2.34));
        assert_eq!(text(&row, &["eleCustNumber"]), "0001234567");
    }
}