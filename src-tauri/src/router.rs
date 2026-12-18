//! Read-only network status for the verified router model.
use crate::{
    cloud::Cloud,
    error::{AppError, Result},
    models::{epoch_secs, Device},
};
use serde::Serialize;
use serde_json::{json, Value};
pub const MODEL: &str = "xiaomi.router.rn02";
/// Every Mi Home router publishes the same read-only status endpoints, so the
/// variant after `router.` does not decide support. The response still has to
/// carry the account's own gateway id before any value reaches the UI.
pub fn is_router_model(model: &str) -> bool {
    let mut parts = model.split('.');
    matches!(
        (parts.next(), parts.next(), parts.next(), parts.next()),
        (Some(vendor), Some("router"), Some(variant), None)
            if !vendor.is_empty() && !variant.is_empty()
    )
}
pub const INIT: &str = "/appgateway/third/miwifi/app/r/api/xqsystem/init_info";
pub const STATUS: &str = "/appgateway/third/miwifi/app/r/api/misystem/status";
pub const CLIENTS: &str = "/appgateway/third/miwifi/app/s/api/device_list";
pub const ROUTERS: &str = "/appgateway/third/miwifi/app/s/admin/deviceList";
pub(crate) fn is_read_path(path: &str) -> bool {
    [INIT, STATUS, CLIENTS, ROUTERS].contains(&path)
}
pub(crate) fn is_gateway_path(path: &str) -> bool {
    is_read_path(path)
}
pub fn gateway_id(device: &Device) -> Result<&str> {
    if !is_router_model(&device.model) || device.split_route.is_some() {
        return Err(AppError::new(
            "unsupported",
            "此设备不是路由器型号。",
            false,
        ));
    }
    let id = device
        .did
        .strip_prefix("miwifi.")
        .or(device.partner_id.as_deref())
        .filter(|id| !id.is_empty() && id.len() <= 256 && !id.chars().any(char::is_control));
    id.ok_or_else(|| AppError::new("unsupported", "设备未提供路由器的真实网关标识。", false))
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouterClient {
    pub name: Option<String>,
    pub ip: Option<String>,
    pub mac: Option<String>,
    pub online: bool,
    pub signal: Option<i64>,
    pub band: Option<String>,
    pub connection: Option<String>,
    pub company: Option<String>,
    pub model: Option<String>,
    /// The router publishes a product picture per client; only http(s) URLs are
    /// passed through so the page never builds a file or data URL from cloud data.
    pub icon: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouterNode {
    pub name: Option<String>,
    pub hardware: Option<String>,
    pub rom_version: Option<String>,
    pub online: Option<bool>,
    pub redmi: Option<bool>,
    pub mesh: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouterReport {
    pub did: String,
    pub model: String,
    pub fetched_at: u64,
    pub network: String,
    /// 归一化后的外网状态：`ok` 已连接、`down` 确认断网、`unknown` 无足够信息。
    /// 与 `connected` 的区别在于它会把「终端在线 / WAN 有流量」也算作连通。
    pub internet: String,
    pub connected: Option<bool>,
    pub upload_bps: Option<u64>,
    pub download_bps: Option<u64>,
    pub wifi7: Option<bool>,
    pub display_name: Option<String>,
    pub hardware: Option<String>,
    pub rom_version: Option<String>,
    pub redmi: Option<bool>,
    pub support_160m: Option<bool>,
    pub mesh_support: Option<bool>,
    pub country_code: Option<String>,
    pub uptime_sec: Option<u64>,
    pub memory_usage: Option<f64>,
    pub memory_total: Option<String>,
    pub cpu_load: Option<f64>,
    pub cpu_hz: Option<String>,
    pub cpu_core: Option<u64>,
    pub temperature: Option<i64>,
    pub client_count: Option<u64>,
    pub client_total: Option<u64>,
    pub clients: Vec<RouterClient>,
    pub nodes: Vec<RouterNode>,
    pub warnings: Vec<String>,
}
fn integer(v: &Value) -> Option<u64> {
    v.as_u64().filter(|v| *v <= 9_007_199_254_740_991)
}
fn binary(v: &Value) -> Option<bool> {
    v.as_bool().or_else(|| match v.as_u64() {
        Some(0) => Some(false),
        Some(1) => Some(true),
        _ => None,
    })
}
fn text(v: &Value) -> Option<String> {
    v.as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 120 && !s.chars().any(char::is_control))
        .map(str::to_owned)
}
/// Product pictures arrive as absolute URLs. Anything else is dropped rather
/// than handed to the page as a relative or non-http resource.
fn url_text(v: &Value) -> Option<String> {
    v.as_str()
        .map(str::trim)
        .filter(|s| {
            s.len() <= 512
                && !s.chars().any(char::is_control)
                && (s.starts_with("https://") || s.starts_with("http://"))
        })
        .map(str::to_owned)
}
/// 连接设备的接入方式：WiFi 频段（`2.4G WiFi` / `5G WiFi`）或 `有线`。
/// 真机 `wifiprotocol` 常年是空串，可靠来源是 `events[].text` 里的
/// 「2.4GHz接入」/「5GHz接入」/「有线接入」；按事件时间取最新一条，
/// 离线/其它文案一律不标注。网线连接的电视等终端没有 WiFi 频段，
/// 事件里认不出来时再看 `connectionType` 是否标明有线。
fn wifi_band(device: &Value) -> Option<String> {
    let is_wired = |label: &str| {
        let lower = label.to_ascii_lowercase();
        label.contains("有线")
            || label.contains("网线")
            || label.contains("以太")
            || lower.contains("ethernet")
            || lower.contains("wired")
    };
    let from_events = device["events"].as_array().map(|events| {
        events
            .iter()
            .filter_map(|event| {
                let label = event["text"].as_str()?;
                if label.contains("2.4GHz") {
                    Some((event["originatedTime"].as_u64().unwrap_or(0), "2.4G WiFi"))
                } else if label.contains("5GHz") {
                    Some((event["originatedTime"].as_u64().unwrap_or(0), "5G WiFi"))
                } else if is_wired(label) {
                    Some((event["originatedTime"].as_u64().unwrap_or(0), "有线"))
                } else {
                    None
                }
            })
            .max_by_key(|(time, _)| *time)
            .map(|(_, band)| band.to_owned())
    }).flatten();
    if from_events.is_some() {
        return from_events;
    }
    if let Some(kind) = text(&device["connectionType"]) {
        let lower = kind.to_ascii_lowercase();
        if is_wired(&kind) || matches!(lower.as_str(), "lan" | "cable") {
            return Some("有线".to_owned());
        }
    }
    text(&device["wifiprotocol"]).map(|raw| {
        let lower = raw.to_ascii_lowercase();
        if is_wired(&raw) || matches!(lower.as_str(), "lan" | "ethernet") {
            "有线".to_owned()
        } else {
            raw
        }
    })
}
/// The router's `device_list` mixes connected and stale clients in one array,
/// which is why the phone app shows 10 while counting the array gives 19.
/// Keep the whole list for display and let the caller decide what to count.
fn decode_clients(value: &Value) -> Vec<RouterClient> {
    value["devices"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .take(64)
        .map(|d| RouterClient {
            name: text(&d["name"]).or_else(|| text(&d["originName"])),
            ip: text(&d["ip"]),
            mac: text(&d["mac"]),
            online: binary(&d["online"]).unwrap_or(false),
            signal: d["signal"].as_i64(),
            band: wifi_band(d),
            connection: text(&d["connectionType"]),
            company: text(&d["company"]),
            model: text(&d["model"]),
            icon: url_text(&d["iconUrl"])
                .or_else(|| url_text(&d["bigIconUrl"]))
                .or_else(|| url_text(&d["icon"]))
                .or_else(|| url_text(&d["bigIcon"]))
                .or_else(|| url_text(&d["logoUrl"])),
        })
        .collect()
}
fn number(v: &Value) -> Option<f64> {
    let value = match v {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse::<f64>().ok()?,
        _ => return None,
    };
    value.is_finite().then_some(value)
}
fn ratio(v: &Value) -> Option<f64> {
    number(v).filter(|v| (0.0..=1.0).contains(v))
}
fn seconds(v: &Value) -> Option<u64> {
    number(v).filter(|v| *v >= 0.0 && *v < 1.0e12).map(|v| v as u64)
}
fn success(value: &Value) -> Result<()> {
    let code = value["code"]
        .as_i64()
        .or_else(|| value["code"].as_str()?.parse().ok())
        .ok_or_else(AppError::protocol)?;
    if code == 0 {
        Ok(())
    } else {
        Err(AppError::new(
            "routerGateway",
            format!("路由器读取失败（代码 {code}）。"),
            false,
        ))
    }
}
fn accept(result: Result<Value>, label: &str, warnings: &mut Vec<String>) -> Result<Option<Value>> {
    match result.and_then(|value| {
        success(&value)?;
        Ok(value)
    }) {
        Ok(value) => Ok(Some(value)),
        Err(e) if e.kind == "authExpired" => Err(e),
        Err(e) => {
            warnings.push(format!("{label}暂不可用：{}", e.message));
            Ok(None)
        }
    }
}
/// Optional enrichment: a gateway that does not publish runtime details for
/// this model simply hides those rows instead of warning on every poll.
fn accept_optional(result: Result<Value>) -> Result<Option<Value>> {
    match result.and_then(|value| {
        success(&value)?;
        Ok(value)
    }) {
        Ok(value) => Ok(Some(value)),
        Err(e) if e.kind == "authExpired" => Err(e),
        Err(_) => Ok(None),
    }
}

/// WAN 速率只需要 device_list 这一个接口，首页每秒级刷新不必拉全量状态。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rates {
    pub did: String,
    pub fetched_at: u64,
    pub upload_bps: Option<u64>,
    pub download_bps: Option<u64>,
}
pub async fn rates(cloud: &Cloud, device: &Device) -> Result<Rates> {
    let id = gateway_id(device)?;
    if !device.online {
        return Err(AppError::new("offline", "路由器已离线。", false));
    }
    let traffic = cloud
        .request_router_read(
            CLIENTS,
            json!({"method":"GET","params":{"deviceId":id,"routerID":id,"locale":"zh_CN","v":"2","refresh":"1"}}),
            &device.model,
        )
        .await?;
    success(&traffic)?;
    let upload_bps = integer(&traffic["wanTX"]);
    let download_bps = integer(&traffic["wanRX"]);
    if upload_bps.is_none() && download_bps.is_none() {
        return Err(AppError::new(
            "routerGateway",
            "路由器暂未上报实时速率。",
            true,
        ));
    }
    Ok(Rates {
        did: device.did.clone(),
        fetched_at: epoch_secs(),
        upload_bps,
        download_bps,
    })
}

pub async fn load(cloud: &Cloud, device: &Device) -> Result<RouterReport> {
    let id = gateway_id(device)?;
    if !device.online {
        return Err(AppError::new("offline", "路由器已离线。", false));
    }
    let (init,status,routers,traffic)=tokio::join!(
  cloud.request_router_read(INIT,json!({"method":"POST","params":{"deviceId":id}}),&device.model),
  cloud.request_router_read(STATUS,json!({"method":"GET","params":{"deviceId":id}}),&device.model),
  cloud.request_router_read(ROUTERS,json!({"method":"GET","params":{"deviceId":id}}),&device.model),
  cloud.request_router_read(CLIENTS,json!({"method":"GET","params":{"deviceId":id,"routerID":id,"locale":"zh_CN","v":"2","refresh":"1"}}),&device.model)
 );
    // These endpoints supply only aggregate status. Per-client details are
    // neither decoded nor returned to the UI, and no Wi-Fi/password/tool
    // requests run.
    decode(device, id, init, status, routers, traffic)
}
fn nodes(value: &Value, skip: Option<&str>) -> Vec<RouterNode> {
    let rows = value["mesh_nodes"]
        .as_array()
        .or_else(|| value["deviceList"].as_array())
        .map(Vec::as_slice)
        .unwrap_or_default();
    rows.iter()
        .filter(|row| skip.is_none() || row["id"].as_str() != skip)
        .filter_map(|row| {
            let name = text(&row["name"])
                .or_else(|| text(&row["displayName"]))
                .or_else(|| text(&row["routername"]));
            let hardware = text(&row["hardware"]);
            let rom_version = text(&row["romversion"]).or_else(|| text(&row["romVersion"]));
            let online = binary(&row["online"]);
            let redmi = binary(&row["isRedmi"]);
            let mesh = binary(&row["isMesh"]).or_else(|| binary(&row["child_router"]));
            if name.is_none() && hardware.is_none() && rom_version.is_none() {
                return None;
            }
            Some(RouterNode {
                name,
                hardware,
                rom_version,
                online,
                redmi,
                mesh,
            })
        })
        .take(16)
        .collect()
}
fn decode(
    device: &Device,
    id: &str,
    init: Result<Value>,
    status: Result<Value>,
    routers: Result<Value>,
    traffic: Result<Value>,
) -> Result<RouterReport> {
    let mut warnings = vec![];
    let init = accept(init, "网络状态", &mut warnings)?.filter(|v| {
        let matches = v["routerId"].as_str() == Some(id);
        if !matches {
            warnings.push("网络状态的路由器标识不匹配，已忽略。".into());
        }
        matches
    });
    let status = accept_optional(status)?;
    let routers = accept(routers, "路由器信息", &mut warnings)?;
    let router = routers
        .as_ref()
        .and_then(|v| v["deviceList"].as_array())
        .and_then(|v| v.iter().find(|r| r["id"].as_str() == Some(id)));
    let traffic = accept(traffic, "网络速度", &mut warnings)?;
    let clients = traffic.as_ref().map(decode_clients).unwrap_or_default();
    // 在线数要数「列表里 online 为真的终端」，不能数数组长度，也不能信
    // status.count.online：
    //   * 数组里混着历史终端（实测 26 条中 13 条在线），数长度会把离线设备算进来；
    //   * 这个固件（Redmi AX5 / 平台 R3P，2.16.29）的 count.online 恒为 0，
    //     手机 App 显示 9 台时它照样返回 0，完全不能当数据源。
    // 实测设备列表的在线条数与手机 App 逐台对得上，所以以列表为准，
    // 只有列表整体缺失时才退回云端计数。
    let listed = traffic.as_ref().filter(|v| v["devices"].is_array());
    let client_count = match listed {
        Some(_) => Some(clients.iter().filter(|c| c.online).count() as u64),
        None => status
            .as_ref()
            .and_then(|v| v["count"]["online"].as_u64()),
    };
    // 总数同样以列表条数为准，保证「N 台 / 共 M 台」和下面的连接设备列表一致。
    let client_total = match listed {
        Some(_) => Some(clients.len() as u64),
        None => status.as_ref().and_then(|v| v["count"]["all"].as_u64()),
    };
    // init.connect 只代表 WAN 口的拨号结果，接在上游路由下面的二级路由、中继、
    // AP 模式会一直报 0（实测 R3P 2.16.29 上报 connect=0，但终端列表里有 9 台在线，
    // status.wan 也在累计收发字节）。此时说「未连接互联网」就是误报，所以还要看
    // 终端在不在线、WAN 有没有流量：有任意一项就说明这条链路是通的。
    let wan_active = status
        .as_ref()
        .and_then(|v| v.get("wan"))
        .map(|wan| {
            ["download", "upload", "downspeed", "upspeed"]
                .iter()
                .any(|key| number(&wan[key]).is_some_and(|value| value > 0.0))
        })
        .unwrap_or(false);
    let has_terminal = client_count.is_some_and(|count| count > 0);
    let internet = match init.as_ref().and_then(|v| binary(&v["connect"])) {
        Some(true) => "ok",
        Some(false) if wan_active || has_terminal => "ok",
        Some(false) => "down",
        None if wan_active => "ok",
        None => "unknown",
    };
    Ok(RouterReport {
        did: device.did.clone(),
        model: device.model.clone(),
        fetched_at: epoch_secs(),
        network: if init.is_some() { "ok" } else { "unknown" }.into(),
        internet: internet.into(),
        connected: init.as_ref().and_then(|v| binary(&v["connect"])),
        upload_bps: traffic.as_ref().and_then(|v| integer(&v["wanTX"])),
        download_bps: traffic.as_ref().and_then(|v| integer(&v["wanRX"])),
        wifi7: router.and_then(|v| binary(&v["capabilities"]["Wi-Fi_7"])),
        display_name: init.as_ref().and_then(|v| text(&v["displayName"])),
        hardware: init
            .as_ref()
            .and_then(|v| text(&v["hardware"]))
            .or_else(|| router.and_then(|v| text(&v["hardware"]))),
        rom_version: init
            .as_ref()
            .and_then(|v| text(&v["romversion"]).or_else(|| text(&v["romVersion"])))
            .or_else(|| router.and_then(|v| text(&v["romVersion"]))),
        redmi: init.as_ref().and_then(|v| binary(&v["isRedmi"])),
        support_160m: init.as_ref().and_then(|v| binary(&v["support160M"])),
        mesh_support: init.as_ref().and_then(|v| binary(&v["isSupportMesh"])),
        country_code: init.as_ref().and_then(|v| text(&v["countrycode"])),
        uptime_sec: status
            .as_ref()
            .and_then(|v| seconds(&v["upTime"]).or_else(|| seconds(&v["uptime"]))),
        memory_usage: status
            .as_ref()
            .and_then(|v| ratio(&v["mem"]["usage"]).or_else(|| ratio(&v["memory"]["usage"]))),
        memory_total: status
            .as_ref()
            .and_then(|v| text(&v["mem"]["total"]).or_else(|| text(&v["memory"]["total"]))),
        cpu_load: status.as_ref().and_then(|v| ratio(&v["cpu"]["load"])),
        cpu_hz: status.as_ref().and_then(|v| text(&v["cpu"]["hz"])),
        cpu_core: status.as_ref().and_then(|v| v["cpu"]["core"].as_u64()),
        temperature: status
            .as_ref()
            .and_then(|v| number(&v["temperature"]))
            .filter(|v| *v > 0.0 && *v < 200.0)
            .map(|v| v as i64),
        client_count,
        client_total,
        clients,
        nodes: init
            .as_ref()
            .map(|v| nodes(v, None))
            .filter(|n| !n.is_empty())
            .or_else(|| routers.as_ref().map(|v| nodes(v, Some(id))))
            .unwrap_or_default(),
        warnings,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    fn device() -> Device {
        serde_json::from_value(json!({"did":"miwifi.fixture","model":MODEL,"online":true,"name":"router","roomId":"r","roomName":"r"})).unwrap()
    }
    fn init() -> Result<Value> {
        Ok(json!({"code":0,"routerId":"fixture"}))
    }
    fn routers() -> Result<Value> {
        Ok(json!({"code":0,"deviceList":[{"id":"fixture","capabilities":{"Wi-Fi_7":1}}]}))
    }
    fn status() -> Result<Value> {
        Ok(json!({"code":0,"upTime":"86400.5","mem":{"usage":0.38,"total":"512 M"},"cpu":{"load":0.126,"core":4,"hz":"1.2GHz"},"temperature":57,"count":{"online":7,"all":9}}))
    }
    #[test]
    fn reports_network_and_aggregate_rates_and_only_http_client_icons() {
        let report=decode(&device(),"fixture",init(),status(),routers(),Ok(json!({"code":0,"wanTX":0,"wanRX":2510000,"devices":[{"name":"热水器","mac":"AA:BB:CC:DD:EE:FF","online":1,"password":"private"}]}))).unwrap();
        assert_eq!(report.network, "ok");
        assert_eq!(report.upload_bps, Some(0));
        assert_eq!(report.download_bps, Some(2510000));
        assert_eq!(report.wifi7, Some(true));
        // 在线数以列表里 online 为真的终端为准；数组长度不能当在线数。
        assert_eq!(report.client_count, Some(1));
        assert_eq!(report.client_total, Some(1));
        assert_eq!(report.clients.len(), 1);
        assert_eq!(report.clients[0].name.as_deref(), Some("热水器"));
        let value = serde_json::to_value(report).unwrap();
        assert!(!value.to_string().contains("private"));
    }
    #[test]
    fn a_second_hop_router_reporting_connect_zero_is_not_called_offline() {
        // 实测 R3P（2.16.29）接在上游路由下面：init.connect=0，但终端列表里有
        // 9 台在线、WAN 也在累计字节。这种情况绝不能显示「未连接互联网」。
        let init = Ok(json!({"code":0,"routerId":"fixture","connect":0,"hardware":"R3P"}));
        let wan_status = Ok(json!({"code":0,"count":{"all":19,"online":0},
            "wan":{"devname":"eth1","download":"17083","upload":"7563","downspeed":"0","upspeed":"0"}}));
        let traffic = Ok(json!({"code":0,"wanTX":0,"wanRX":0,"devices":[
            {"name":"米家洗衣机","online":1},{"name":"床头灯","online":1},{"name":"小度","online":1}
        ]}));
        let r = decode(&device(),"fixture",init,wan_status,routers(),traffic).unwrap();
        assert_eq!(r.connected, Some(false), "原始字段照旧透出，方便排查");
        assert_eq!(r.internet, "ok");
        assert_eq!(r.client_count, Some(3));
    }
    #[test]
    fn only_without_dialup_terminals_or_wan_traffic_is_the_internet_really_down() {
        let init = Ok(json!({"code":0,"routerId":"fixture","connect":0}));
        let idle = Ok(json!({"code":0,"count":{"all":4,"online":0},
            "wan":{"devname":"nil","download":"0","upload":"0","downspeed":"0","upspeed":"0"}}));
        let none = Ok(json!({"code":0,"devices":[]}));
        let r = decode(&device(),"fixture",init,idle,routers(),none).unwrap();
        assert_eq!(r.internet, "down");
    }
    #[test]
    fn connect_one_is_online_and_missing_status_stays_unknown() {
        let up = decode(
            &device(),
            "fixture",
            Ok(json!({"code":0,"routerId":"fixture","connect":1})),
            status(),
            routers(),
            Ok(json!({"code":0,"devices":[]})),
        )
        .unwrap();
        assert_eq!(up.internet, "ok");
        let unknown = decode(
            &device(),
            "fixture",
            Err(AppError::new("cloud", "down", true)),
            Err(AppError::new("cloud", "down", true)),
            routers(),
            Err(AppError::new("cloud", "down", true)),
        )
        .unwrap();
        assert_eq!(unknown.internet, "unknown");
    }
    #[test]
    fn offline_clients_are_listed_but_never_counted_as_online() {
        let traffic = Ok(json!({"code":0,"wanTX":1,"wanRX":2,"devices":[
            {"name":"海尔热水器","mac":"AA:00:00:00:00:01","ip":"192.168.31.161","online":1,
             "iconUrl":"https://cdn.example/x.png","company":"haier","model":"haier.waterheater.x","wifiprotocol":"2.4G","signal":-46},
            {"name":"iPhone","mac":"AA:00:00:00:00:02","online":0,"iconUrl":"javascript:alert(1)"},
            {"name":"","mac":"AA:00:00:00:00:03","online":1}
        ]}));
        let r = decode(&device(),"fixture",init(),status(),routers(),traffic).unwrap();
        assert_eq!(r.client_count, Some(2));
        assert_eq!(r.client_total, Some(3));
        assert_eq!(r.clients.len(), 3);
        assert_eq!(r.clients[0].ip.as_deref(), Some("192.168.31.161"));
        assert_eq!(r.clients[0].band.as_deref(), Some("2.4G"));
        assert_eq!(r.clients[0].signal, Some(-46));
        assert_eq!(r.clients[0].icon.as_deref(), Some("https://cdn.example/x.png"));
        assert!(!r.clients[1].online);
        assert!(r.clients[1].icon.is_none(), "非 http(s) 的图标地址必须丢弃");
        assert!(r.clients[2].name.is_none());
    }
    #[test]
    fn wifi_band_comes_from_events_and_falls_back_to_wifiprotocol() {
        // 真机 wifiprotocol 常年为空，频段在 events[].text（2.4GHz接入/5GHz接入）。
        let clients = decode_clients(&json!({"devices":[
            {"name":"2g","online":1,"wifiprotocol":"",
             "events":[{"text":"2.4GHz接入","originatedTime":100}]},
            {"name":"5g","online":1,"wifiprotocol":"",
             "events":[{"text":"2.4GHz接入","originatedTime":100},{"text":"5GHz接入","originatedTime":200}]},
            {"name":"offline","online":0,"wifiprotocol":"","events":[{"text":"离线","originatedTime":300}]},
            {"name":"legacy","online":1,"wifiprotocol":"2.4G","events":[]}
        ]}));
        assert_eq!(clients[0].band.as_deref(), Some("2.4G WiFi"));
        assert_eq!(clients[1].band.as_deref(), Some("5G WiFi"), "取时间最新的接入事件");
        assert_eq!(clients[2].band, None, "离线文案不标注频段");
        assert_eq!(clients[3].band.as_deref(), Some("2.4G"), "无 events 时兼容旧 wifiprotocol");
    }
    #[test]
    fn wired_clients_are_labelled_wired_not_wifi() {
        let clients = decode_clients(&json!({"devices":[
            {"name":"电视","online":1,"wifiprotocol":"","connectionType":"ethernet","signal":0},
            {"name":"机顶盒","online":1,"wifiprotocol":"","events":[{"text":"有线接入","originatedTime":50}]},
            {"name":"旧固件电视","online":1,"wifiprotocol":"有线","connectionType":""},
            {"name":"Switch","online":1,"connectionType":"lan"}
        ]}));
        assert_eq!(clients[0].band.as_deref(), Some("有线"));
        assert_eq!(clients[1].band.as_deref(), Some("有线"), "事件里的有线接入也要认");
        assert_eq!(clients[2].band.as_deref(), Some("有线"), "wireless 字段写着有线的老数据");
        assert_eq!(clients[3].band.as_deref(), Some("有线"));
    }
    #[test]
    fn zero_count_online_must_not_hide_the_terminals_that_are_actually_up() {
        // Redmi AX5 / platform R3P（2.16.29）的 status.count.online 恒为 0，
        // 手机 App 显示 9 台时它照样返回 0；在线数只能从列表里数出来。
        let traffic = Ok(json!({"code":0,"wanTX":0,"wanRX":0,"devices":[
            {"name":"米家洗衣机","online":1},
            {"name":"床头灯","online":1},
            {"name":"二楼摄像头","online":1},
            {"name":"强劲风1.5匹","online":1},
            {"name":"看娃小蚁摄像机","online":1},
            {"name":"室外双头摄像机","online":1},
            {"name":"海尔热水器","online":1},
            {"name":"小度","online":1},
            {"name":"小米净水器","online":1},
            {"name":"老婆 iPhone","online":0},
            {"name":"我的电视","online":0}
        ]}));
        let zero = Ok(json!({"code":0,"upTime":"1771.66","count":{"all":47,"online":0}}));
        let r = decode(&device(),"fixture",init(),zero,routers(),traffic).unwrap();
        assert_eq!(r.client_count, Some(9));
        assert_eq!(r.client_total, Some(11));
    }
    #[test]
    fn without_router_status_the_online_clients_are_counted_directly() {
        let traffic = Ok(json!({"code":0,"wanTX":1,"wanRX":2,"devices":[
            {"online":1},{"online":1},{"online":0}
        ]}));
        let r = decode(&device(),"fixture",init(),Err(AppError::new("cloud","down",true)),routers(),traffic).unwrap();
        assert_eq!(r.client_count, Some(2));
        assert_eq!(r.client_total, Some(3));
    }
    #[test]
    fn hardware_firmware_and_runtime_details_come_from_the_gateway() {
        let init = Ok(json!({
            "code":0,"routerId":"fixture","hardware":"RD08","romversion":"1.1.26",
            "displayName":"Xiaomi路由器BE6500 Pro","isRedmi":0,"isSupportMesh":1,
            "support160M":1,"countrycode":"CN","connect":1,
            "mesh_nodes":[{"name":"书房节点","hardware":"RD03","romversion":"1.0.98","online":1,"isMesh":1}]
        }));
        let r = decode(&device(), "fixture", init, status(), routers(), Ok(json!({"code":0,"wanTX":12,"wanRX":34})))
            .unwrap();
        assert_eq!(r.display_name.as_deref(), Some("Xiaomi路由器BE6500 Pro"));
        assert_eq!(r.hardware.as_deref(), Some("RD08"));
        assert_eq!(r.rom_version.as_deref(), Some("1.1.26"));
        assert_eq!(r.support_160m, Some(true));
        assert_eq!(r.mesh_support, Some(true));
        assert_eq!(r.connected, Some(true));
        assert_eq!(r.country_code.as_deref(), Some("CN"));
        assert_eq!(r.uptime_sec, Some(86400));
        assert_eq!(r.memory_total.as_deref(), Some("512 M"));
        assert!((r.memory_usage.unwrap() - 0.38).abs() < 1e-9);
        assert_eq!(r.cpu_core, Some(4));
        assert_eq!(r.temperature, Some(57));
        assert_eq!(r.client_count, Some(7));
        assert_eq!(r.nodes.len(), 1);
        assert_eq!(r.nodes[0].name.as_deref(), Some("书房节点"));
        assert_eq!(r.nodes[0].online, Some(true));
    }
    #[test]
    fn unavailable_or_wrong_identity_never_looks_like_a_healthy_connection() {
        let r = decode(
            &device(),
            "fixture",
            Ok(json!({"code":0,"routerId":"other"})),
            status(),
            routers(),
            Ok(json!({"code":0})),
        )
        .unwrap();
        assert_eq!(r.network, "unknown");
        assert_eq!(r.download_bps, None);
        assert!(!r.warnings.is_empty());
        let r = decode(
            &device(),
            "fixture",
            init(),
            status(),
            routers(),
            Err(AppError::new("network", "offline", true)),
        )
        .unwrap();
        assert_eq!(r.network, "ok");
        assert_eq!(r.upload_bps, None);
        assert_eq!(r.download_bps, None);
    }
    #[test]
    fn expired_authentication_and_invalid_rates_are_not_hidden() {
        assert!(decode(
            &device(),
            "fixture",
            Err(AppError::auth()),
            status(),
            routers(),
            Ok(json!({"code":0}))
        )
        .is_err());
        let r = decode(
            &device(),
            "fixture",
            init(),
            status(),
            routers(),
            Ok(json!({"code":0,"wanTX":-1,"wanRX":"unknown"})),
        )
        .unwrap();
        assert_eq!(r.upload_bps, None);
        assert_eq!(r.download_bps, None);
    }
    #[test]
    fn a_failing_runtime_probe_degrades_to_the_network_card_only() {
        let r = decode(
            &device(),
            "fixture",
            init(),
            Err(AppError::new("routerGateway", "not found", false)),
            routers(),
            Ok(json!({"code":0,"wanTX":1,"wanRX":2})),
        )
        .unwrap();
        assert_eq!(r.network, "ok");
        assert_eq!(r.uptime_sec, None);
        assert_eq!(r.memory_usage, None);
        assert_eq!(r.temperature, None);
        assert_eq!(r.upload_bps, Some(1));
        assert!(r.warnings.is_empty());
        assert!(decode(
            &device(),
            "fixture",
            init(),
            Err(AppError::auth()),
            routers(),
            Ok(json!({"code":0}))
        )
        .is_err());
    }
    #[test]
    fn only_the_status_read_paths_are_allowed() {
        for path in [INIT, STATUS, CLIENTS, ROUTERS] {
            assert!(is_read_path(path));
        }
        for path in [
            "/appgateway/third/miwifi/app/r/api/xqnetwork/wifi_detail_all",
            "/appgateway/third/miwifi/app/r/api/xqnetwork/start_wifi_eno",
            "/appgateway/third/miwifi/app/s/api/set_device_nickname",
            "/appgateway/third/miwifi/app/r/api/misystem/set_channel",
            "/appgateway/third/miwifi/app/r/api/misystem/reboot",
        ] {
            assert!(!is_gateway_path(path));
        }
    }
    #[test]
    fn authenticated_gateway_identity_is_required() {
        assert_eq!(gateway_id(&device()).unwrap(), "fixture");
        let mut d = device();
        d.did = "unknown".into();
        assert!(gateway_id(&d).is_err());
        d.partner_id = Some("private-gateway".into());
        assert_eq!(gateway_id(&d).unwrap(), "private-gateway");
        assert!(!serde_json::to_string(&d)
            .unwrap()
            .contains("private-gateway"));
    }

    #[test]
    fn any_router_variant_uses_the_same_read_only_status_endpoints() {
        for model in ["xiaomi.router.r3p", "xiaomi.router.ra74", "redmi.router.ax5"] {
            assert!(is_router_model(model));
        }
        for model in [
            "xiaomi.router",
            "xiaomi.router.r3p.extra",
            "xiaomi.waterpuri.lx5",
            "",
        ] {
            assert!(!is_router_model(model));
        }
        let mut d = device();
        d.model = "xiaomi.router.r3p".into();
        assert_eq!(gateway_id(&d).unwrap(), "fixture");
        d.model = "xiaomi.waterpuri.lx5".into();
        assert!(gateway_id(&d).is_err());
    }

}
