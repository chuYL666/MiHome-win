//! 托盘右键菜单：自绘成气泡浮层。
//!
//! 原生菜单在 Win11 上只是一张系统灰白列表，圆角、阴影、配色全都跟不了应用主题。
//! 这里用一个无边框透明窗口画一张圆角气泡卡片，位置贴着托盘图标，
//! 失焦（点到别处）就收起，交互和系统菜单保持一致。
use crate::error::Result;
use tauri::{Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "tray-menu";
/// 逻辑尺寸；实际像素按窗口缩放换算。高度留一点余量，避免不同中文字体把最后一项顶出边界。
const WIDTH: f64 = 236.0;
const HEIGHT: f64 = 332.0;
/// 气泡与托盘图标的间距。
const GAP: f64 = 10.0;

fn window(app: &tauri::AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LABEL)
}

pub fn hide(app: &tauri::AppHandle) {
    if let Some(window) = window(app) {
        let _ = window.hide();
    }
}

fn build(app: &tauri::AppHandle) -> Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("tray.html".into()))
        .title("MiHome-win")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(true)
        .visible(false)
        .build()
        .map_err(crate::app_settings::storage)?;
    // 点到窗口以外就收起：和系统菜单的失焦行为一致。
    let handle = window.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Focused(false)) {
            let _ = handle.hide();
        }
    });
    Ok(window)
}

/// 在托盘图标上方弹出气泡。`point` 是托盘点击处的物理坐标。
pub fn popup(app: &tauri::AppHandle, point: (f64, f64)) -> Result<()> {
    let window = match window(app) {
        Some(window) => window,
        None => build(app)?,
    };
    // 再点一次右键就收起：焦点没抢到时也能关掉。
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
        return Ok(());
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let width = WIDTH * scale;
    let height = HEIGHT * scale;
    let (x, y) = point;
    let mut left = x - width + 28.0 * scale;
    let mut top = y - height - GAP * scale;
    if let Ok(Some(monitor)) = app.monitor_from_point(x, y) {
        let area = monitor.work_area();
        let area_left = f64::from(area.position.x);
        let area_top = f64::from(area.position.y);
        let area_right = area_left + f64::from(area.size.width);
        let area_bottom = area_top + f64::from(area.size.height);
        left = left.min(area_right - width - GAP * scale).max(area_left + GAP * scale);
        // 任务栏在屏幕顶部时，气泡改为从图标下方展开。
        if top < area_top {
            top = y + GAP * scale;
        }
        top = top.min(area_bottom - height - GAP * scale).max(area_top + GAP * scale);
    }
    let _ = window.set_position(PhysicalPosition::new(left.round() as i32, top.round() as i32));
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
pub fn hide_tray_menu(app: tauri::AppHandle) {
    hide(&app);
}

/// 气泡里的动作全部转给主运行时，菜单窗口自己不碰任何业务状态。
#[tauri::command]
pub fn tray_menu_action(app: tauri::AppHandle, action: String) -> Result<()> {
    hide(&app);
    match action.as_str() {
        "exit" => crate::app_runtime::Runtime::quit(&app),
        "restart" => app.restart(),
        "check-update" => {
            crate::app_runtime::Runtime::show(&app, "open");
            let _ = tauri::Emitter::emit(&app, "app-update-check", ());
        }
        "monitor" | "settings" | "open" => {
            crate::app_runtime::Runtime::show(&app, &action)
        }
        // 面板自己就是一个窗口：不叫醒主界面，省掉一轮启动时间。
        "widgets" => {
            if let Err(error) = crate::widgets_gallery::open(&app) {
                eprintln!("打开桌面小组件面板失败：{error:?}");
            }
        }
        other => {
            return Err(crate::error::AppError::invalid(&format!(
                "未知的托盘操作：{other}"
            )))
        }
    }
    Ok(())
}
