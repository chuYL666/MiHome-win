//! Player metadata and output controls, bound to the original plugin family.
use crate::models::Device;
use crate::{
    cloud::Cloud,
    error::{AppError, Result},
    models::epoch_secs,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
pub fn supported(device: &Device) -> bool {
    // 小爱音箱全系共用 ubus `mediaplayer`；型号差异只影响云端是否回详情，
    // 取不到时 parse 会返回可重试错误，不会伪造曲目。
    device.split_route.is_none() && device.model.starts_with("xiaomi.wifispeaker.")
}
#[derive(Clone, Debug, Deserialize, schemars::JsonSchema)]
#[serde(tag = "operation", rename_all = "camelCase", deny_unknown_fields)]
pub enum Change {
    Volume { value: u8 },
    Previous,
    Next,
}
/// Original plugin 10112: output volume and player controls, independently of
/// microphone privacy. In particular, zero is sent without a MIoT minimum clamp.
pub fn command(change: &Change) -> Result<(&'static str, Value)> {
    match change {
        Change::Volume { value } if *value <= 100 => {
            Ok(("player_set_volume", json!({"volume":value})))
        }
        Change::Previous => Ok(("player_play_operation", json!({"action":"prev"}))),
        Change::Next => Ok(("player_play_operation", json!({"action":"next"}))),
        _ => Err(AppError::invalid("音量需在0至100之间。")),
    }
}
pub fn accepted(value: &Value) -> Result<()> {
    let response = decode(value)?;
    match response["code"].as_i64() {
        Some(0) => Ok(()),
        Some(_) => Err(AppError::new(
            "unavailable",
            "音箱拒绝了播放器操作。",
            false,
        )),
        None => Err(AppError::protocol()),
    }
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Player {
    pub did: String,
    pub model: String,
    pub fetched_at: u64,
    pub status: Option<u8>,
    pub has_song: bool,
    /// 设备上报的曲目 id：在线音乐只给这个，歌名要拿它去内容接口换。
    pub audio_id: Option<String>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub cover: Option<String>,
    pub position: Option<f64>,
    pub duration: Option<f64>,
    pub volume: Option<f64>,
}
fn decode(value: &Value) -> Result<Value> {
    match value {
        Value::String(s) if s.len() <= 262144 => {
            serde_json::from_str(s).map_err(|_| AppError::protocol())
        }
        Value::Object(_) => Ok(value.clone()),
        _ => Err(AppError::protocol()),
    }
}
fn text(value: &Value) -> Option<String> {
    value
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 512)
        .map(str::to_owned)
}
const TITLE_KEYS: &[&str] = &[
    "title",
    "song_name",
    "songName",
    "music_name",
    "musicName",
    "media_name",
    "mediaName",
    "name",
    "song",
];
const ARTIST_KEYS: &[&str] = &[
    "artist",
    "singer",
    "artist_name",
    "artistName",
    "singer_name",
    "singerName",
];
const COVER_KEYS: &[&str] = &[
    "cover",
    "cover_url",
    "coverUrl",
    "img",
    "image",
    "album_pic",
    "albumPic",
];
/// 曲目字段可能出现在 detail 本身，也可能在更内层的几个容器里，甚至包在
/// `musics` 列表里（player_get_context 的播放队列）。这里只展开对象和队列里
/// 的前几项，避免把整张歌单当成候选。
fn track_candidates(detail: &Value, out: &mut Vec<Value>, depth: usize) {
    if depth > 3 || !detail.is_object() {
        return;
    }
    out.push(detail.clone());
    for key in ["play_song_detail", "media", "song", "song_detail", "detail", "music"] {
        if let Some(value) = detail.get(key) {
            let value = decode(value).unwrap_or(Value::Null);
            if value.is_object() {
                track_candidates(&value, out, depth + 1);
            }
        }
    }
    for key in ["musics", "songs", "playlist"] {
        if let Some(items) = detail.get(key).and_then(Value::as_array) {
            // 正在播放的那首优先，其余按顺序补位。
            let playing = items
                .iter()
                .position(|item| item["playing"].as_bool() == Some(true));
            for index in playing.into_iter().chain(0..items.len().min(8)) {
                let item = decode(&items[index]).unwrap_or(Value::Null);
                if item.is_object() {
                    out.push(item);
                }
            }
        }
    }
}
fn track_text(detail: &Value, keys: &[&str]) -> Option<String> {
    let mut containers = Vec::new();
    track_candidates(detail, &mut containers, 0);
    for container in containers {
        for key in keys {
            if let Some(value) = text(&container[*key]) {
                return Some(value);
            }
        }
    }
    None
}
/// 各固件的 id 有字符串也有数字（global_id 常见是 u64），比较前统一成文本。
pub fn parse(device: &Device, value: &Value) -> Result<Player> {
    let envelope = decode(value)?;
    if envelope["code"] != 0 {
        return Err(AppError::new(
            "unavailable",
            "音箱未返回有效播放状态。",
            true,
        ));
    }
    if envelope.get("info").is_none() {
        return Err(AppError::new(
            "unavailable",
            "音箱暂未返回播放详情，请稍后重试。",
            true,
        ));
    }
    let info = decode(&envelope["info"])?;
    // player_get_play_status 把状态放在 info.status，player_get_context 放在
    // info.device_player_status.player_status；两种信封都认。
    let block = decode(&info["device_player_status"])
        .ok()
        .filter(|value| value.is_object())
        .unwrap_or_else(|| info.clone());
    // 少数固件把 status 发成字符串（"1"），这里一并接受，只认 0/1/2，
    // 其余取值仍按协议错误处理：未知状态不能当成空闲。
    let status = [&block["player_status"], &info["status"]]
        .into_iter()
        .find_map(|value| match value {
            Value::Number(n) => n.as_u64(),
            Value::String(s) => s.trim().parse::<u64>().ok(),
            _ => None,
        })
        .filter(|v| *v <= 2)
        .ok_or_else(AppError::protocol)? as u8;
    // 不同固件的曲目字段名不一致，且 detail 有时是再包一层的 JSON 字符串；
    // 这里统一展开，只取真正读到的字段，缺字段仍返回 None。
    let raw_detail = block
        .get("play_song_detail")
        .or_else(|| block.get("player_detail"))
        .or_else(|| info.get("play_song_detail"))
        .cloned()
        .unwrap_or(Value::Null);
    let decoded_detail = decode(&raw_detail).unwrap_or(Value::Null);
    let detail = if decoded_detail.is_object() {
        &decoded_detail
    } else {
        &raw_detail
    };
    let has_song = status != 0
        && (track_text(detail, TITLE_KEYS).is_some()
            || text(&detail["audio_id"]).is_some()
            || text(&detail["global_id"]).is_some());
    let cover = track_text(detail, COVER_KEYS).filter(|s| {
        reqwest::Url::parse(s).ok().is_some_and(|u| {
            u.scheme() == "https" && u.username().is_empty() && u.password().is_none()
        })
    });
    let nonnegative = |v: &Value| v.as_f64().filter(|n| n.is_finite() && *n >= 0.0);
    Ok(Player {
        did: device.did.clone(),
        model: device.model.clone(),
        fetched_at: epoch_secs(),
        status: Some(status),
        has_song,
        audio_id: text(&detail["audio_id"]),
        title: has_song.then(|| track_text(detail, TITLE_KEYS)).flatten(),
        artist: has_song.then(|| track_text(detail, ARTIST_KEYS)).flatten(),
        cover: has_song.then_some(cover).flatten(),
        position: nonnegative(&detail["position"]),
        duration: nonnegative(&detail["duration"]),
        volume: nonnegative(&block["player_volume"])
            .or_else(|| nonnegative(&info["volume"]))
            .filter(|v| *v <= 100.0),
    })
}
pub async fn load(cloud: &Cloud, device: &Device) -> Result<Player> {
    if !supported(device) {
        return Err(AppError::invalid("此音箱未接入播放器协议。"));
    }
    // Some idle l05c firmware returns only {code:0}. Volume is an independent
    // readable setting; absence of track metadata must not erase that setting.
    // 曲目和播放状态分属两个 ubus 方法：不少固件的 player_get_play_status
    // 只回 status/volume，歌名/歌手在 player_get_context 的 device_player_status 里。
    let (status_call, context_call, settings) = tokio::join!(
        tokio::time::timeout(
            std::time::Duration::from_secs(5),
            cloud.speaker_player_status(device)
        ),
        tokio::time::timeout(
            std::time::Duration::from_secs(5),
            cloud.speaker_player_context(device)
        ),
        cloud.read(vec![json!({"did":device.control_did(),"siid":2,"piid":1})])
    );
    let timed_out = |_| AppError::new("network", "播放详情读取超时。", true);
    let status_raw = status_call.map_err(timed_out).and_then(|v| v);
    let context_raw = context_call.map_err(timed_out).and_then(|v| v);
    let primary = status_raw.clone().and_then(|v| parse(device, &v));
    let context = context_raw.clone().and_then(|v| parse(device, &v));
    let volume = settings
        .ok()
        .and_then(|rows| volume_readback(device, &rows));
    merge_volume(device, merge_tracks(primary, context), volume)
}

/// 两个端点各给一部分：状态/音量通常来自 player_get_play_status，曲目来自
/// player_get_context。主端点明确空闲时不拿 context 的旧曲目充数。
fn merge_tracks(primary: Result<Player>, context: Result<Player>) -> Result<Player> {
    match (primary, context) {
        (Ok(mut player), Ok(track)) => {
            if player.status == Some(0) {
                return Ok(player);
            }
            if player.audio_id.is_none() {
                player.audio_id = track.audio_id.clone();
            }
            if track.has_song {
                if player.title.is_none() {
                    player.title = track.title;
                }
                if player.artist.is_none() {
                    player.artist = track.artist;
                }
                if player.cover.is_none() {
                    player.cover = track.cover;
                }
                player.has_song = true;
            }
            if player.status.is_none() {
                player.status = track.status;
            }
            if player.volume.is_none() {
                player.volume = track.volume;
            }
            Ok(player)
        }
        (Ok(player), Err(_)) => Ok(player),
        (Err(_), Ok(track)) => Ok(track),
        (Err(error), Err(_)) => Err(error),
    }
}
fn volume_readback(device: &Device, rows: &[Value]) -> Option<f64> {
    rows.iter()
        .find(|r| {
            r["did"] == device.control_did() && r["siid"] == 2 && r["piid"] == 1 && r["code"] == 0
        })
        .and_then(|r| r["value"].as_f64())
        .filter(|v| v.is_finite() && *v >= 0.0 && *v <= 100.0 && v.fract() == 0.0)
}
fn merge_volume(device: &Device, player: Result<Player>, volume: Option<f64>) -> Result<Player> {
    match player {
        Ok(mut p) => {
            if p.volume.is_none() {
                p.volume = volume;
            }
            Ok(p)
        }
        Err(_) if volume.is_some() => Ok(Player {
            did: device.did.clone(),
            model: device.model.clone(),
            fetched_at: epoch_secs(),
            status: None,
            has_song: false,
            audio_id: None,
            title: None,
            artist: None,
            cover: None,
            position: None,
            duration: None,
            volume,
        }),
        Err(e) => Err(e),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn device() -> Device {
        serde_json::from_value(json!({"did":"fixture","model":"xiaomi.wifispeaker.l05c","name":"音箱","online":true,"roomId":"r","roomName":"房间"})).unwrap()
    }
    #[test]
    fn alternative_track_keys_fill_the_same_fields() {
        let p = parse(
            &device(),
            &json!({"code":0,"info":{"status":1,"play_song_detail":{
                "song_name":"晴天","singer_name":"周杰伦",
                "cover_url":"https://example.org/a.png","position":5000,"duration":120000}}}),
        )
        .unwrap();
        assert_eq!(p.title.as_deref(), Some("晴天"));
        assert_eq!(p.artist.as_deref(), Some("周杰伦"));
        assert_eq!(p.cover.as_deref(), Some("https://example.org/a.png"));
        assert!(p.has_song);
    }
    #[test]
    fn nested_json_string_detail_is_decoded() {
        let inner = json!({"title":"稻香","artist":"周杰伦"}).to_string();
        let p = parse(
            &device(),
            &json!({"code":0,"info":json!({"status":1,"play_song_detail":inner}).to_string()}),
        )
        .unwrap();
        assert_eq!(p.title.as_deref(), Some("稻香"));
        assert_eq!(p.artist.as_deref(), Some("周杰伦"));
    }
    #[test]
    fn every_xiaomi_speaker_is_eligible_and_other_models_are_rejected() {
        let mut device = device();
        for model in [
            "xiaomi.wifispeaker.l05c",
            "xiaomi.wifispeaker.x08a",
            "xiaomi.wifispeaker.lx04",
            "xiaomi.wifispeaker.m01a",
        ] {
            device.model = model.into();
            assert!(supported(&device), "{model}");
        }
        for model in ["midjd8.washer.42", "xiaomi.wifispeaker", "other.speaker.device"] {
            device.model = model.into();
            assert!(!supported(&device), "{model}");
        }
    }
    #[test]
    fn player_commands_keep_zero_and_never_target_microphone() {
        assert_eq!(
            command(&Change::Volume { value: 0 }).unwrap(),
            ("player_set_volume", json!({"volume":0}))
        );
        assert_eq!(
            command(&Change::Previous).unwrap(),
            ("player_play_operation", json!({"action":"prev"}))
        );
        assert_eq!(
            command(&Change::Next).unwrap(),
            ("player_play_operation", json!({"action":"next"}))
        );
        assert!(command(&Change::Volume { value: 101 }).is_err());
        assert!(
            serde_json::from_value::<Change>(json!({"operation":"volume","value":-1})).is_err()
        );
        assert!(serde_json::from_value::<Change>(
            json!({"operation":"volume","value":0,"path":"microphone"})
        )
        .is_err());
    }
    #[test]
    fn only_explicit_success_is_an_accepted_command() {
        assert!(accepted(&json!({"code":0})).is_ok());
        assert!(accepted(&json!("{\"code\":0}")).is_ok());
        assert_eq!(
            accepted(&json!({"code":-1})).unwrap_err().kind,
            "unavailable"
        );
        assert!(accepted(&json!({"result":"ok"})).is_err());
    }
    #[test]
    fn nested_legacy_status_retains_paused_track_without_inventing_metadata() {
        let p=parse(&device(),&json!(json!({"code":0,"info":json!({"status":2,"volume":30,"play_song_detail":{"audio_id":"532694288404582","position":0,"duration":255512}}).to_string()}).to_string())).unwrap();
        assert!(p.has_song);
        assert_eq!(p.status, Some(2));
        assert_eq!(p.title, None);
        assert_eq!(p.position, Some(0.0))
    }
    #[test]
    fn stopped_stale_song_is_empty_and_sensitive_cover_urls_are_rejected() {
        let p=parse(&device(),&json!({"code":0,"info":{"status":0,"play_song_detail":{"title":"old","cover":"https://user:secret@example.org/a.png"}}})).unwrap();
        assert!(!p.has_song);
        assert!(p.title.is_none() && p.cover.is_none())
    }
    #[test]
    fn string_status_from_older_firmware_is_accepted() {
        let p = parse(
            &device(),
            &json!({"code":0,"info":{"status":"1","play_song_detail":{"title":"七里香","artist":"周杰伦"}}}),
        )
        .unwrap();
        assert_eq!(p.status, Some(1));
        assert!(p.has_song);
        assert_eq!(p.title.as_deref(), Some("七里香"));
        assert!(parse(&device(), &json!({"code":0,"info":{"status":"9"}})).is_err());
        assert!(parse(&device(), &json!({"code":0,"info":{"status":"playing"}})).is_err());
    }
    #[test]
    fn failures_and_unknown_status_are_not_idle() {
        for raw in [
            json!("bad"),
            json!({"code":1}),
            json!({"code":0,"info":{"status":4}}),
            json!({"code":0,"info":{}}),
        ] {
            assert!(parse(&device(), &raw).is_err())
        }
    }
    #[test]
    fn play_context_queue_supplies_the_current_track() {
        // 实测 mediaplayer/player_get_context：info 是字符串，曲目在
        // device_player_status.player_detail.detail.musics 里。
        let info = json!({"device_player_status":{
            "player_type":15,"player_domain":"music","player_volume":17,"player_status":1,
            "player_detail":{"detail":{"offset":0,"musics":[{
                "title":"比翼双飞","song":"比翼双飞","artist_name":"音阙诗听"
            }]},"count":20}
        }});
        let p = parse(
            &device(),
            &json!({"code":0,"info":info.to_string()}),
        )
        .unwrap();
        assert_eq!(p.title.as_deref(), Some("比翼双飞"));
        assert_eq!(p.artist.as_deref(), Some("音阙诗听"));
        assert_eq!(p.status, Some(1));
        assert_eq!(p.volume, Some(17.0));
        assert!(p.has_song);
    }
    #[test]
    fn playing_marker_in_the_queue_wins_over_the_first_item() {
        let info = json!({"device_player_status":{
            "player_status":1,
            "player_detail":{"detail":{"musics":[
                {"title":"上一首","artist_name":"甲"},
                {"title":"正在播放","artist_name":"乙","playing":true}
            ]}}
        }});
        let p = parse(&device(), &json!({"code":0,"info":info})).unwrap();
        assert_eq!(p.title.as_deref(), Some("正在播放"));
        assert_eq!(p.artist.as_deref(), Some("乙"));
    }
    #[test]
    fn merge_tracks_fills_the_title_from_context() {
        let d = device();
        let primary = parse(&d, &json!({"code":0,"info":{"status":1,"volume":40}})).unwrap();
        // 主端点只回了状态和音量，没有任何曲目信息，所以标题得由 context 补。
        assert!(!primary.has_song && primary.title.is_none());
        let context = parse(
            &d,
            &json!({"code":0,"info":{"device_player_status":{
                "player_status":1,"player_detail":{"detail":{"musics":[{"title":"晴天"}]}}
            }}}),
        )
        .unwrap();
        let merged = merge_tracks(Ok(primary), Ok(context)).unwrap();
        assert_eq!(merged.title.as_deref(), Some("晴天"));
        assert_eq!(merged.status, Some(1));
        assert_eq!(merged.volume, Some(40.0));
        assert!(merged.has_song);
    }
    #[test]
    fn idle_status_never_borrows_a_stale_context_track() {
        let d = device();
        let primary = parse(&d, &json!({"code":0,"info":{"status":0}})).unwrap();
        let context = parse(
            &d,
            &json!({"code":0,"info":{"device_player_status":{
                "player_status":0,"player_detail":{"detail":{"musics":[{"title":"老歌"}]}}
            }}}),
        )
        .unwrap();
        let merged = merge_tracks(Ok(primary), Ok(context)).unwrap();
        assert!(merged.title.is_none());
        assert!(!merged.has_song);
    }
    #[test]
    fn context_alone_can_answer_when_status_fails() {
        let d = device();
        let context = parse(
            &d,
            &json!({"code":0,"info":{"device_player_status":{
                "player_status":2,"player_volume":25,
                "player_detail":{"detail":{"musics":[{"title":"七里香","artist_name":"周杰伦"}]}}
            }}}),
        )
        .unwrap();
        let merged = merge_tracks(Err(AppError::protocol()), Ok(context)).unwrap();
        assert_eq!(merged.status, Some(2));
        assert_eq!(merged.title.as_deref(), Some("七里香"));
        assert_eq!(merged.volume, Some(25.0));
    }
    #[test]
    fn missing_metadata_preserves_verified_volume_without_inventing_player_status() {
        let d = device();
        let rows = vec![json!({"did":d.did,"siid":2,"piid":1,"code":0,"value":30})];
        let v = volume_readback(&d, &rows);
        assert_eq!(v, Some(30.0));
        let p = merge_volume(&d, parse(&d, &json!({"code":0})), v).unwrap();
        assert_eq!(p.volume, Some(30.0));
        assert_eq!(p.status, None);
        assert!(!p.has_song);
        assert!(merge_volume(&d, parse(&d, &json!({"code":0})), None).is_err());
        for row in [
            json!({"did":"other","siid":2,"piid":1,"code":0,"value":30}),
            json!({"did":d.did,"siid":4,"piid":1,"code":0,"value":30}),
            json!({"did":d.did,"siid":2,"piid":1,"code":-1,"value":30}),
            json!({"did":d.did,"siid":2,"piid":1,"code":0,"value":101}),
        ] {
            assert_eq!(volume_readback(&d, &[row]), None);
        }
    }
}
