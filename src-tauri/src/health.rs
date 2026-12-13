//! Read-only body measurements for the signed-in account.
//!
//! Bluetooth scales never publish a measurement as an MIoT property: the phone
//! app uploads each weighing to the account's health records, so that service is
//! the only place a desktop client can read the numbers the phone already shows.
use crate::{
    auth::HealthCredentials,
    crypto,
    error::{AppError, Result},
};
use reqwest::Client;
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

const USER_AGENT: &str =
    "Android-7.1.1-1.0.0-ONEPLUS A3010-136-22a7a2 APP/xiaomi.smarthome APPV/11.9.623";
const HOST: &str = "hlth.io.mi.com";
const WINDOW: &str = "/app/v1/data/get_fitness_data_by_time";
const PAGE_LIMIT: usize = 4;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BodyRecord {
    /// Measurement time in seconds since the epoch.
    pub time: u64,
    pub weight: f64,
    pub bmi: Option<f64>,
    pub body_fat: Option<f64>,
    pub muscle: Option<f64>,
    pub water: Option<f64>,
    pub score: Option<i64>,
    pub visceral_fat: Option<f64>,
}

fn positive(value: &Value, key: &str) -> Option<f64> {
    value[key].as_f64().filter(|v| v.is_finite() && *v > 0.0)
}

fn record(item: &Value) -> Option<BodyRecord> {
    let value: Value = match item["value"].as_str() {
        Some(text) => serde_json::from_str(text).ok()?,
        None => item["value"].clone(),
    };
    let weight = positive(&value, "weight")?;
    Some(BodyRecord {
        time: item["time"].as_u64().unwrap_or_default(),
        weight,
        bmi: positive(&value, "bmi"),
        body_fat: positive(&value, "body_fat_rate"),
        muscle: positive(&value, "muscle_mass"),
        water: positive(&value, "moisture_rate"),
        score: value["body_score"].as_i64().filter(|v| *v > 0),
        visceral_fat: positive(&value, "visceral_fat"),
    })
}

fn parse(body: &Value) -> Result<Vec<BodyRecord>> {
    if body["code"].as_i64().unwrap_or(0) != 0 {
        return Err(AppError::new(
            "healthUnavailable",
            "暂时无法读取体脂秤记录，请稍后重试。",
            true,
        ));
    }
    let mut records: Vec<BodyRecord> = body["result"]["data_list"]
        .as_array()
        .map(|items| items.iter().filter_map(record).collect())
        .unwrap_or_default();
    records.sort_by(|a, b| b.time.cmp(&a.time));
    records.dedup_by(|a, b| a.time == b.time);
    records.truncate(60);
    Ok(records)
}

async fn window(
    client: &Client,
    session: &HealthCredentials,
    key: &str,
    start: u64,
    end: u64,
    next: Option<&str>,
) -> Result<(Value, Option<String>)> {
    if !session.valid() {
        return Err(AppError::auth());
    }
    let mut payload = serde_json::json!({
        "startTime": start,
        "endTime": end,
        "key": key,
        "reverse": true,
    });
    if let Some(next) = next {
        payload["next_key"] = Value::String(next.to_owned());
    }
    let data = payload.to_string();
    let nonce = crypto::random_nonce();
    let (fields, key) = crypto::health_query(WINDOW, &data, &session.security, &nonce)?;
    let cookie = format!(
        "serviceToken={}; cUserId={}; userId={}; locale=zh_CN",
        session.service_token, session.c_user_id, session.user_id
    );
    let response = client
        .get(format!("https://{HOST}{WINDOW}"))
        .query(&fields)
        .header(reqwest::header::COOKIE, cookie)
        .header("region_tag", "cn")
        .header(reqwest::header::ACCEPT, "application/json, text/plain, */*")
        .send()
        .await
        .map_err(AppError::network)?;
    if response.status().as_u16() == 401 {
        return Err(AppError::new(
            "healthAuth",
            "体脂秤记录需要重新验证小米账号。",
            false,
        ));
    }
    if !response.status().is_success() {
        return Err(AppError::new(
            "healthUnavailable",
            "暂时无法读取体脂秤记录，请稍后重试。",
            true,
        ));
    }
    let text = response.text().await.map_err(AppError::network)?;
    let plain = if text.trim_start().starts_with('{') {
        text
    } else {
        String::from_utf8(crypto::decrypt_response(&key, &text)?).map_err(|_| AppError::protocol())?
    };
    let body: Value = serde_json::from_str(&plain).map_err(|_| AppError::protocol())?;
    let next = body["result"]["has_more"]
        .as_bool()
        .unwrap_or(false)
        .then(|| body["result"]["next_key"].as_str().map(str::to_owned))
        .flatten();
    Ok((body, next))
}

