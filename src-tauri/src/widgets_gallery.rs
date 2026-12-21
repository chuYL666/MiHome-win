//! 桌面小组件面板窗口。
//!
//! 托盘里点「桌面小组件」时，主界面不该先闪一下再弹面板。这里给面板单独开一个
//! 小窗口：它直接用后端已有的固定/取消命令干活，不依赖主窗口是否显示，所以从
//! 托盘点进来是一条近路，关掉再开也不用重新载入整个首页。
//!
//! 建窗方式照抄监控墙（monitor_host）：借主窗口的 webview 回到主线程、并复用同一
//! 个 WebView2 环境去建。直接在 IPC 回调里裸建一个新窗口，等于在协议处理线程上
//! 再拉一个环境/消息泵，Windows 上会把整个进程卡死（1.7.0 从托盘点进去没反应就是
//! 这个原因）。
use crate::error::Result;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "widgets-gallery";
/// 主窗口的 label：建窗要借它的 webview 回主线程。
const OWNER: &str = "main";
/// 逻辑尺寸：够放下三类组件和底部提示，又不至于占掉半个屏幕。
const WIDTH: f64 = 480.0;
const HEIGHT: f64 = 660.0;

/// 同一时刻只允许一次开面板，连点托盘不会叠出多个建窗流程。
static OPENING: AtomicBool = AtomicBool::new(false);

fn log(line: impl AsRef<str>) {
    crate::desktop_widgets::diag::write(format!("gallery {}", line.as_ref()));
}

pub fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LABEL)
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = window(app) {
        let _ = window.hide();
    }
}

/// 面板里的「关闭」「完成」和 Esc 都走这里：收起窗口但保留页面，
/// 下次从托盘进来直接重画，不重新载入。
#[tauri::command]
pub fn hide_widgets_gallery(app: AppHandle) {
    hide(&app);
}

fn builder<'a>(app: &'a AppHandle) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("widgets.html".into()))
        .title("桌面小组件")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(true)
        .focused(true)
        .visible(false)
}

/// 在主线程、主窗口的 WebView2 环境上把面板建出来。
fn build(app: &AppHandle) -> Result<WebviewWindow> {
    let owner = app
        .get_webview_window(OWNER)
        .ok_or_else(|| crate::error::AppError::invalid("主窗口不在，无法打开桌面小组件面板"))?;
    let (send, receive) = std::sync::mpsc::channel();
    let handle = app.clone();
    owner
        .with_webview(move |webview| {
            let built = builder(&handle)
                .with_environment(webview.environment())
                .build();
            let _ = send.send(built);
        })
        .map_err(crate::app_settings::storage)?;
    receive
        .recv()
        .map_err(|_| crate::error::AppError::invalid("桌面小组件面板没有建起来"))?
        .map_err(crate::app_settings::storage)
}

/// 面板贴着眼睛最近的那块屏幕居中：从托盘点出来时，它就在鼠标附近。
fn place(app: &AppHandle, window: &WebviewWindow) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let width = WIDTH * scale;
    let height = HEIGHT * scale;
    let mut left = 0.0;
    let mut top = 0.0;
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|point| app.monitor_from_point(point.x, point.y).ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let area = monitor.work_area();
        let area_left = f64::from(area.position.x);
        let area_top = f64::from(area.position.y);
        let area_right = area_left + f64::from(area.size.width);
        let area_bottom = area_top + f64::from(area.size.height);
        left = area_left + (f64::from(area.size.width) - width) / 2.0;
        top = area_top + (f64::from(area.size.height) - height) / 2.0;
        left = left.min(area_right - width).max(area_left);
        top = top.min(area_bottom - height).max(area_top);
    }
    let _ = window.set_position(PhysicalPosition::new(left.round() as i32, top.round() as i32));
}

/// 打开面板：已经开着就把它端到最前面，不重复建窗口。
///
/// 注意这里必须立刻返回：托盘点击是同步命令，跑在 WebView2 的请求回调栈里，
/// 只有这个回调退出去、主循环重新开始泵消息，新窗口才建得起来。所以真正的
/// 建窗动作丢到后台线程（和监控墙那条 async 命令一样的效果）。
pub fn open(app: &AppHandle) -> Result<()> {
    if OPENING.swap(true, Ordering::AcqRel) {
        log("open ignored: already opening");
        return Ok(());
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        let started = Instant::now();
        match open_now(&handle) {
            Ok(()) => log(format!("open ok in {}ms", started.elapsed().as_millis())),
            Err(error) => log(format!("open failed: {error:?}")),
        }
        OPENING.store(false, Ordering::Release);
    });
    Ok(())
}

fn open_now(app: &AppHandle) -> Result<()> {
    let window = match self::window(app) {
        Some(window) => {
            log("reuse window");
            window
        }
        None => {
            log("build window");
            let window = build(app)?;
            log("window built");
            window
        }
    };
    place(app, &window);
    log("window placed");
    let _ = window.show();
    let _ = window.set_focus();
    log("window shown");
    Ok(())
}
