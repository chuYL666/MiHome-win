//! 洗衣机 / 电饭锅这类家电工作完成时的系统气泡通知（Windows）。
//!
//! 和摄像头报警气泡一样自己发 toast 并挂点击回调：横幅还挂在右下角时点、或收进
//! 通知中心后再点，都会向前端 emit `appliance-alert-click`，由前端打开这台设备。

use serde_json::json;
use tauri::{AppHandle, Emitter};

const CLICK_EVENT: &str = "appliance-alert-click";

/// 弹一条家电完成气泡。点击通知或「查看设备」按钮都会回传 did。
#[tauri::command]
pub fn appliance_alert_notify(
    app: AppHandle,
    title: String,
    body: String,
    did: String,
    // 气泡停留时长（秒）：和摄像头气泡共用同一个 7/25 秒偏好。
    duration: u32,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        use tauri_winrt_notification::{Duration, Toast};

        let duration = if duration >= 25 {
            Duration::Long
        } else {
            Duration::Short
        };
        let app_id = app.config().identifier.clone();
        let did_click = did.clone();
        let click_app = app.clone();

        let toast = Toast::new(&app_id)
            .title(&title)
            .text1(&body)
            .duration(duration)
            .add_button("查看设备", "view")
            .on_activated(move |action| {
                if action.as_deref().is_some_and(|value| value != "view") {
                    return Ok(());
                }
                let _ = click_app.emit(CLICK_EVENT, json!({"did": did_click}));
                Ok(())
            });

        toast.show().map_err(|error| format!("{error:?}"))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, title, body, did, duration);
        Err("桌面气泡通知仅支持 Windows".into())
    }
}