/// The newest measurements first. `days` is clamped so a stale setting can
/// never ask the service for an unreasonable window.
pub async fn body_records(session: &HealthCredentials, days: u32) -> Result<Vec<BodyRecord>> {
    let client = Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(AppError::network)?;
    let end = crate::models::epoch_secs();
    let start = end.saturating_sub(u64::from(days.clamp(1, 365)) * 86_400);
    let (mut body, mut next) = window(&client, session, "weight", start, end, None).await?;
    let mut records = parse(&body)?;
    for _ in 1..PAGE_LIMIT {
        let Some(cursor) = next.clone() else { break };
        let (page, more) = window(&client, session, "weight", start, end, Some(&cursor)).await?;
        records.extend(parse(&page)?);
        next = more;
        body = page;
        if records.len() >= 60 || !body["result"]["has_more"].as_bool().unwrap_or(false) {
            break;
        }
    }
    records.sort_by(|a, b| b.time.cmp(&a.time));
    records.dedup_by(|a, b| a.time == b.time);
    records.truncate(60);
    Ok(records)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn body_composition_payload_keeps_the_metrics_the_phone_shows() {
        let body = serde_json::json!({
            "code":0,
            "result":{"data_list":[{
                "time":1795786297,
                "value":"{\"weight\":59.0,\"bmi\":20.2,\"body_fat_rate\":13.6,\"muscle_mass\":48.4,\"moisture_rate\":58.6,\"body_score\":80,\"visceral_fat\":6.0}"
            }]}
        });
        let records = parse(&body).unwrap();
        assert_eq!(records.len(), 1);
        let record = &records[0];
        assert_eq!(record.time, 1_795_786_297);
        assert_eq!(record.weight, 59.0);
        assert_eq!(record.bmi, Some(20.2));
        assert_eq!(record.body_fat, Some(13.6));
        assert_eq!(record.muscle, Some(48.4));
        assert_eq!(record.score, Some(80));
    }

    #[test]
    fn zero_weight_and_duplicate_times_are_dropped() {
        let body = serde_json::json!({
            "result":{"data_list":[
                {"time":2,"value":"{\"weight\":0}"},
                {"time":3,"value":"{\"weight\":61.2}"},
                {"time":3,"value":"{\"weight\":61.2}"},
                {"time":1,"value":"{\"weight\":60.0}"}
            ]}
        });
        let records = parse(&body).unwrap();
        assert_eq!(records.iter().map(|r| r.time).collect::<Vec<_>>(), [3, 1]);
    }
}

