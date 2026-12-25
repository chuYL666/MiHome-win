//! Xiaomi content service (小爱 / mina) lookups.
//!
//! 音箱播在线音乐时 ubus 只回一个不透明的 `audio_id`（歌名、歌手、封面都不在设备上，
//! `player_get_playlist` 在这类固件上直接返回“方法不存在”）。真正的曲目信息在小米
//! 内容接口 `/aivs3/audio/info/v2`，用同一个账号换来的小爱会话（sid=micoapi）查询。
//! 这里只做只读查询，结果按 audio_id 缓存，避免首页每 20 秒轮询都打一次接口。
use crate::error::{AppError, Result};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

const ENDPOINT: &str = "https://coreapi.mina.xiaoaisound.com/aivs3/audio/info/v2";
/// 缓存上限：一个会话里最多记住这么多首，够覆盖轮询期间的曲目切换。
const CACHE_LIMIT: usize = 128;

#[derive(Clone, Debug)]
pub struct TrackMeta {
    pub title: String,
    pub artist: Option<String>,
    pub cover: Option<String>,
    /// CP 侧歌曲 id，后续做歌词时要用。
    pub cp_id: Option<String>,
    pub duration_ms: Option<f64>,
}

/// 用 audio_id 换曲目信息。接口没有这首歌就返回 `Ok(None)`，不伪造标题。
pub async fn track(token: &str, user: &str, audio_id: &str) -> Result<Option<TrackMeta>> {
    if !valid_id(audio_id, 32) {
        return Ok(None);
    }
    if let Some(hit) = cached(audio_id) {
        return Ok(Some(hit));
    }
    let cookie = format!("serviceToken={token}; userId={user}");
    if !valid_cookie(&cookie) {
        return Err(AppError::new("unavailable", "小爱会话不可用。", true));
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(AppError::network)?;
    let response = client
        .post(ENDPOINT)
        .header("Cookie", cookie)
        .form(&[
            ("audioIdList", format!("[{audio_id}]")),
            ("requestId", stamp()),
            ("timestamp", stamp()),
        ])
        .send()
        .await
        .map_err(AppError::network)?;
    if !response.status().is_success() {
        return Err(AppError::new("unavailable", "歌曲信息暂不可用。", true));
    }
    let body: Value = response.json().await.map_err(|_| AppError::protocol())?;
    let meta = parse(&body);
    if let Some(meta) = &meta {
        remember(audio_id, meta.clone());
    }
    Ok(meta)
}

/// 只取第一条结果，并且必须有非空标题；其余字段缺失就不补。
fn parse(body: &Value) -> Option<TrackMeta> {
    if body["code"].as_i64() != Some(0) {
        return None;
    }
    let first = body["data"].as_array()?.first()?;
    let title = first["name"].as_str().map(str::trim)?;
    if title.is_empty() || title.chars().count() > 120 {
        return None;
    }
    let text = |key: &str| {
        first[key]
            .as_str()
            .map(str::trim)
            .filter(|v| !v.is_empty() && v.chars().count() <= 120)
            .map(str::to_owned)
    };
    let cover = text("cover").filter(|url| {
        reqwest::Url::parse(url)
            .ok()
            .is_some_and(|u| u.scheme() == "https" && u.username().is_empty())
    });
    Some(TrackMeta {
        title: title.to_owned(),
        artist: text("artistName"),
        cover,
        cp_id: text("cpId"),
        duration_ms: first["duration"]
            .as_f64()
            .filter(|v| v.is_finite() && *v > 0.0 && *v < 86_400.0)
            .map(|seconds| seconds * 1000.0),
    })
}

/// 「正在播放但查不到曲目」每个设备每次启动只记一行，带失败原因，便于排查。
pub fn note_failure(did: &str, audio_id: &str, detail: &str) {
    use std::collections::HashSet;
    use std::sync::OnceLock;
    static SEEN: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    let Ok(mut seen) = SEEN
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .map_err(|_| ())
    else {
        return;
    };
    if !seen.insert(did.to_owned()) {
        return;
    }
    crate::monitor_log::write(
        "speaker",
        format!(
            "did={did} track-lookup-failed audio_id={audio_id} detail={}",
            detail.chars().take(300).collect::<String>()
        ),
    );
}

fn valid_id(value: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && value.bytes().all(|b| b.is_ascii_digit())
}

fn valid_cookie(cookie: &str) -> bool {
    cookie.len() <= 64 * 1024
        && !cookie
            .bytes()
            .any(|b| b == b'\r' || b == b'\n' || b == 0)
}

fn stamp() -> String {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis().to_string())
        .unwrap_or_default()
}

fn cached(audio_id: &str) -> Option<TrackMeta> {
    cache()
        .lock()
        .ok()
        .and_then(|map| map.get(audio_id).cloned())
}

fn remember(audio_id: &str, meta: TrackMeta) {
    let Ok(mut map) = cache().lock() else {
        return;
    };
    if map.len() >= CACHE_LIMIT && !map.contains_key(audio_id) {
        map.clear();
    }
    map.insert(audio_id.to_owned(), meta);
}

fn cache() -> &'static Mutex<HashMap<String, TrackMeta>> {
    use std::sync::OnceLock;
    static CACHE: OnceLock<Mutex<HashMap<String, TrackMeta>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn body(data: Value) -> Value {
        json!({"code":0,"message":"Success","data":data})
    }

    #[test]
    fn reads_title_artist_cover_and_duration() {
        let meta = parse(&body(json!([{
            "name":"中国有流行","artistName":"葛东琪","duration":243,
            "cover":"https://t10.market.xiaomi.com/x.webp",
            "cpId":"05F8669F0AEED161A637C12D0FBD8422"
        }])))
        .expect("meta");
        assert_eq!(meta.title, "中国有流行");
        assert_eq!(meta.artist.as_deref(), Some("葛东琪"));
        assert_eq!(meta.duration_ms, Some(243_000.0));
        assert!(meta.cover.is_some());
        assert_eq!(meta.cp_id.as_deref(), Some("05F8669F0AEED161A637C12D0FBD8422"));
    }

    #[test]
    fn empty_data_or_missing_title_is_not_a_track() {
        assert!(parse(&body(json!([]))).is_none());
        assert!(parse(&body(json!([{"artistName":"某人"}]))).is_none());
        assert!(parse(&json!({"code":100007,"message":"Authentication failed"})).is_none());
        assert!(parse(&body(json!([{"name":"   "}]))).is_none());
    }

    #[test]
    fn insecure_cover_is_dropped() {
        let meta = parse(&body(json!([{
            "name":"歌","cover":"http://insecure/x.webp","duration":1
        }])))
        .expect("meta");
        assert!(meta.cover.is_none());
        assert_eq!(meta.artist, None);
    }

    #[test]
    fn audio_id_must_be_numeric_and_cache_round_trips() {
        assert!(valid_id("1674516714587425243", 32));
        assert!(!valid_id("", 32));
        assert!(!valid_id("12ab", 32));
        let meta = TrackMeta {
            title: "缓存".into(),
            artist: None,
            cover: None,
            cp_id: None,
            duration_ms: None,
        };
        remember("999", meta);
        assert_eq!(cached("999").map(|m| m.title).as_deref(), Some("缓存"));
    }
}
