//! Dump the speaker's raw ubus responses so we can see where the track title
//! actually lives. Usage: cargo run --example speaker_probe -- [did]

use mijia_desktop::{auth, cloud::Cloud, speaker};
use serde_json::{json, Value};

#[tokio::main]
async fn main() {
    let want = std::env::args().nth(1);
    let credentials = auth::load().expect("load credentials").expect("no saved session");
    let cloud = Cloud::new(credentials).expect("cloud");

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
    println!("speaker did={} model={} name={}", device.did, device.model, device.name);

    let candidates: Vec<(&str, &str, Value)> = vec![
        // 自报方法清单：命中的话就是最权威的结果。
        ("*", "list", json!({})),
        ("mediaplayer", "player_get_play_status", json!({})),
        ("mediaplayer", "player_get_context", json!({})),
        ("mediaplayer", "player_get_lyric", json!({})),
        ("mediaplayer", "player_get_lrc", json!({})),
        ("mediaplayer", "player_get_playlist", json!({})),
        ("mediaplayer", "player_get_play_list", json!({})),
        ("mediaplayer", "player_get_current_song", json!({})),
        ("mediaplayer", "player_get_media_info", json!({})),
        ("mediaplayer", "player_get_song_info", json!({})),
        ("mediaplayer", "player_get_track", json!({})),
        ("mediaplayer", "player_get_meta", json!({})),
        ("mediaplayer", "player_get_audio_meta", json!({})),
        ("mediaplayer", "get_player_status", json!({})),
        ("mediaplayer", "get_media_info", json!({})),
        ("mibrain", "player_get_context", json!({})),
        ("mibrain", "get_latest_play", json!({})),
    ];
    // MIoT 属性扫一遍：少数固件把当前曲目挂在某个 piid 上。
    for siid in [2u32, 4, 5, 9, 10, 11, 12] {
        for piid in 1..=14u32 {
            match cloud
                .read(vec![json!({"did": device.control_did(), "siid": siid, "piid": piid})])
                .await
            {
                Ok(rows) if !rows.is_empty() => {
                    let text = Value::Array(rows).to_string();
                    let text = text.replace("\\\"", "\"").replace("\\\\", "\\");
                    println!("\n===== prop siid={siid} piid={piid}\n{}", clip(&text, 1200));
                }
                _ => {}
            }
        }
    }
    for (path, method, message) in candidates {
        match cloud.ubus_call(&device, path, method, message.clone()).await {
            Ok(value) => {
                let text = value.to_string();
                let text = text.trim_matches('"').replace("\\\"", "\"").replace("\\\\", "\\");
                println!("\n===== {path}/{method} msg={message}\n{}", clip(&text, 4000));
            }
            Err(err) => println!("\n===== {path}/{method} msg={message}\nERROR {err:?}"),
        }
    }
}

fn clip(text: &str, cap: usize) -> String {
    let mut out: String = text.chars().take(cap).collect();
    if text.chars().count() > cap {
        out.push_str("…");
    }
    out
}
