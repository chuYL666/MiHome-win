//! Xiaomi content service (小爱 / mina) lookups.
//!
//! 音箱播在线音乐时 ubus 只回一个不透明的 `audio_id`（歌名、歌手、封面都不在设备上，
//! `player_get_playlist` 在这类固件上直接返回“方法不存在”）。真正的曲目信息在小米
//! 内容接口 `/aivs3/audio/info/v2`，用同一个账号换来的小爱会话（sid=micoapi）查询。
//! 这里只做只读查询，结果按 audio_id 缓存，避免首页每 20 秒轮询都打一次接口。
use crate::error::{AppError, Result};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const ENDPOINT: &str = "https://coreapi.mina.xiaoaisound.com/aivs3/audio/info/v2";
const KUWO_SEARCH: &str = "http://search.kuwo.cn/r.s";
const KUWO_LYRIC: &str = "https://m.kuwo.cn/newh5/singles/songinfoandlrc";
const LRCLIB_SEARCH: &str = "https://lrclib.net/api/search";
/// 缓存上限：一个会话里最多记住这么多首，够覆盖轮询期间的曲目切换。
const CACHE_LIMIT: usize = 128;
const LYRICS_CACHE_LIMIT: usize = 64;
const LYRICS_RETRY_AFTER: Duration = Duration::from_secs(300);

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub time_ms: Option<u64>,
    pub text: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Lyrics {
    pub synced: bool,
    pub lines: Vec<LyricLine>,
}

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


/// 在线音乐只从音箱拿到 audio_id / 曲名，歌词按曲名+歌手到公开歌词库匹配。
/// 匹配不到或服务异常都只返回 `None`，不影响播放控制。
pub async fn lyrics(
    audio_id: Option<&str>,
    title: &str,
    artist: Option<&str>,
    duration_ms: Option<f64>,
) -> Result<Option<Lyrics>> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 120 {
        return Ok(None);
    }
    let artist = artist.map(str::trim).filter(|value| !value.is_empty());
    let key = audio_id
        .filter(|id| valid_id(id, 32))
        .map(|id| format!("audio:{id}"))
        .unwrap_or_else(|| {
            format!(
                "track:{}|{}",
                title.to_lowercase(),
                artist.unwrap_or("").to_lowercase()
            )
        });
    if let Some(hit) = cached_lyrics(&key) {
        return Ok(hit);
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(AppError::network)?;
    // 主源 LRCLIB：带同步时间轴且覆盖中英文曲库；没有命中再回落到酷我。
    if let Some(found) = lrclib_lyrics(&client, title, artist, duration_ms).await {
        remember_lyrics(&key, Some(found.clone()));
        return Ok(Some(found));
    }
    let parsed = kuwo_lyrics(&client, title, artist, duration_ms).await?;
    remember_lyrics(&key, parsed.clone());
    Ok(parsed)
}

async fn lrclib_lyrics(
    client: &reqwest::Client,
    title: &str,
    artist: Option<&str>,
    duration_ms: Option<f64>,
) -> Option<Lyrics> {
    let mut url = reqwest::Url::parse(LRCLIB_SEARCH).ok()?;
    {
        let mut pairs = url.query_pairs_mut();
        pairs.append_pair("track_name", title);
        if let Some(artist) = artist {
            pairs.append_pair("artist_name", artist);
        }
    }
    let response = client
        .get(url)
        .header("User-Agent", "MiHome-win/1.8 (desktop music lyrics)")
        .header("Accept", "application/json")
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let body: Value = response.json().await.ok()?;
    let items = body.as_array()?;
    let mut best: Option<(f64, Lyrics)> = None;
    for item in items {
        if item["instrumental"].as_bool() == Some(true) {
            continue;
        }
        let Some(candidate_title) = item["trackName"].as_str() else {
            continue;
        };
        let candidate_artist = item["artistName"].as_str().unwrap_or("");
        let duration = item["duration"]
            .as_f64()
            .filter(|value| value.is_finite() && *value > 0.0);
        let Some(score) = score_candidate(
            candidate_title,
            candidate_artist,
            duration,
            title,
            artist,
            duration_ms,
        ) else {
            continue;
        };
        if score < 70.0 {
            continue;
        }
        let parsed = item["syncedLyrics"]
            .as_str()
            .and_then(parse_lrc)
            .or_else(|| item["plainLyrics"].as_str().and_then(parse_plain));
        let Some(parsed) = parsed else {
            continue;
        };
        if best.as_ref().map_or(true, |(current, _)| score > *current) {
            best = Some((score, parsed));
        }
    }
    best.map(|(_, lyrics)| lyrics)
}

