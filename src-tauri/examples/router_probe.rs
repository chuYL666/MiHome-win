//! Dump the router's own client list so the desktop page can match the phone app.
//! Usage: cargo run --example router_probe -- [did]

use mijia_desktop::{auth, cloud::Cloud, router};
use serde_json::Value;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let want = args.get(1).cloned();

    let credentials = auth::load().expect("load credentials").expect("no saved session");
    let cloud = Cloud::new(credentials).expect("cloud");

    let mut target = None;
    for home in cloud.homes().await.unwrap_or_default() {
        let list = match cloud.home_devices(&home).await {
            Ok(list) => list,
            Err(err) => {
                println!("home {} devices error: {:?}", home.id, err);
                continue;
            }
        };
        for device in list {
            if !router::is_router_model(&device.model) {
                continue;
            }
            if want.as_deref().is_none_or(|d| d == device.did) {
                target = Some((home, device));
                break;
            }
        }
        if target.is_some() {
            break;
        }
    }
    let (home, device) = target.expect("no router found");
    println!("router did={} model={} name={} home={}", device.did, device.model, device.name, home.id);

    // 真实 decode 结果：重点看 internet 与 connected 是否一致。
    match router::load(&cloud, &device).await {
        Ok(report) => {
            println!(
                "\n== decoded internet={} connected={:?} network={} clientCount={:?} clientTotal={:?} warnings={:?}",
                report.internet,
                report.connected,
                report.network,
                report.client_count,
                report.client_total,
                report.warnings
            );
        }
        Err(err) => println!("decode error: {:?}", err),
    }

    let id = router::gateway_id(&device).expect("gateway id");

    for (label, path, payload) in [
        ("clients", router::CLIENTS, serde_json::json!({"method":"GET","params":{"deviceId":id,"routerID":id,"locale":"zh_CN","v":"2","refresh":"1"}})),
        ("status", router::STATUS, serde_json::json!({"method":"GET","params":{"deviceId":id}})),
        ("init", router::INIT, serde_json::json!({"method":"POST","params":{"deviceId":id}})),
    ] {
        match cloud.request_router_read(path, payload, &device.model).await {
            Ok(value) => {
                if label == "clients" {
                    let devices = value["devices"].as_array();
                    println!("\n== {} code={} keys={:?}", label, value["code"], value.as_object().map(|o| o.keys().cloned().collect::<Vec<_>>()));
                    if let Some(rows) = devices {
                        println!("devices len={}", rows.len());
                        for row in rows.iter().filter(|r| r["online"].as_i64() == Some(1)) {
                            let keys: Vec<String> = row.as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
                            println!("  {} :: {}", short(row), keys.join(","));
                        }
                    } else {
                        println!("no devices array: {}", truncate(&value));
                    }
                } else {
                    println!("\n== {} full={}", label, value);
                }
            }
            Err(err) => println!("{label} error: {:?}", err),
        }
    }
}

fn short(row: &Value) -> String {
    let pick = ["name", "ip", "online", "connectionType", "is_ap", "is_miot_device", "model", "company"];
    let mut out = vec![];
    for key in pick {
        if let Some(v) = row.get(key) {
            if v.is_null() {
                continue;
            }
            let text = v.to_string();
            let text = if text.len() > 48 { format!("{}…", &text[..48]) } else { text };
            out.push(format!("{key}={text}"));
        }
    }
    out.join(" ")
}

fn truncate(value: &Value) -> String {
    let text = value.to_string();
    if text.len() > 800 { format!("{}…", &text[..800]) } else { text }
}