// ---------------------------------------------------------------------------
// Wider health overview: sleep, heart rate, steps, blood oxygen and stress.
// All categories come from the same health service and the same signed window
// request as body weight, only the `key` changes. Every value below was read
// from a real account and is parsed defensively: unknown/absent fields are
// simply skipped rather than invented.
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SleepRecord {
    pub time: u64,
    /// Bedtime and wake-up in seconds since epoch.
    pub bedtime: u64,
    pub wake_up_time: u64,
    /// Total sleep in minutes.
    pub duration: u32,
    pub deep_minutes: u32,
    pub light_minutes: u32,
    pub rem_minutes: u32,
    pub awake_minutes: u32,
    pub awake_count: u32,
    pub avg_hr: Option<u32>,
    pub avg_spo2: Option<u32>,
    pub avg_breath: Option<u32>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VitalPoint {
    pub time: u64,
    pub value: f64,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthOverview {
    pub sleep: Vec<SleepRecord>,
    pub heart_rate: Vec<VitalPoint>,
    pub steps: Vec<VitalPoint>,
    pub spo2: Vec<VitalPoint>,
    pub stress: Vec<VitalPoint>,
    /// Day totals derived from the raw step samples, one entry per local day.
    pub step_totals: Vec<VitalPoint>,
}

fn unsigned(value: &Value, key: &str) -> Option<u32> {
    value[key]
        .as_u64()
        .and_then(|v| u32::try_from(v).ok())
        .or_else(|| {
            value[key]
                .as_f64()
                .and_then(|v| (v >= 0.0).then(|| v.round() as u32))
        })
}

fn inner_value(item: &Value) -> Option<Value> {
    match item["value"].as_str() {
        Some(text) => serde_json::from_str(text).ok(),
        None => Some(item["value"].clone()),
    }
}

fn sleep_record(item: &Value) -> Option<SleepRecord> {
    let value = inner_value(item)?;
    let duration = unsigned(&value, "duration")?;
    if duration == 0 {
        return None;
    }
    Some(SleepRecord {
        time: item["time"].as_u64().unwrap_or_default(),
        bedtime: unsigned(&value, "bedtime")? as u64,
        wake_up_time: unsigned(&value, "wake_up_time")? as u64,
        duration,
        deep_minutes: unsigned(&value, "sleep_deep_duration").unwrap_or(0),
        light_minutes: unsigned(&value, "sleep_light_duration").unwrap_or(0),
        rem_minutes: unsigned(&value, "sleep_rem_duration").unwrap_or(0),
        awake_minutes: unsigned(&value, "sleep_awake_duration").unwrap_or(0),
        awake_count: unsigned(&value, "awake_count").unwrap_or(0),
        avg_hr: unsigned(&value, "avg_hr"),
        avg_spo2: unsigned(&value, "avg_spo2"),
        avg_breath: unsigned(&value, "avg_breath"),
    })
}

fn vital_points(items: &[Value], field: &str, max: f64) -> Vec<VitalPoint> {
    items
        .iter()
        .filter_map(|item| {
            let value = inner_value(item)?;
            let time = item["time"].as_u64()?;
            let v = value[field].as_f64()?;
            (v > 0.0 && v <= max).then(|| VitalPoint { time, value: v })
        })
        .collect()
}

/// Read one health category for a window, following pagination up to `pages`.
async fn read_key(
    client: &Client,
    session: &HealthCredentials,
    key: &str,
    start: u64,
    end: u64,
    pages: usize,
) -> Result<Vec<Value>> {
    let mut items = Vec::new();
    let mut next: Option<String> = None;
    for _ in 0..pages.max(1) {
        let (body, more) = window(client, session, key, start, end, next.as_deref()).await?;
        if body["code"].as_i64().unwrap_or(0) != 0 {
            return Err(AppError::new(
                "healthUnavailable",
                "暂时无法读取健康数据，请稍后重试。",
                true,
            ));
        }
        if let Some(rows) = body["result"]["data_list"].as_array() {
            items.extend(rows.iter().cloned());
        }
        next = more.filter(|_| items.len() < 4000);
        if next.is_none() {
            break;
        }
    }
    items.sort_by(|a, b| {
        b["time"]
            .as_u64()
            .unwrap_or(0)
            .cmp(&a["time"].as_u64().unwrap_or(0))
    });
    Ok(items)
}

fn local_day(time: u64) -> i64 {
    use chrono::Datelike;
    chrono::DateTime::from_timestamp(time as i64, 0)
        .map(|dt| {
            let d = dt.with_timezone(&chrono::Local).date_naive();
            d.num_days_from_ce() as i64
        })
        .unwrap_or(0)
}

/// Aggregate the signed-in account's recent health data for the body-scale page.
/// `days` is clamped; each category is best-effort so one failing key never
/// hides the others.
pub async fn overview(session: &HealthCredentials, days: u32) -> Result<HealthOverview> {
    let client = Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(AppError::network)?;
    let end = crate::models::epoch_secs();
    let start = end.saturating_sub(u64::from(days.clamp(1, 90)) * 86_400);

    let mut out = HealthOverview::default();
    // Sleep: a few pages covers roughly a month of nights.
    if let Ok(rows) = read_key(&client, session, "sleep", start, end, 4).await {
        out.sleep = rows.iter().take(40).filter_map(sleep_record).collect();
    }
    // Heart rate / SpO2 / stress / steps: recent samples (newest first).
    if let Ok(rows) = read_key(&client, session, "heart_rate", start, end, 4).await {
        out.heart_rate = vital_points(&rows, "bpm", 250.0);
        out.heart_rate.truncate(720);
    }
    if let Ok(rows) = read_key(&client, session, "spo2", start, end, 2).await {
        out.spo2 = vital_points(&rows, "spo2", 100.0);
        out.spo2.truncate(360);
    }
    if let Ok(rows) = read_key(&client, session, "stress", start, end, 2).await {
        out.stress = vital_points(&rows, "stress", 100.0);
        out.stress.truncate(360);
    }
    if let Ok(rows) = read_key(&client, session, "steps", start, end, 4).await {
        out.steps = vital_points(&rows, "steps", 100_000.0);
        // Sum step samples into local-day totals.
        let mut totals: std::collections::BTreeMap<i64, f64> = std::collections::BTreeMap::new();
        for point in &out.steps {
            *totals.entry(local_day(point.time)).or_default() += point.value;
        }
        out.step_totals = totals
            .into_iter()
            .rev()
            .take(30)
            .map(|(day, steps)| VitalPoint {
                time: (day.max(0) as u64) * 86_400,
                value: steps,
            })
            .collect();
    }
    Ok(out)
}

#[cfg(test)]
mod overview_tests {
    use super::*;

    #[test]
    fn sleep_record_parses_stages_and_vitals() {
        let item = serde_json::json!({
            "time": 1797122220u64,
            "value": r#"{"bedtime":1797102240,"wake_up_time":1797122220,"duration":330,
                "sleep_deep_duration":62,"sleep_light_duration":210,"sleep_rem_duration":55,
                "sleep_awake_duration":3,"awake_count":1,"avg_hr":57,"avg_spo2":96,"avg_breath":13}"#
        });
        let r = sleep_record(&item).unwrap();
        assert_eq!(r.duration, 330);
        assert_eq!(r.deep_minutes, 62);
        assert_eq!(r.light_minutes, 210);
        assert_eq!(r.rem_minutes, 55);
        assert_eq!(r.avg_hr, Some(57));
        assert_eq!(r.avg_spo2, Some(96));
    }

    #[test]
    fn vital_points_skip_invalid_values() {
        let rows = vec![
            serde_json::json!({"time": 10u64, "value": r#"{"bpm":68}"#}),
            serde_json::json!({"time": 11u64, "value": r#"{"bpm":0}"#}),
            serde_json::json!({"time": 12u64, "value": r#"{"bpm":300}"#}),
        ];
        let points = vital_points(&rows, "bpm", 250.0);
        assert_eq!(points.len(), 1);
        assert_eq!(points[0].value, 68.0);
    }
}