async fn kuwo_lyrics(
    client: &reqwest::Client,
    title: &str,
    artist: Option<&str>,
    duration_ms: Option<f64>,
) -> Result<Option<Lyrics>> {
    let query = match artist {
        Some(artist) => format!("{title} {artist}"),
        None => title.to_owned(),
    };
    let search_url = kuwo_search_url(&query).ok_or_else(AppError::protocol)?;
    let response = request(client, search_url, "https://www.kuwo.cn/").await?;
    if !response.status().is_success() {
        return Err(AppError::new("unavailable", "歌词服务暂不可用。", true));
    }
    let body: Value = response.json().await.map_err(|_| AppError::protocol())?;
    let candidates = parse_search(&body);
    let Some(candidate) = pick_candidate(&candidates, title, artist, duration_ms) else {
        return Ok(None);
    };
    let lyric_url = format!("{KUWO_LYRIC}?musicId={}&httpsStatus=1", candidate.rid);
    let response = request(
        client,
        lyric_url.parse().map_err(|_| AppError::protocol())?,
        "https://www.kuwo.cn/",
    )
    .await?;
    if !response.status().is_success() {
        return Err(AppError::new("unavailable", "歌词服务暂不可用。", true));
    }
    let body: Value = response.json().await.map_err(|_| AppError::protocol())?;
    Ok(parse_lyrics(&body))
}

async fn request(client: &reqwest::Client, url: reqwest::Url, referer: &str) -> Result<reqwest::Response> {
    client
        .get(url)
        .header("User-Agent", "Mozilla/5.0")
        .header("Referer", referer)
        .send()
        .await
        .map_err(AppError::network)
}

fn kuwo_search_url(query: &str) -> Option<reqwest::Url> {
    let mut url = reqwest::Url::parse(KUWO_SEARCH).ok()?;
    url.query_pairs_mut()
        .append_pair("client", "kt")
        .append_pair("all", query)
        .append_pair("pn", "0")
        .append_pair("rn", "8")
        .append_pair("uid", "0")
        .append_pair("ver", "kwplayer_ar_9.2.2.1")
        .append_pair("vipver", "1")
        .append_pair("show_copyright_off", "1")
        .append_pair("newver", "1")
        .append_pair("ft", "music")
        .append_pair("cluster", "0")
        .append_pair("strategy", "2012")
        .append_pair("encoding", "utf8")
        .append_pair("rformat", "json")
        .append_pair("vermerge", "1")
        .append_pair("mobi", "1");
    Some(url)
}

#[derive(Clone, Debug, PartialEq)]
struct Candidate {
    rid: String,
    title: String,
    artist: String,
    duration: Option<f64>,
}

fn parse_search(body: &Value) -> Vec<Candidate> {
    let Some(items) = body["abslist"].as_array() else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| {
            let raw_id = item["MUSICRID"].as_str()?.trim();
            let rid = raw_id.strip_prefix("MUSIC_").unwrap_or(raw_id);
            if rid.is_empty() || !rid.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            let title = item["SONGNAME"].as_str()?.trim();
            if title.is_empty() || title.chars().count() > 120 {
                return None;
            }
            let artist = item["ARTIST"].as_str().unwrap_or("").trim().to_owned();
            let duration = item["DURATION"]
                .as_str()
                .and_then(|value| value.trim().parse::<f64>().ok())
                .or_else(|| item["DURATION"].as_f64())
                .filter(|value| value.is_finite() && *value > 0.0 && *value < 36_000.0);
            Some(Candidate {
                rid: rid.to_owned(),
                title: title.to_owned(),
                artist,
                duration,
            })
        })
        .collect()
}

