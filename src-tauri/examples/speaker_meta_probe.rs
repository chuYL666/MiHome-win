//! Exchange the saved login for a mina SID session and dump what the content
//! API returns for the current audio_id.
//! Usage: cargo run --release --example speaker_meta_probe -- [did]

use mijia_desktop::{account_sso::AccountSso, auth, cloud::Cloud, speaker};
use serde_json::{json, Value};

fn stamp() -> String {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis().to_string())
        .unwrap_or_default()
}

#[tokio::main]
async fn main() {
    let want = std::env::args().nth(1);
    let credentials = auth::load().expect("load credentials").expect("no saved session");
    let uid = credentials.user_id.clone();
    let cloud = Cloud::new(auth::load().expect("load").expect("session")).expect("cloud");

    let sso = AccountSso::production();
    let session = match sso.mina(&credentials, 1, false).await {
        Ok(session) => session,
        Err(err) => {
            println!("mina exchange failed: {err:?}");
            return;
        }
    };
    println!("mina token_len={} user={}", session.service_token.chars().count(), session.user_id);

    let mut target = None;
    for home in cloud.homes().await.unwrap_or_default() {
        let Ok(list) = cloud.home_devices(&home).await else {
            continue;
        };
        for device in list {
            if !speaker::supported(&device) {
                continue;
            }
            if want.as_deref().is_none_or(|d| d == device.did) {
                target = Some(device);
                break;
            }
        }
        if target.is_some() {
            break;
        }
    }
    let device = target.expect("no speaker found");
    let status = cloud
        .ubus_call(&device, "mediaplayer", "player_get_play_status", json!({}))
        .await
        .expect("play status");
    let audio_id = find_key(&peel(status), "audio_id").unwrap_or_default();
    println!("speaker={} audio_id={audio_id}", device.did);
    if audio_id.is_empty() {
        return;
    }

    let cookie = format!("serviceToken={}; userId={uid}", session.service_token);
    let client = reqwest::Client::new();
    match client
        .post("https://coreapi.mina.xiaoaisound.com/aivs3/audio/info/v2")
        .header("Cookie", &cookie)
        .form(&[
            ("audioIdList", format!("[{audio_id}]")),
            ("requestId", stamp()),
            ("timestamp", stamp()),
        ])
        .send()
        .await
    {
        Ok(res) => {
            let code = res.status();
            let body = res.text().await.unwrap_or_default();
            println!("\n== aivs3 status={code}\n{}", body.chars().take(1600).collect::<String>());
            let cp_id = find_key(&serde_json::from_str::<Value>(&body).unwrap_or(Value::Null), "cpId").unwrap_or_default();
            println!("cpId={cp_id}");
            if !cp_id.is_empty() {
                let url = format!("https://coreapi.mina.xiaoaisound.com/music/qq/lyric?userId={uid}&originSongId={cp_id}&requestId={}&timestamp={}", stamp(), stamp());
                match client.get(&url).header("Cookie", &cookie).send().await {
                    Ok(res) => {
                        let code = res.status();
                        let text = res.text().await.unwrap_or_default();
                        println!("\n== lyric status={code}\n{}", text.chars().take(1200).collect::<String>());
                    }
                    Err(err) => println!("lyric error {err:?}"),
                }
            }
        }
        Err(err) => println!("aivs3 error {err:?}"),
    }
}

fn peel(mut value: Value) -> Value {
    for _ in 0..4 {
        let Value::String(raw) = &value else { break };
        let Ok(next) = serde_json::from_str::<Value>(raw) else {
            break;
        };
        value = next;
    }
    value
}

fn find_key(value: &Value, want: &str) -> Option<String> {
    match value {
        Value::Object(map) => {
            for (key, child) in map {
                if key == want {
                    if let Some(text) = child.as_str() {
                        return Some(text.to_owned());
                    }
                    if let Some(number) = child.as_i64() {
                        return Some(number.to_string());
                    }
                }
            }
            map.values().find_map(|child| find_key(child, want))
        }
        Value::Array(items) => items.iter().find_map(|child| find_key(child, want)),
        Value::String(raw) => serde_json::from_str::<Value>(raw)
            .ok()
            .and_then(|parsed| find_key(&parsed, want)),
        _ => None,
    }
}
