//! 首页问候条的「当前电脑所在地区天气」。
//!
//! 定位只走 IP 粗粒度城市级（不取精确位置），拿到城市与经纬度后向 Open-Meteo 取实时天气。
//! 结果在内存里缓存 30 分钟；任何一步失败都返回 `None`，前端把这一段藏起来，不影响首页。

use serde::Serialize;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// 一条实时天气：城市 + 气温 + 相对湿度 + WMO 天气代码的中文说法。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalWeather {
    pub city: String,
    pub temperature: f64,
    pub humidity: f64,
    pub weather_code: i64,
    pub description: String,
}

const CACHE_TTL: Duration = Duration::from_secs(30 * 60);

fn cache() -> &'static Mutex<Option<(Instant, LocalWeather)>> {
    static CACHE: OnceLock<Mutex<Option<(Instant, LocalWeather)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

struct Location {
    city: String,
    lat: f64,
    lon: f64,
}

fn client() -> Option<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("mijia-desktop")
        .build()
        .ok()
}

/// IP 定位：先试中文城市名，失败再退到 ipwho.is（英文城市名）。
async fn locate(client: &reqwest::Client) -> Option<Location> {
    if let Ok(response) = client
        .get("http://ip-api.com/json/?lang=zh-CN&fields=status,city,lat,lon")
        .send()
        .await
    {
        if let Ok(value) = response.json::<serde_json::Value>().await {
            let ok = value.get("status").and_then(|s| s.as_str()) == Some("success");
            let city = value.get("city").and_then(|c| c.as_str()).unwrap_or("");
            if let (true, Some(lat), Some(lon)) = (
                ok,
                value.get("lat").and_then(|v| v.as_f64()),
                value.get("lon").and_then(|v| v.as_f64()),
            ) {
                if !city.is_empty() {
                    return Some(Location { city: city.to_string(), lat, lon });
                }
            }
        }
    }
    let value = client
        .get("https://ipwho.is/")
        .send()
        .await
        .ok()?
        .json::<serde_json::Value>()
        .await
        .ok()?;
    let city = value.get("city").and_then(|c| c.as_str()).unwrap_or("");
    let lat = value.get("latitude").and_then(|v| v.as_f64())?;
    let lon = value.get("longitude").and_then(|v| v.as_f64())?;
    if city.is_empty() {
        return None;
    }
    Some(Location { city: city.to_string(), lat, lon })
}

/// 实时天气：返回（气温 ℃、相对湿度 %、WMO 天气代码）。
async fn forecast(client: &reqwest::Client, lat: f64, lon: f64) -> Option<(f64, f64, i64)> {
    let url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,relative_humidity_2m,weather_code&timezone=auto"
    );
    let value = client
        .get(&url)
        .send()
        .await
        .ok()?
        .json::<serde_json::Value>()
        .await
        .ok()?;
    let current = value.get("current")?;
    let temperature = current.get("temperature_2m")?.as_f64()?;
    let humidity = current
        .get("relative_humidity_2m")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let code = current
        .get("weather_code")
        .and_then(|v| v.as_i64())
        .unwrap_or(-1);
    Some((temperature, humidity, code))
}

/// WMO 天气代码 → 中文说法。
fn describe(code: i64) -> &'static str {
    match code {
        0 => "晴",
        1 => "大部晴朗",
        2 => "多云",
        3 => "阴",
        45 | 48 => "雾",
        51 | 53 | 55 => "毛毛雨",
        56 | 57 => "冻毛毛雨",
        61 | 63 | 65 => "雨",
        66 | 67 => "冻雨",
        71 | 73 | 75 => "雪",
        77 => "雪粒",
        80 | 81 | 82 => "阵雨",
        85 | 86 => "阵雪",
        95 => "雷阵雨",
        96 | 99 => "雷暴冰雹",
        _ => "未知",
    }
}

/// 读一次本机所在地区的实时天气；缓存未过期直接返回缓存，取不到返回 `None`。
pub async fn local_weather() -> Option<LocalWeather> {
    if let Ok(guard) = cache().lock() {
        if let Some((at, weather)) = guard.as_ref() {
            if at.elapsed() < CACHE_TTL {
                return Some(weather.clone());
            }
        }
    }
    let client = client()?;
    let location = locate(&client).await?;
    let (temperature, humidity, code) = forecast(&client, location.lat, location.lon).await?;
    let weather = LocalWeather {
        city: location.city,
        temperature: (temperature * 10.0).round() / 10.0,
        humidity: humidity.round(),
        weather_code: code,
        description: describe(code).to_string(),
    };
    if let Ok(mut guard) = cache().lock() {
        *guard = Some((Instant::now(), weather.clone()));
    }
    Some(weather)
}
