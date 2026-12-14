//! 摄像头看家助手报警气泡通知（Windows）。
//!
//! 不用 tauri-plugin-notification 的点击回传：它的 Windows 实现（notify-rust 的
//! `wait_for_response`）只收一个事件就关闭通道，而气泡 5~7 秒过期时系统先发一个
//! `Dismissed`，通道就此关掉——用户之后再从通知中心点那条通知，点击信号没人接收，
//! 于是「点了没反应」。这里自己发 toast，把点击回调挂在通知上：点正文或点其中的
//! 「查看录像」按钮，都会 emit 事件给前端，横幅还在屏幕上是点、收进通知中心后再点
//! 都走同一条路径。

use serde_json::json;
use tauri::{AppHandle, Emitter};

/// 前端监听的点击回传事件名。载荷是 did / date / eventId。
const CLICK_EVENT: &str = "camera-alert-click";

/// 弹一条摄像头报警气泡。点击通知或其中的「查看录像」按钮，都会向前端发
/// `camera-alert-click`。非 Windows 平台没有系统气泡，返回不支持。
#[tauri::command]
pub fn camera_alert_notify(
    app: AppHandle,
    title: String,
    body: String,
    did: String,
    date: String,
    event_id: String,
    // 气泡停留时长（秒）：25 用系统的 Long 档（约 25 秒），其余一律 Short 档（约 7 秒）。
    // Windows 原生只有这两档，没有精确的 10 秒，所以前端给 7/25 让用户自己选。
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
        let date_click = date.clone();
        let event_click = event_id.clone();
        let click_app = app.clone();

        let toast = Toast::new(&app_id)
            .title(&title)
            .text1(&body)
            .duration(duration)
            .add_button("查看录像", "view")
            .on_activated(move |action| {
                // 点正文（action 为空）或点「查看录像」按钮都算数：气泡是报警入口，
                // 用户点它就是想看那段录像。别的 action 一律忽略。
                if action.as_deref().is_some_and(|value| value != "view") {
                    return Ok(());
                }
                let _ = click_app.emit(
                    CLICK_EVENT,
                    json!({"did": did_click, "date": date_click, "eventId": event_click}),
                );
                Ok(())
            });

        toast.show().map_err(|error| format!("{error:?}"))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, title, body, did, date, event_id, duration);
        Err("桌面气泡通知仅支持 Windows".into())
    }
}