fn normalize_text(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// 去掉括号里的版本说明，例如「晴天 (Live)」按「晴天」匹配。
fn normalize_title(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut depth = 0usize;
    for c in value.chars() {
        match c {
            '(' | '（' | '[' | '【' => depth += 1,
            ')' | '）' | ']' | '】' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    normalize_text(&out)
}

fn version_penalty(candidate: &str, query: &str) -> f64 {
    const BAD: &[&str] = &[
        "live", "现场", "伴奏", "cover", "翻唱", "钢琴", "纯音乐", "remix", "dj", "ktv", "片段",
        "demo", "纯享", "铃声",
    ];
    let candidate = candidate.to_lowercase();
    let query = query.to_lowercase();
    let mut penalty = 0.0;
    for word in BAD {
        if candidate.contains(word) && !query.contains(word) {
            penalty += 35.0;
        }
    }
    penalty
}

fn score_candidate(
    candidate_title: &str,
    candidate_artist: &str,
    candidate_duration: Option<f64>,
    title: &str,
    artist: Option<&str>,
    duration_ms: Option<f64>,
) -> Option<f64> {
    let wanted_title = normalize_title(title);
    if wanted_title.is_empty() {
        return None;
    }
    let normalized_title = normalize_title(candidate_title);
    let title_score = if normalized_title == wanted_title {
        100.0
    } else if !normalized_title.is_empty()
        && (normalized_title.contains(&wanted_title) || wanted_title.contains(&normalized_title))
    {
        60.0
    } else {
        return None;
    };
    let mut score = title_score;
    if let Some(wanted) = artist.map(normalize_text).filter(|value| !value.is_empty()) {
        let candidate_artist = normalize_text(candidate_artist);
        if candidate_artist == wanted
            || (!candidate_artist.is_empty()
                && (candidate_artist.contains(&wanted) || wanted.contains(&candidate_artist)))
        {
            score += 40.0;
        } else {
            score -= 20.0;
        }
    }
    if let (Some(wanted), Some(actual)) = (
        duration_ms
            .map(|ms| ms / 1000.0)
            .filter(|value| value.is_finite() && *value > 0.0),
        candidate_duration,
    ) {
        let diff = (wanted - actual).abs();
        if diff <= 2.5 {
            score += 20.0;
        } else if diff <= 8.0 {
            score += 8.0;
        } else if diff > 45.0 {
            score -= 35.0;
        }
    }
    score -= version_penalty(candidate_title, title);
    score -= version_penalty(candidate_artist, artist.unwrap_or(""));
    Some(score)
}

fn pick_candidate(
    candidates: &[Candidate],
    title: &str,
    artist: Option<&str>,
    duration_ms: Option<f64>,
) -> Option<Candidate> {
    let mut best: Option<(f64, Candidate)> = None;
    for candidate in candidates {
        let Some(score) = score_candidate(
            &candidate.title,
            &candidate.artist,
            candidate.duration,
            title,
            artist,
            duration_ms,
        ) else {
            continue;
        };
        if score >= 70.0 && best.as_ref().map_or(true, |(current, _)| score > *current) {
            best = Some((score, candidate.clone()));
        }
    }
    best.map(|(_, candidate)| candidate)
}

fn parse_time_ms(value: &str) -> Option<u64> {
    let value = value.trim().trim_matches(|c| c == '[' || c == ']');
    if value.is_empty() {
        return None;
    }
    let seconds = if let Some((minutes, rest)) = value.split_once(':') {
        let minutes = minutes.trim().parse::<f64>().ok()?;
        let seconds = rest.trim().parse::<f64>().ok()?;
        if !minutes.is_finite()
            || !seconds.is_finite()
            || minutes < 0.0
            || seconds < 0.0
            || seconds >= 60.0
        {
            return None;
        }
        minutes * 60.0 + seconds
    } else {
        let seconds = value.parse::<f64>().ok()?;
        if !seconds.is_finite() || seconds < 0.0 {
            return None;
        }
        seconds
    };
    let ms = (seconds * 1000.0).round();
    if !(0.0..=86_400_000.0).contains(&ms) {
        return None;
    }
    Some(ms as u64)
}

/// 解析标准 LRC 文本（可含一行多个时间标签），按时间排序后返回。
fn parse_lrc(text: &str) -> Option<Lyrics> {
    let mut lines = Vec::new();
    for raw in text.lines() {
        let mut rest = raw.trim();
        if rest.is_empty() {
            continue;
        }
        let mut times = Vec::new();
        while let Some(after_open) = rest.strip_prefix('[') {
            let Some(end) = after_open.find(']') else {
                break;
            };
            let tag = &after_open[..end];
            if let Some(ms) = parse_time_ms(tag) {
                times.push(ms);
                rest = &after_open[end + 1..];
            } else {
                // [ar:...] / [ti:...] 等元数据行直接跳过。
                rest = "";
                break;
            }
        }
        let lyric = rest.trim();
        if times.is_empty() || lyric.is_empty() || lyric.chars().count() > 500 {
            continue;
        }
        for time_ms in times {
            lines.push(LyricLine {
                time_ms: Some(time_ms),
                text: lyric.to_owned(),
            });
        }
    }
    lines.sort_by_key(|line| line.time_ms);
    if lines.is_empty() {
        return None;
    }
    let synced = lines.iter().all(|line| line.time_ms.is_some());
    Some(Lyrics { synced, lines })
}

fn parse_plain(text: &str) -> Option<Lyrics> {
    let lines: Vec<LyricLine> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && line.chars().count() <= 500)
        .map(|text| LyricLine {
            time_ms: None,
            text: text.to_owned(),
        })
        .collect();
    if lines.is_empty() {
        None
    } else {
        Some(Lyrics {
            synced: false,
            lines,
        })
    }
}

fn parse_lyrics(body: &Value) -> Option<Lyrics> {
    let items = body["data"]["lrclist"].as_array()?;
    let mut lines = Vec::new();
    for item in items {
        let Some(text) = item["lineLyric"]
            .as_str()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        if text.chars().count() > 500 {
            continue;
        }
        let time_ms = item["time"]
            .as_str()
            .and_then(parse_time_ms)
            .or_else(|| item["time"].as_f64().and_then(|v| parse_time_ms(&v.to_string())));
        lines.push(LyricLine {
            time_ms,
            text: text.to_owned(),
        });
    }
    if lines.is_empty() {
        return None;
    }
    let synced = lines.iter().all(|line| line.time_ms.is_some());
    Some(Lyrics { synced, lines })
}

struct LyricsCacheEntry {
    at: Instant,
    value: Option<Lyrics>,
}

fn cached_lyrics(key: &str) -> Option<Option<Lyrics>> {
    let mut map = lyrics_cache().lock().ok()?;
    let entry = map.get(key)?;
    if entry.value.is_none() && entry.at.elapsed() >= LYRICS_RETRY_AFTER {
        map.remove(key);
        return None;
    }
    Some(entry.value.clone())
}

fn remember_lyrics(key: &str, value: Option<Lyrics>) {
    let Ok(mut map) = lyrics_cache().lock() else {
        return;
    };
    if map.len() >= LYRICS_CACHE_LIMIT && !map.contains_key(key) {
        map.clear();
    }
    map.insert(
        key.to_owned(),
        LyricsCacheEntry {
            at: Instant::now(),
            value,
        },
    );
}

fn lyrics_cache() -> &'static Mutex<HashMap<String, LyricsCacheEntry>> {
    use std::sync::OnceLock;
    static CACHE: OnceLock<Mutex<HashMap<String, LyricsCacheEntry>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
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
    fn kuwo_search_prefers_original_version_and_parses_duration() {
        let body = json!({"abslist": [
            {"MUSICRID":"MUSIC_1","SONGNAME":"晴天 (Live)","ARTIST":"周杰伦","DURATION":"506"},
            {"MUSICRID":"MUSIC_2","SONGNAME":"晴天 (钢琴版)","ARTIST":"某人","DURATION":"269"},
            {"MUSICRID":"MUSIC_228908","SONGNAME":"晴天","ARTIST":"周杰伦","DURATION":"269"}
        ]});
        let candidates = parse_search(&body);
        assert_eq!(candidates.len(), 3);
        assert_eq!(candidates[2].rid, "228908");
        assert_eq!(candidates[2].duration, Some(269.0));
        let picked = pick_candidate(&candidates, "晴天", Some("周杰伦"), Some(269_500.0)).expect("match");
        assert_eq!(picked.rid, "228908");
        let live = pick_candidate(&candidates, "晴天", Some("周杰伦"), Some(506_000.0)).expect("live match");
        assert_eq!(live.rid, "1");
    }

    #[test]
    fn lrclib_lrc_parses_multiple_timestamps_and_skips_metadata() {
        let lyrics = parse_lrc("[ar:周杰伦]\n[ti:晴天]\n[00:00.00]晴天 - 周杰伦\n[00:01.50][00:02.00]故事的小黄花\n[00:03.25]  \n[00:04.00]从出生那年就飘着").expect("lrc");
        assert!(lyrics.synced);
        assert_eq!(lyrics.lines.len(), 4);
        assert_eq!(lyrics.lines[0].time_ms, Some(0));
        assert_eq!(lyrics.lines[1].time_ms, Some(1500));
        assert_eq!(lyrics.lines[2], LyricLine { time_ms: Some(2000), text: "故事的小黄花".into() });
        assert_eq!(lyrics.lines[3].text, "从出生那年就飘着");
        let plain = parse_plain("第一行\n\n第二行").expect("plain");
        assert!(!plain.synced);
        assert_eq!(plain.lines.len(), 2);
    }

    #[test]
    fn kuwo_lyrics_accept_seconds_and_lrc_times() {
        let body = json!({"data": {"lrclist": [
            {"time":"0.0","lineLyric":"晴天 - 周杰伦"},
            {"time":"2.25","lineLyric":"词：周杰伦"},
            {"time":"01:02.50","lineLyric":"  故事的小黄花  "},
            {"time":"bad","lineLyric":"没有时间"},
            {"time":"3.0","lineLyric":"   "}
        ]}});
        let lyrics = parse_lyrics(&body).expect("lyrics");
        assert!(!lyrics.synced);
        assert_eq!(lyrics.lines.len(), 4);
        assert_eq!(lyrics.lines[0].time_ms, Some(0));
        assert_eq!(lyrics.lines[1].time_ms, Some(2250));
        assert_eq!(lyrics.lines[2], LyricLine { time_ms: Some(62_500), text: "故事的小黄花".into() });
        assert_eq!(lyrics.lines[3].time_ms, None);
        assert_eq!(parse_time_ms("1:75"), None);
    }

    #[test]
    fn lyrics_cache_keeps_negative_results_and_replaces_them() {
        let key = "test:lyrics-cache-key";
        remember_lyrics(key, None);
        assert!(matches!(cached_lyrics(key), Some(None)));
        let lyrics = Lyrics { synced: true, lines: vec![LyricLine { time_ms: Some(1000), text: "hi".into() }] };
        remember_lyrics(key, Some(lyrics));
        assert_eq!(cached_lyrics(key).and_then(|v| v).map(|v| v.lines.len()), Some(1));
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
