//! 桌面小组件面板窗口。
//!
//! 托盘里点「桌面小组件」时，主界面不该先闪一下再弹面板。这里给面板单独开一个
//! 小窗口：它直接用后端已有的固定/取消命令干活，不依赖主窗口是否显示，所以从
//! 托盘点进来是一条近路，关掉再开也不用重新载入整个首页。
use crate::error::Result;
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "widgets-gallery";
/// 逻辑尺寸：够放下三类组件和底部提示，又不至于占掉半个屏幕。
const WIDTH: f64 = 480.0;
const HEIGHT: f64 = 660.0;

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

fn build(app: &AppHandle) -> Result<WebviewWindow> {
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
        .build()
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
pub fn open(app: &AppHandle) -> Result<()> {
    let window = match self::window(app) {
        Some(window) => window,
        None => build(app)?,
    };
    place(app, &window);
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}
