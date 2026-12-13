//! End-to-end probe for the legacy TUTK live path.
//! Usage: cargo run --example tutk_probe -- <did> live

use mijia_desktop::camera;
use mijia_desktop::{auth, cloud::Cloud};
use std::time::{Duration, Instant};

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let did = args.get(1).cloned().unwrap_or_else(|| "310152778".into());

    let credentials = auth::load().expect("load credentials").expect("no saved session");
    let cloud = Cloud::new(credentials).expect("cloud");

    let mut found = None;
    if let Ok(list) = cloud.separated_devices().await {
        for (home, device) in list {
            if device.did == did {
                found = Some((home, device));
            }
        }
    }
    let (home, device) = found.expect("device not found in shared inventory");
    println!("device model={} name={} home={}", device.model, device.name, home.id);

    let config = camera::negotiate(&cloud, &home, &device)
        .await
        .expect("negotiate");
    println!("negotiate ok (tutk config built)");

    let sessions = camera::Sessions::default();
    let generation = sessions.begin();
    let id = sessions.start(home.id.clone(), generation, did.clone(), config).expect("start");
    println!("session id={id}");

    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline {
        match sessions.read(&home.id, generation, &did, &id) {
            Ok(events) => {
                for event in events {
                    let kind = event.error.as_ref().map(|e| e.kind.as_str()).unwrap_or("-");
                    let message = event.error.as_ref().map(|e| e.message.as_str()).unwrap_or("");
                    println!("event state={} kind={kind} msg={message} data={:?}", event.state, event.data.as_ref().map(|d| d.len()));
                }
            }
            Err(error) => {
                println!("read ended kind={} msg={}", error.kind, error.message);
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    sessions.stop_all();
}
