//! 看板用电统计的真机验证：打印实时功率合计与每台分项。
//! Usage: cargo run --release --example dashboard_probe

use mijia_desktop::{auth, cloud::Cloud, dashboard, spec::SpecRepository};

#[tokio::main]
async fn main() {
    let credentials = auth::load().expect("load credentials").expect("no saved session");
    let cloud = Cloud::new(credentials).expect("cloud");
    let specs = SpecRepository::new().expect("specs");
    for home in cloud.homes().await.unwrap_or_default() {
        let devices = match cloud.home_devices(&home).await {
            Ok(list) => list,
            Err(err) => {
                println!("home {} error: {:?}", home.id, err);
                continue;
            }
        };
        let history = match dashboard::load(&cloud, &specs, &devices, &home.id, 168, None).await {
            Ok(history) => history,
            Err(err) => {
                println!("home {} dashboard error: {:?}", home.id, err);
                continue;
            }
        };
        println!(
            "\nhome={} energyPower={:?} today={:?} month={:?} days={}",
            home.name,
            history.energy_power,
            history.energy_today,
            history.energy_month,
            history.energy_days.len()
        );
        for entry in &history.energy {
            println!(
                "  {} model={} power={:?} today={:?} month={:?}",
                entry.name, entry.model, entry.power, entry.today, entry.month
            );
        }
        println!(
            "  temperature points={} humidity points={} first_t={} last_t={}",
            history.temperature.len(),
            history.humidity.len(),
            history.temperature.first().map(|s| s.value).unwrap_or(f64::NAN),
            history.temperature.last().map(|s| s.value).unwrap_or(f64::NAN)
        );
        for sample in &history.energy_days {
            println!("  day {} -> {} kWh", sample.at, sample.value);
        }
        if !history.warnings.is_empty() {
            println!("  warnings={:?}", history.warnings);
        }
    }
}
