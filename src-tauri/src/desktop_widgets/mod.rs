//! Desktop presentation owns no credentials or independent device transports.
pub mod grid;
pub(crate) mod diag;
mod hosts;
mod input_regions;
mod motion;

mod platform;
use hosts::{Drag, DragSnapshot, Host, HostFrame};
pub fn wallpaper_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    #[cfg(windows)]
    {
        tauri_plugin_wallpaper::init()
    }
    #[cfg(not(windows))]
    {
        tauri::plugin::Builder::new("desktop-widgets-platform").build()
    }
}
/// Local widget webviews cannot call the main application's broad command set.
fn widget_command_allowed(command: &str) -> bool {
    matches!(
        command,
        "desktop_widget_snapshot"
            | "desktop_widget_control"
            | "desktop_widget_card_control"
            | "desktop_widget_switch_group"
            | "desktop_widget_unpin"
            | "desktop_widget_open"
            | "desktop_widget_gesture"
            | "desktop_widget_raise"
            | "desktop_widget_geometry"
            | "desktop_widget_large_available"
            | "desktop_widget_viewport"
            | "desktop_widget_menu"
            | "desktop_widget_regions"
            | "desktop_widget_switch_data"
            | "desktop_widget_data_refresh"
            | "desktop_widget_switch_monitor"
            | "desktop_widget_monitor_always_on_top"
            | "desktop_widget_monitor_create"
            | "desktop_widget_monitor_read"
            | "desktop_widget_monitor_retry"
            | "desktop_widget_monitor_stop"
            | "desktop_widget_monitor_command"
            | "desktop_widget_monitor_screenshot"
            | "desktop_widget_monitor_detail_open"
            | "desktop_widget_monitor_detail_command"
            | "desktop_widget_monitor_detail_microphone"
            | "desktop_widget_monitor_detail_close"
            | "camera_decode_open"
            | "camera_decode_viewport"
            | "camera_decode_feed"
            | "camera_decode_finish"
            | "camera_decode_ack"
            | "camera_decode_close"
            | "camera_power"
            | "change_camera_power"
            | "camera_auxiliary"
            | "change_camera_auxiliary"
            | "camera_features"
            | "camera_care"
            | "camera_care_thumbnail"
            | "camera_care_video"
            | "camera_care_video_part"
            | "camera_care_video_close"
            | "camera_cloud_save"
            | "desktop_resource_snapshot"
    )
}
pub fn guard(
    handler: impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    move |invoke| {
        if invoke.message.webview_ref().label().starts_with("widget-")
            && !widget_command_allowed(invoke.message.command())
        {
            invoke
                .resolver
                .reject("permissionDenied: device-bound widget command required");
            return true;
        }
        handler(invoke)
    }
}
use crate::{
    error::{AppError, Result},
    home_cards::{HomeCardEntry, HomeCardResult, HomeCardStatus},
    models::Device,
    state::AppState,
    widget_layout::{data_pin_did, data_pin_name, Geometry, Pin, PinKind, Store},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Listener, Manager, WebviewWindow};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub group_intent:Option<crate::home_cards::switch_group::GroupResult>,
    pub control_intent: Option<crate::home_cards::presentation::CardControlResult>,
    pub id: String,
    pub home_id: String,
    pub revision: u64,
    pub device: Option<Device>,
    pub card: Option<HomeCardEntry>,
    pub status: Option<HomeCardStatus>,
    pub presentation: Option<crate::home_cards::presentation::HomeCardPresentation>,
    pub presentation_stale: bool,
    pub pending: Option<String>,
    pub origin: Option<String>,
    pub error: Option<AppError>,
    /// 数据看板组件（温度/湿度/用电/用水）的看板历史快照，含 `kind` 字段；设备卡片为 None。
    pub data: Option<serde_json::Value>,
    /// 监控画面卡片（摄像头实时画面）的目录与代次快照，含 `kind:"monitor"`；其它卡片为 None。
    pub monitor: Option<serde_json::Value>,
    pub geometry: Geometry,
    /// 监控卡片是否开启常显锁定（始终置顶）。
    pub always_on_top: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Support {
    pub supported: bool,
    pub enabled_displays: usize,
    pub reason: Option<String>,
    pub pins: Vec<PinIdentity>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PinIdentity {
    pub id: String,
    pub home_id: String,
    pub kind: PinKind,
    pub did: String,
}
struct CachedDashboard {
    at: Instant,
    history: crate::dashboard::History,
}
/// 账号级监控目录：本家庭 + 共享家庭（含单台共享）的全部可监看摄像头。
struct MonitorAccount {
    catalog: Vec<serde_json::Value>,
    devices: HashMap<String, Device>,
    homes: std::collections::HashSet<String>,
}
/// 把看板历史转成组件快照，并标出这张卡片要展示的指标。
fn data_snapshot(history: &crate::dashboard::History, kind: &str) -> serde_json::Value {
    let mut value = serde_json::to_value(history).unwrap_or_default();
    if let Some(object) = value.as_object_mut() {
        object.insert("kind".into(), serde_json::Value::String(kind.into()));
    }
    value
}
/// 监控卡片快照：代次让卡片能在主窗口刷新家庭后重建会话，目录列出本家庭可切换的摄像头。
fn monitor_snapshot(generation: u64, catalog: Vec<serde_json::Value>) -> serde_json::Value {
    serde_json::json!({"kind": "monitor", "generation": generation, "catalog": catalog})
}
/// 看板历史要查云端统计，和首页看板一样按 2 分钟缓存，不跟着卡片刷新周期反复打云端。
const DASHBOARD_TTL: Duration = Duration::from_secs(120);
struct HomeContext {
    state: Arc<AppState>,
    inventory_at: Instant,
}
struct RefreshFlight<'a> {
    key: String,
    flights: &'a Mutex<std::collections::HashSet<String>>,
}
impl Drop for RefreshFlight<'_> {
    fn drop(&mut self) {
        self.flights.lock().unwrap().remove(&self.key);
    }
}
pub struct Widgets {
    app: tauri::AppHandle,
    store: Mutex<Store>,
    views: Mutex<HashMap<String, View>>,
    scope: Mutex<Option<String>>,
    contexts: tokio::sync::Mutex<HashMap<String, HomeContext>>,
    context_flight: tokio::sync::Mutex<()>,
    revision: AtomicU64,
    stopped: AtomicBool,
    gestures: Mutex<HashMap<String, Drag>>,
    gesture_flight: tokio::sync::Mutex<()>,
    hosts: Mutex<HashMap<String, Host>>,
    previews: Mutex<motion::Previews>,
    reduced_motion: AtomicBool,
    animation_scheduled: AtomicBool,
    host_flight: tokio::sync::Mutex<()>,
    host_scheduled: AtomicBool,
    host_requested: AtomicBool,
    host_force: AtomicBool,
    host_expiry_changed: tokio::sync::Notify,
    operation_versions: Mutex<HashMap<String, u64>>,
    last_topology: Mutex<String>,
    failures: Mutex<HashMap<String, (Instant, u32)>>,
    lifecycle: tokio::sync::Mutex<()>,
    refresh_flights: Mutex<std::collections::HashSet<String>>,
    samples: Mutex<std::collections::VecDeque<serde_json::Value>>,
    zooms: Mutex<HashMap<String, f64>>,
    /// 每张监控卡片各自的媒体注册表，与主窗口和彼此的会话互不干扰。
    monitor_registries: Mutex<HashMap<String, Arc<crate::monitor::Registry>>>,
    /// 绑定到上述注册表的卡片专属 AppState（按 `widgetId\nhomeId` 缓存）。
    monitor_contexts: Mutex<HashMap<String, Arc<AppState>>>,
    refresh_deadlines: Mutex<HashMap<String, crate::resource_policy::RefreshDeadline>>,
    refresh_wake: tokio::sync::Notify,
    dashboard_cache: tokio::sync::Mutex<HashMap<String, CachedDashboard>>,
    started: Instant,
}
impl Widgets {
    pub(crate) fn owns_host(&self, label: &str) -> bool {
        self.hosts.lock().unwrap().contains_key(label)
    }
    pub(crate) fn resource_targets(
        &self,
    ) -> Vec<(String, Vec<(String, crate::widget_layout::PixelRect)>, bool)> {
        let hosts = self.hosts.lock().unwrap();
        let gestures = self.gestures.lock().unwrap();
        let preparing = !gestures.is_empty()
            || self.previews.lock().unwrap().active()
            || hosts.keys().any(|label| platform::candidate(label));
        hosts
            .iter()
            .filter(|(_, host)| host.has_content())
            .map(|(label, h)| {
                let regions = h
                    .cards
                    .iter()
                    .filter(|c| c.interactive || gestures.contains_key(&c.view.id))
                    .filter_map(|c| {
                        let rect = crate::widget_layout::PixelRect {
                            x: h.bounds.x + c.x * h.viewport.scale,
                            y: h.bounds.y + c.y * h.viewport.scale,
                            width: c.width * h.viewport.scale,
                            height: c.height * h.viewport.scale,
                        };
                        let clip = crate::widget_layout::PixelRect {
                            x: h.bounds.x + h.viewport.clip.x * h.viewport.scale,
                            y: h.bounds.y + h.viewport.clip.y * h.viewport.scale,
                            width: h.viewport.clip.width * h.viewport.scale,
                            height: h.viewport.clip.height * h.viewport.scale,
                        };
                        rect.intersection(&clip).map(|r| (c.view.id.clone(), r))
                    })
                    .collect();
                let busy = preparing
                    || platform::candidate(label)
                    || h.menu.is_some()
                    || h.cards
                        .iter()
                        .any(|c| c.view.pending.is_some() || gestures.contains_key(&c.view.id));
                (label.clone(), regions, busy)
            })
            .collect()
    }
    pub(crate) fn desktop_hover_target(&self) -> Option<(String, String)> {
        platform::hover_target()
    }
    pub(crate) fn resource_changed(&self, label: &str, visible: bool) {
        if visible {
            let homes: Vec<_> = self
                .hosts
                .lock()
                .unwrap()
                .get(label)
                .map(|h| h.cards.iter().map(|c| c.view.home_id.clone()).collect())
                .unwrap_or_default();
            if let Ok(scope) = self.current_scope() {
                let mut d = self.refresh_deadlines.lock().unwrap();
                for home in homes {
                    d.entry(format!("{scope}\n{home}")).or_default().wake();
                }
            }
            self.refresh_wake.notify_one();
        }
    }
    pub(crate) fn resource_resumed(&self, label: &str) {
        let resources = self.app.state::<Arc<crate::resources::Resources>>();
        if !resources.visible(label) {
            return;
        }
        resources.mark_ready(label);
        // A state event emitted while WebView2 was suspended may never reach JS.
        // Replay after Resume, before sending the current card snapshot.
        let _ = self
            .app
            .emit_to(label, "desktop-resource-state", resources.state(label));
        if label == "main" {
            for view in self.views.lock().unwrap().values() {
                let _ = self.app.emit_to("main", "desktop-widget-state", view);
            }
            return;
        }
        let host = {
            let mut hosts = self.hosts.lock().unwrap();
            hosts.get_mut(label).map(|h| {
                h.dirty = true;
                h.clone()
            })
        };
        if let (Some(h), Some(window)) = (host, self.app.get_webview_window(label)) {
            self.register_host_targets(&window, &h);
        }
        self.schedule_hosts();
        // The started event may have been queued while WebView2 was suspended.
        // Replay presentation state only; never restart a device operation.
        let active: Vec<_> = self
            .gestures
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, drag)| drag.owner == label)
            .map(|(id, d)| (id.clone(), "move", platform::gesture_sequence(&d.native)))
            .collect();
        for (id, kind, sequence) in active {
            let _=self.app.emit_to(label,"desktop-widget-gesture",serde_json::json!({"widgetId":id,"phase":"started","kind":kind,"sequence":sequence}));
        }
    }
    async fn refresh_due(&self) {
        let Ok(scope) = self.current_scope() else {
            return;
        };
        let resources = self.app.state::<Arc<crate::resources::Resources>>();
        let homes:std::collections::BTreeSet<_>=self.active_pins(&scope).into_iter()
            .filter(|pin|resources.card_visible(&pin.id))
            .map(|pin|pin.home_id).collect();
        let now = self.started.elapsed().as_millis() as u64;
        for home in homes {
            let due = self
                .refresh_deadlines
                .lock()
                .unwrap()
                .entry(format!("{scope}\n{home}"))
                .or_default()
                .due(now, true);
            if due {
                self.refresh_home(&scope, &home).await;
            }
        }
    }
    pub fn install(app: &tauri::AppHandle) -> Result<()> {
        let path = crate::platform_paths::local_data_dir()
            .ok_or_else(|| AppError::new("localPreferences", "无法取得组件配置目录。", true))?
            .join("io.mijiadesktop.client")
            .join("desktop-widgets-v1.json");
        let widgets = Arc::new(Self {
            app: app.clone(),
            store: Mutex::new(
                Store::new(path.clone()).unwrap_or_else(|e| Store::disabled(path, e)),
            ),
            views: Mutex::new(HashMap::new()),
            scope: Mutex::new(None),
            contexts: tokio::sync::Mutex::new(HashMap::new()),
            context_flight: tokio::sync::Mutex::new(()),
            revision: AtomicU64::new(1),
            stopped: AtomicBool::new(false),
            gestures: Mutex::new(HashMap::new()),
            gesture_flight: tokio::sync::Mutex::new(()),
            hosts: Mutex::new(HashMap::new()),
            previews: Mutex::new(Default::default()),
            reduced_motion: AtomicBool::new(false),
            animation_scheduled: AtomicBool::new(false),
            host_flight: tokio::sync::Mutex::new(()),
            host_scheduled: AtomicBool::new(false),
            host_requested: AtomicBool::new(false),
            host_force: AtomicBool::new(true),
            host_expiry_changed: tokio::sync::Notify::new(),
            operation_versions: Mutex::new(HashMap::new()),
            last_topology: Mutex::new(String::new()),
            failures: Mutex::new(HashMap::new()),
            lifecycle: tokio::sync::Mutex::new(()),
            refresh_flights: Mutex::new(Default::default()),
            samples: Mutex::new(Default::default()),
            zooms: Mutex::new(HashMap::new()),
            monitor_registries: Mutex::new(HashMap::new()),
            monitor_contexts: Mutex::new(HashMap::new()),
            refresh_deadlines: Mutex::new(HashMap::new()),
            refresh_wake: tokio::sync::Notify::new(),
            dashboard_cache: tokio::sync::Mutex::new(HashMap::new()),
            started: Instant::now(),
        });
        widgets.ensure_displays_initialized();
        app.manage(widgets.clone());
        let mut changes = app.state::<AppState>().card_changes.subscribe();
        let observer = Arc::downgrade(&widgets);
        tauri::async_runtime::spawn(async move {
            loop {
                let (home, did) = match changes.recv().await {
                    Ok(value) => value,
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                        if let Some(w) = observer.upgrade() {
                            w.refresh_all().await;
                        }
                        continue;
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                };
                let Some(w) = observer.upgrade() else { break };
                if w.stopped.load(Ordering::Acquire) {
                    break;
                }
                let pending = w.views.lock().unwrap().values().any(|v| {
                    v.home_id == home
                        && v.device.as_ref().is_some_and(|d| d.did == did)
                        && v.pending.is_some()
                });
                if pending {
                    continue;
                }
                if let Ok(scope) = w.current_scope() {
                    w.refresh_deadlines.lock().unwrap().entry(format!("{scope}\n{home}")).or_default().wake();
                    w.refresh_wake.notify_one();
                }
            }
        });
        if platform::supported() {
            platform::install(app.clone());
        }
        let weak = Arc::downgrade(&widgets);
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(2));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                let Some(w) = weak.upgrade() else { break };
                let deadline = w.next_empty_host_deadline();
                tokio::select! {
                    _ = interval.tick() => {},
                    _ = w.refresh_wake.notified() => {},
                    _ = w.host_expiry_changed.notified() => continue,
                    _ = async {
                        if let Some(at) = deadline { tokio::time::sleep_until(at.into()).await; }
                        else { std::future::pending::<()>().await; }
                    } => {},
                }
                if w.stopped.load(Ordering::Acquire) {
                    break;
                }
                if let Err(error) = w.reconcile().await {
                    let _ = w.app.emit_to("main", "desktop-widget-error", error);
                }
                w.refresh_due().await;
            }
        });
        let restore = Arc::downgrade(&widgets);
        app.listen("wallpaper://reattached", move |_| {
            if let Some(w) = restore.upgrade() {
                w.restore_geometry();
            }
        });
        Ok(())
    }
    fn active_pins(&self, scope: &str) -> Vec<Pin> {
        let screens = platform::displays();
        let store = self.store.lock().unwrap();
        store
            .layout
            .pins
            .values()
            .filter(|p| {
                p.scope == scope
                    && store.layout.display(&p.geometry.monitor).enabled
                    && screens.iter().any(|s| s.id == p.geometry.monitor)
            })
            .cloned()
            .collect()
    }
    pub fn has_pins(&self) -> bool {
        self.scope
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|s| !self.active_pins(s).is_empty())
    }
    fn next(&self) -> u64 {
        self.revision.fetch_add(1, Ordering::AcqRel) + 1
    }
    fn current_scope(&self) -> Result<String> {
        self.scope
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(AppError::auth)
    }
    async fn check_scope(&self, scope: &str) -> Result<()> {
        if self.stopped.load(Ordering::Acquire)
            || self.app.state::<AppState>().account_scope().await?.as_str() != scope
        {
            return Err(AppError::stale());
        }
        Ok(())
    }
    /// 桌面监控卡片的软件解码器只允许解码该卡片当前绑定并正在展示的摄像头；
    /// 主窗口/详情页的全局设备校验不适用于卡片独立维护的监控上下文。
    pub(crate) async fn validate_monitor_decoder(
        &self,
        window_label: &str,
        home_id: &str,
        generation: u64,
        did: &str,
    ) -> Result<()> {
        let scope = self.current_scope()?;
        self.check_scope(&scope).await?;
        let hosts = self.hosts.lock().unwrap();
        let host = hosts.get(window_label).ok_or_else(AppError::stale)?;
        let pins = self.store.lock().unwrap();
        let allowed = host.cards.iter().any(|card| {
            pins.layout.pins.get(&card.view.id).is_some_and(|pin| {
                pin.kind == PinKind::Monitor
                    && pin.scope == scope
                    && pin.home_id == home_id
                    && pin.did == did
            }) && card
                .view
                .monitor
                .as_ref()
                .and_then(|monitor| monitor.get("generation"))
                .and_then(|value| value.as_u64())
                == Some(generation)
        });
        if allowed {
            Ok(())
        } else {
            Err(AppError::stale())
        }
    }
    fn pin_for_window(&self, window: &WebviewWindow, id: Option<&str>) -> Result<Pin> {
        let scope = self.current_scope()?;
        let hosts = self.hosts.lock().unwrap();
        let host = hosts.get(window.label()).ok_or_else(AppError::stale)?;
        let allowed: Vec<_> = host
            .cards
            .iter()
            .filter(|c| c.interactive)
            .map(|c| c.view.id.as_str())
            .collect();
        let id = id
            .or_else(|| {
                if allowed.len() == 1 {
                    Some(allowed[0])
                } else {
                    None
                }
            })
            .ok_or_else(|| AppError::invalid("请指定 widgetId。"))?;
        if !allowed.contains(&id) {
            return Err(AppError::new(
                "permissionDenied",
                "组件只能访问本宿主绑定的设备。",
                false,
            ));
        }
        self.store
            .lock()
            .unwrap()
            .layout
            .pins
            .get(id)
            .filter(|p| p.scope == scope)
            .cloned()
            .ok_or_else(AppError::stale)
    }
    fn pin_for_monitor_stop(&self, window: &WebviewWindow, id: Option<&str>) -> Result<Pin> {
        let label = window.label();
        if label != "main" && !label.starts_with("widget-host-") {
            return Err(AppError::stale());
        }
        let scope = self.current_scope()?;
        let id = id.ok_or_else(|| AppError::invalid("请指定 widgetId。"))?;
        self.store
            .lock()
            .unwrap()
            .layout
            .pins
            .get(id)
            .filter(|pin| pin.scope == scope && pin.kind == PinKind::Monitor)
            .cloned()
            .ok_or_else(AppError::stale)
    }
    fn notify(&self, mut view: View) {
        let mut views = self.views.lock().unwrap();
        if let Some(old) = views.get(&view.id) {
            let mut a = serde_json::to_value(old).unwrap_or_default();
            let mut b = serde_json::to_value(&view).unwrap_or_default();
            if let Some(a) = a.as_object_mut() {
                a.remove("revision");
            }
            if let Some(b) = b.as_object_mut() {
                b.remove("revision");
            }
            if a == b {
                return;
            }
            if view.revision <= old.revision {
                view.revision = self.next();
            }
        }
        views.insert(view.id.clone(), view.clone());
        drop(views);
        if self
            .app
            .state::<Arc<crate::resources::Resources>>()
            .visible("main")
        {
            let _ = self.app.emit_to("main", "desktop-widget-state", &view);
        }
        self.schedule_hosts();
    }
    /// Enable connected displays once when their identifiers have never been configured.
    /// Keeps explicit per-display choices respected but fixes fresh installs / changed ids.
    fn ensure_displays_initialized(&self) {
        if !platform::supported() {
            return;
        }
        let ids: Vec<String> = platform::displays().iter().map(|s| s.id.clone()).collect();
        let mut store = self.store.lock().unwrap();
        if store.failure.is_some() {
            return;
        }
        let mut next = store.layout.clone();
        if next.enable_unconfigured_displays(&ids) {
            if store.save(next.clone()).is_err() {
                store.layout = next;
            }
        }
    }
    pub async fn support(&self) -> Support {
        self.ensure_displays_initialized();
        let scope = self.app.state::<AppState>().account_scope().await.ok();
        let failure = self.store.lock().unwrap().failure.clone();
        let supported = platform::supported() && failure.is_none();
        let pins = self
            .store
            .lock()
            .unwrap()
            .layout
            .pins
            .values()
            .filter(|p| Some(&p.scope) == scope.as_ref())
            .map(|p| PinIdentity {
                id: p.id.clone(),
                home_id: p.home_id.clone(),
                kind: p.kind,
                did: p.did.clone(),
            })
            .collect();
        Support {
            enabled_displays: {
                let store = self.store.lock().unwrap();
                platform::displays()
                    .iter()
                    .filter(|s| store.layout.display(&s.id).enabled)
                    .count()
            },
            supported,
            reason: if let Some(error) = failure {
                Some(error.message)
            } else if supported {
                None
            } else {
                Some("当前系统暂不支持桌面组件。".into())
            },
            pins,
        }
    }
    async fn context(&self, scope: &str, home: &str) -> Result<Arc<AppState>> {
        self.check_scope(scope).await?;
        let key = format!("{scope}\n{home}");
        let _flight = self.context_flight.lock().await;
        let root = self.app.state::<AppState>();
        let cached = self
            .contexts
            .lock()
            .await
            .get(&key)
            .map(|c| (c.state.clone(), c.inventory_at));
        if let Some((state, at)) = cached {
            if state.context_identity().await.is_ok() {
                let current_home = root
                    .context_identity()
                    .await
                    .ok()
                    .is_some_and(|(h, _)| h == home);
                let root_at = if current_home {
                    root.inventory_time(home).await
                } else {
                    None
                };
                let fresh = root_at.filter(|t| t.elapsed() < Duration::from_secs(60));
                if let Some(root_at) = fresh {
                    if root_at > at {
                        state
                            .sync_widget_inventory(home, root.context_devices().await?)
                            .await?;
                    }
                } else if at.elapsed() >= Duration::from_secs(60) {
                    state.refresh_widget_inventory().await?;
                }
                let actual = fresh.or(state.inventory_time(home).await).unwrap_or(at);
                if let Some(c) = self.contexts.lock().await.get_mut(&key) {
                    c.inventory_at = actual;
                }
                return Ok(state);
            }
            self.contexts.lock().await.remove(&key);
        }
        let state = if root
            .context_identity()
            .await
            .ok()
            .is_some_and(|(h, _)| h == home)
        {
            Arc::new(root.card_context().await?)
        } else {
            let generation = root.inner.lock().await.generation;
            match root.fork_home(home.into()).await {
                Ok(fork) if fork.context_identity().await.is_ok_and(|(h, _)| h == home) => {
                    Arc::new(fork)
                }
                _ => Arc::new(root.widget_home_context(home, generation).await?),
            }
        };
        self.check_scope(scope).await?;
        let inventory_at = state
            .inventory_time(home)
            .await
            .unwrap_or_else(Instant::now);
        self.contexts.lock().await.insert(
            key,
            HomeContext {
                state: state.clone(),
                inventory_at,
            },
        );
        Ok(state)
    }
    fn monitor_registry(&self, widget_id: &str) -> Arc<crate::monitor::Registry> {
        self.monitor_registries
            .lock()
            .unwrap()
            .entry(widget_id.to_owned())
            .or_insert_with(|| Arc::new(crate::monitor::Registry::default()))
            .clone()
    }
    /// 卡片被取消固定或从视图移除后，停掉它独占的视频会话。
    fn stop_monitor_session(&self, widget_id: &str) {
        let prefix = format!("{widget_id}\n");
        self.monitor_contexts
            .lock()
            .unwrap()
            .retain(|key, _| !key.starts_with(&prefix));
        if let Some(registry) = self.monitor_registries.lock().unwrap().remove(widget_id) {
            registry.stop_all();
        }
    }
    fn stop_all_monitor_sessions(&self) {
        self.monitor_contexts.lock().unwrap().clear();
        let registries: Vec<_> = self
            .monitor_registries
            .lock()
            .unwrap()
            .drain()
            .map(|(_, registry)| registry)
            .collect();
        for registry in registries {
            registry.stop_all();
        }
    }
    /// 监控卡片的专属 AppState：与主窗口共享账号、设备库存和写入锁，
    /// 但视频会话落在该卡片自己的注册表里，所以多张卡片可以同时播放。
    async fn monitor_state(
        &self,
        scope: &str,
        home: &str,
        widget_id: &str,
        generation: u64,
    ) -> Result<Arc<AppState>> {
        self.check_scope(scope).await?;
        let key = format!("{widget_id}\n{home}");
        let cached = self.monitor_contexts.lock().unwrap().get(&key).cloned();
        if let Some(state) = cached {
            if state
                .context_identity()
                .await
                .map(|identity| identity == (home.to_owned(), generation))
                .unwrap_or(false)
            {
                return Ok(state);
            }
            self.monitor_contexts.lock().unwrap().remove(&key);
        }
        let root = self.app.state::<AppState>();
        let mut fork = root.widget_home_context(home, generation).await?;
        fork.replace_monitors(self.monitor_registry(widget_id));
        let state = Arc::new(fork);
        self.monitor_contexts
            .lock()
            .unwrap()
            .insert(key, state.clone());
        Ok(state)
    }
    pub(crate) async fn reconcile(&self) -> Result<()> {
        let _lifecycle = self.lifecycle.lock().await;
        let scope = self.app.state::<AppState>().account_scope().await.ok();
        let changed = {
            let mut current = self.scope.lock().unwrap();
            let changed = *current != scope;
            if changed {
                *current = scope.clone();
            }
            changed
        };
        if changed {
            let _host_flight = self.host_flight.lock().await;
            let labels: Vec<_> = self.hosts.lock().unwrap().keys().cloned().collect();
            for label in labels {
                self.release_host(&label);
            }
            self.views.lock().unwrap().clear();
            self.gestures.lock().unwrap().clear();
            *self.previews.lock().unwrap() = Default::default();
            self.operation_versions.lock().unwrap().clear();
            self.contexts.lock().await.clear();
            self.stop_all_monitor_sessions();
            let _ = self.app.emit_to("main", "desktop-widgets-changed", ());
        }
        let Some(scope) = scope else { return Ok(()) };
        if !platform::supported() {
            return Ok(());
        }
        // The main bootstrap owns family discovery. Restoring widgets waits for
        // it instead of issuing a second all-family enumeration during login.
        if self
            .app
            .state::<AppState>()
            .context_identity()
            .await
            .is_err()
        {
            return Ok(());
        }
        let mut pins = self.active_pins(&scope);
        if self.gestures.lock().unwrap().is_empty()
            && *self.last_topology.lock().unwrap() != platform::topology()
        {
            if let Err(error) = self.ensure_grid() {
                let _ = self.app.emit_to("main", "desktop-widget-error", error);
            }
        }
        pins = self.active_pins(&scope);
        let ids: std::collections::HashSet<_> = pins.iter().map(|p| p.id.clone()).collect();
        let dropped: Vec<_> = {
            let mut views = self.views.lock().unwrap();
            let dropped = views
                .keys()
                .filter(|id| !ids.contains(*id))
                .cloned()
                .collect();
            views.retain(|id, _| ids.contains(id));
            dropped
        };
        for id in dropped {
            self.stop_monitor_session(&id);
        }
        let mut created = false;
        if pins.is_empty() {
            self.contexts.lock().await.clear();
            self.refresh_deadlines.lock().unwrap().clear();
            self.stop_all_monitor_sessions();
            let has_hosts = !self.hosts.lock().unwrap().is_empty();
            if has_hosts { self.sync_hosts().await?; }
            return Ok(());
        }
        for pin in pins {
            if !self.views.lock().unwrap().contains_key(&pin.id) {
                self.create(&pin).await?;
                created = true;
            }
        }
        let topology = platform::topology();
        let changed = {
            let mut previous = self.last_topology.lock().unwrap();
            let changed = *previous != topology;
            *previous = topology;
            changed
        };
        if changed {
            self.restore_geometry();
        }
        let missing_host = self
            .hosts
            .lock()
            .unwrap()
            .keys()
            .any(|label| self.app.get_webview_window(label).is_none());
        if created || changed || missing_host || self.empty_host_due(Instant::now()) {
            self.sync_hosts().await?;
        }
        Ok(())
    }
    async fn create(&self, pin: &Pin) -> Result<()> {
        self.views
            .lock()
            .unwrap()
            .entry(pin.id.clone())
            .or_insert_with(|| View {
                id: pin.id.clone(),
                home_id: pin.home_id.clone(),
                revision: self.next(),
                device: None,
                card: None,
                status: None,
                presentation: None,
                presentation_stale: false,
                control_intent:None,
                group_intent:None,
                pending: None,
                origin: None,
                error: None,
                data: (pin.kind == PinKind::Data).then(|| {
                    serde_json::json!({"kind": pin.data_kind().unwrap_or_default()})
                }),
                monitor: (pin.kind == PinKind::Monitor)
                    .then(|| serde_json::json!({"kind": "monitor", "catalog": []})),
                geometry: pin.geometry.clone(),
                always_on_top: pin.kind == PinKind::Monitor && pin.always_on_top,
            });
        self.schedule_refresh(&pin.scope, &pin.home_id);
        Ok(())
    }
    fn restore_geometry(&self) {
        self.host_force.store(true, Ordering::Release);
        self.schedule_hosts();
    }
    /// 新卡片默认按自由布局放到主窗口所在屏幕，带一点错落偏移，之后可任意拖动缩放。
    fn place_new_pin(&self, scope: &str, pin: &mut Pin) -> Result<()> {
        let screens: Vec<_> = {
            let store = self.store.lock().unwrap();
            platform::displays()
                .into_iter()
                .filter(|s| store.layout.display(&s.id).enabled)
                .collect()
        };
        if screens.is_empty() {
            return Err(AppError::new(
                "desktopDisabled",
                "请先在设置 → 桌面卡片中开启至少一个屏幕。",
                false,
            ));
        }
        let main_point = self
            .app
            .get_webview_window("main")
            .and_then(|w| w.outer_position().ok());
        let screen = main_point
            .and_then(|p| {
                screens.iter().find(|s| {
                    let r = s.rect();
                    p.x as f64 >= r.x
                        && (p.x as f64) < r.x + r.width
                        && p.y as f64 >= r.y
                        && (p.y as f64) < r.y + r.height
                })
            })
            .or_else(|| screens.iter().find(|s| s.primary))
            .or(screens.first())
            .ok_or_else(AppError::stale)?;
        let existing = self
            .store
            .lock()
            .unwrap()
            .layout
            .pins
            .values()
            .filter(|p| p.scope == scope && p.geometry.monitor == screen.id)
            .count();
        let offset = (existing % 6) as f64 * 28.;
        let width = match pin.kind {
            PinKind::Monitor => 360.,
            PinKind::Data => 280.,
            PinKind::Device => 260.,
        };
        let mut geometry = Geometry {
            grid: None,
            size: crate::preferences::CardSize::Medium,
            span: None,
            aspect: (pin.kind == PinKind::Monitor)
                .then_some(crate::widget_grid::MONITOR_ASPECT),
            height: (pin.kind != PinKind::Monitor).then_some(if pin.kind == PinKind::Data {
                220.
            } else {
                width * 0.8
            }),
            monitor: screen.id.clone(),
            x: 48. + offset,
            y: 48. + offset,
            width,
        };
        geometry = geometry.fit(
            screen.rect().width / screen.scale,
            screen.rect().height / screen.scale,
        );
        pin.geometry = geometry;
        pin.layouts.clear();
        Ok(())
    }
    pub async fn pin(&self, home: String, generation: u64, did: String) -> Result<Support> {
        let _lifecycle = self.lifecycle.lock().await;
        if !platform::supported() {
            return Err(AppError::new(
                "desktopWidgetsUnsupported",
                "当前系统暂不支持桌面组件。",
                false,
            ));
        }
        let root = self.app.state::<AppState>();
        if root.context_identity().await? != (home.clone(), generation) {
            return Err(AppError::stale());
        }
        let scope = root.account_scope().await?;
        let device = root
            .context_devices()
            .await?
            .into_iter()
            .find(|d| d.did == did)
            .ok_or_else(AppError::stale)?;
        *self.scope.lock().unwrap() = Some(scope.clone());
        let exists = self
            .store
            .lock()
            .unwrap()
            .layout
            .existing(&scope, &home, &did)
            .is_some();
        if exists {
            return Ok(self.support().await);
        }
        let mut pin = Pin {
            layouts: Default::default(),
            kind: PinKind::Device,
            id: uuid::Uuid::new_v4().to_string(),
            scope: scope.clone(),
            home_id: home.clone(),
            did,
            fingerprint: crate::widget_layout::device_fingerprint(&device),
            name: device.name.clone(),
            geometry: Geometry::default(),
            always_on_top: false,
        };
        self.place_new_pin(&scope, &mut pin)?;
        self.create(&pin).await?;
        // Attach requires membership, but the public pin is committed only after
        // a host has been built. Roll back both memory and disk on failure.
        let before = self.store.lock().unwrap().layout.clone();
        {
            let mut store = self.store.lock().unwrap();
            let mut next = store.layout.clone();
            next.pins.insert(pin.id.clone(), pin.clone());
            store.save(next)?;
        }
        if let Err(error) = self.sync_hosts().await {
            self.views.lock().unwrap().remove(&pin.id);
            let _ = self.store.lock().unwrap().save(before);
            let _ = self.sync_hosts().await;
            return Err(error);
        }
        self.schedule_refresh(&scope, &home);
        let _ = self.app.emit_to("main", "desktop-widgets-changed", ());
        Ok(self.support().await)
    }
    /// 把首页数据看板（温度/湿度/用电/用水）固定到桌面；每张看板每个家庭只固定一张。
    pub async fn pin_data(&self, home: String, generation: u64, kind: String) -> Result<Support> {
        let _lifecycle = self.lifecycle.lock().await;
        if !platform::supported() {
            return Err(AppError::new(
                "desktopWidgetsUnsupported",
                "当前系统暂不支持桌面组件。",
                false,
            ));
        }
        let did = data_pin_did(&kind).ok_or_else(|| AppError::invalid("不支持的数据看板。"))?;
        let root = self.app.state::<AppState>();
        if root.context_identity().await? != (home.clone(), generation) {
            return Err(AppError::stale());
        }
        let scope = root.account_scope().await?;
        *self.scope.lock().unwrap() = Some(scope.clone());
        let exists = self
            .store
            .lock()
            .unwrap()
            .layout
            .existing(&scope, &home, &did)
            .is_some();
        if exists {
            return Ok(self.support().await);
        }
        let mut pin = Pin {
            layouts: Default::default(),
            kind: PinKind::Data,
            id: uuid::Uuid::new_v4().to_string(),
            scope: scope.clone(),
            home_id: home.clone(),
            did: did.clone(),
            fingerprint: did,
            name: data_pin_name(&kind).into(),
            geometry: Geometry::default(),
            always_on_top: false,
        };
        self.place_new_pin(&scope, &mut pin)?;
        self.create(&pin).await?;
        let before = self.store.lock().unwrap().layout.clone();
        {
            let mut store = self.store.lock().unwrap();
            let mut next = store.layout.clone();
            next.pins.insert(pin.id.clone(), pin.clone());
            store.save(next)?;
        }
        if let Err(error) = self.sync_hosts().await {
            self.views.lock().unwrap().remove(&pin.id);
            let _ = self.store.lock().unwrap().save(before);
            let _ = self.sync_hosts().await;
            return Err(error);
        }
        self.schedule_refresh(&scope, &home);
        let _ = self.app.emit_to("main", "desktop-widgets-changed", ());
        Ok(self.support().await)
    }
    /// 把摄像头监控画面固定到桌面：同一台摄像头可以和普通设备卡片并存，但监控卡片只有一张。
    pub async fn pin_monitor(&self, home: String, generation: u64, did: String) -> Result<Support> {
        let _lifecycle = self.lifecycle.lock().await;
        if !platform::supported() {
            return Err(AppError::new(
                "desktopWidgetsUnsupported",
                "当前系统暂不支持桌面组件。",
                false,
            ));
        }
        let root = self.app.state::<AppState>();
        if root.context_identity().await? != (home.clone(), generation) {
            return Err(AppError::stale());
        }
        let scope = root.account_scope().await?;
        let device = root
            .context_devices()
            .await?
            .into_iter()
            .find(|d| d.did == did)
            .ok_or_else(AppError::stale)?;
        if !crate::monitor::eligible(&device) {
            return Err(AppError::invalid("此设备不是摄像头，不能固定为监控卡片。"));
        }
        *self.scope.lock().unwrap() = Some(scope.clone());
        let exists = self
            .store
            .lock()
            .unwrap()
            .layout
            .monitor_pin(&scope, &home, &did)
            .is_some();
        if exists {
            return Ok(self.support().await);
        }
        let mut pin = Pin {
            layouts: Default::default(),
            kind: PinKind::Monitor,
            id: uuid::Uuid::new_v4().to_string(),
            scope: scope.clone(),
            home_id: home.clone(),
            did,
            fingerprint: crate::widget_layout::device_fingerprint(&device),
            name: device.name.clone(),
            geometry: Geometry::default(),
            always_on_top: false,
        };
        self.place_new_pin(&scope, &mut pin)?;
        self.create(&pin).await?;
        let before = self.store.lock().unwrap().layout.clone();
        {
            let mut store = self.store.lock().unwrap();
            let mut next = store.layout.clone();
            next.pins.insert(pin.id.clone(), pin.clone());
            store.save(next)?;
        }
        if let Err(error) = self.sync_hosts().await {
            self.views.lock().unwrap().remove(&pin.id);
            let _ = self.store.lock().unwrap().save(before);
            let _ = self.sync_hosts().await;
            return Err(error);
        }
        self.schedule_refresh(&scope, &home);
        let _ = self.app.emit_to("main", "desktop-widgets-changed", ());
        Ok(self.support().await)
    }
    /// 在桌面直接给监控卡片换一台摄像头：保留卡片位置、尺寸和菜单，只换视频源。
    pub async fn switch_monitor(
        &self,
        window: &WebviewWindow,
        id: Option<&str>,
        did: String,
    ) -> Result<()> {
        let pin = self.pin_for_window(window, id)?;
        if pin.kind != PinKind::Monitor {
            return Err(AppError::invalid("只有监控卡片可以切换摄像头。"));
        }
        if pin.did == did {
            return Ok(());
        }
        let _lifecycle = self.lifecycle.lock().await;
        self.check_scope(&pin.scope).await?;
        if self.gestures.lock().unwrap().contains_key(&pin.id) {
            return Err(AppError::new("busy", "请先结束拖动。", true));
        }
        let root = self.app.state::<AppState>();
        // 摄像头既可能在当前家庭，也可能在共享家庭里；按账号监控目录查找并切到它所在的家庭。
        let view = root.monitor_catalog_view(false).await?;
        let household = view
            .homes
            .into_iter()
            .find(|h| {
                h.error.is_none()
                    && h.devices.iter().any(|d| {
                        d.did == did && !h.excluded_device_ids.contains(&d.did)
                    })
            })
            .ok_or_else(|| AppError::invalid("这台摄像头不在当前账号家庭里。"))?;
        let target_home = household.home.id.clone();
        let device = household
            .devices
            .into_iter()
            .find(|d| d.did == did)
            .ok_or_else(AppError::stale)?;
        if !crate::monitor::eligible(&device) {
            return Err(AppError::invalid("此设备不是摄像头，不能切换。"));
        }
        let fingerprint = crate::widget_layout::device_fingerprint(&device);
        let old_home = pin.home_id.clone();
        let old_did = pin.did.clone();
        let old_fingerprint = pin.fingerprint.clone();
        let old_name = pin.name.clone();
        let mut swapped: Option<(String, Device, String)> = None;
        {
            let mut store = self.store.lock().unwrap();
            let mut next = store.layout.clone();
            let duplicate = next
                .pins
                .values()
                .find(|other| {
                    other.id != pin.id
                        && other.scope == pin.scope
                        && other.home_id == target_home
                        && other.kind == PinKind::Monitor
                        && other.did == did
                })
                .cloned();
            if let Some(other) = duplicate {
                // 目标摄像头已经固定在另一张卡片上：两张卡片互换摄像头，
                // 既保留两张固定卡片，也不会再抛出「已经固定」的死路错误。
                let old_device = self
                    .views
                    .lock()
                    .unwrap()
                    .get(&pin.id)
                    .and_then(|view| view.device.clone())
                    .ok_or_else(|| AppError::invalid("这台摄像头已经固定为监控卡片了。"))?;
                let target = next.pins.get_mut(&pin.id).ok_or_else(AppError::stale)?;
                target.home_id = target_home.clone();
                target.did = did.clone();
                target.fingerprint = fingerprint;
                target.name = device.name.clone();
                let other_target = next.pins.get_mut(&other.id).ok_or_else(AppError::stale)?;
                other_target.home_id = old_home.clone();
                other_target.did = old_did.clone();
                other_target.fingerprint = old_fingerprint;
                other_target.name = old_name;
                store.save(next)?;
                swapped = Some((other.id, old_device, old_home));
            } else {
                let target = next.pins.get_mut(&pin.id).ok_or_else(AppError::stale)?;
                target.home_id = target_home.clone();
                target.did = did.clone();
                target.fingerprint = fingerprint;
                target.name = device.name.clone();
                store.save(next)?;
            }
        }
        // 旧摄像头的视频会话立即停掉，前端看到新的 device.did 会重建自己的连接。
        self.stop_monitor_session(&pin.id);
        if let Some((other_id, old_device, old_home)) = swapped {
            self.stop_monitor_session(&other_id);
            let updated: Vec<View> = {
                let mut views = self.views.lock().unwrap();
                let mut rows = Vec::new();
                if let Some(view) = views.get_mut(&pin.id) {
                    view.home_id = target_home.clone();
                    view.device = Some(device.clone());
                    view.error = None;
                    view.revision = self.next();
                    rows.push(view.clone());
                }
                if let Some(view) = views.get_mut(&other_id) {
                    view.home_id = old_home.clone();
                    view.device = Some(old_device);
                    view.error = None;
                    view.revision = self.next();
                    rows.push(view.clone());
                }
                rows
            };
            let _ = self.app.emit_to("main", "desktop-widgets-changed", ());
            for view in updated {
                self.notify(view);
            }
            self.schedule_hosts();
            self.schedule_raise_pin(pin.id.clone());
            self.schedule_refresh(&pin.scope, &target_home);
            self.schedule_refresh(&pin.scope, &old_home);
            return Ok(());
        }
        let updated = {
            let mut views = self.views.lock().unwrap();
            views.get_mut(&pin.id).map(|view| {
                view.home_id = target_home.clone();
                view.device = Some(device.clone());
                view.error = None;
                view.revision = self.next();
                view.clone()
            })
        };
        let _ = self.app.emit_to("main", "desktop-widgets-changed", ());
        if let Some(view) = updated {
            self.notify(view);
            // 视图已原地写回 views，notify 比较新旧视图相同会提前返回；显式同步宿主帧，桌面卡片立即切到新摄像头。
            self.schedule_hosts();
        }
        self.schedule_raise_pin(pin.id.clone());
        self.schedule_refresh(&pin.scope, &target_home);
        Ok(())
    }
    /// 监控卡片「常显锁定」：开启后只把这张卡片所在的宿主窗口提到最上层并持续置顶，
    /// 关闭后回到普通桌面层。状态随卡片配置持久化。
    pub async fn set_monitor_always_on_top(&self, window: &WebviewWindow, id: Option<&str>, enabled: bool) -> Result<bool> {
        let pin = self.pin_for_window(window, id)?;
        if pin.kind != PinKind::Monitor {
            return Err(AppError::invalid("只有监控卡片可以开启常显锁定。"));
        }
        self.check_scope(&pin.scope).await?;
        if self.gestures.lock().unwrap().contains_key(&pin.id) {
            return Err(AppError::new("busy", "请先结束拖动。", true));
        }
        let _lifecycle = self.lifecycle.lock().await;
        {
            let mut store = self.store.lock().unwrap();
            let mut next = store.layout.clone();
            let target = next.pins.get_mut(&pin.id).ok_or_else(AppError::stale)?;
            target.always_on_top = enabled;
            store.save(next)?;
        }
        let updated = {
            let mut views = self.views.lock().unwrap();
            views.get_mut(&pin.id).map(|view| {
                view.always_on_top = enabled;
                view.revision = self.next();
                view.clone()
            })
        };
        let _ = self.app.emit_to("main", "desktop-widgets-changed", ());
        if let Some(view) = updated {
            self.notify(view);
            self.schedule_hosts();
            // 取消常显或开启常显会切换宿主窗口；同步后把这张卡片临时提到最前面，
            // 避免在重叠位置或其它窗口后面“像消失了一样”。
            self.schedule_raise_pin(pin.id.clone());
        }
        Ok(enabled)
    }
    /// 在桌面直接切换数据看板类型：保留卡片位置与尺寸，只换成本家庭的另一张看板。
    pub async fn switch_data(&self, window: &WebviewWindow, id: Option<&str>, kind: String) -> Result<()> {
        let pin = self.pin_for_window(window, id)?;
        if pin.kind != PinKind::Data {
            return Err(AppError::invalid("只有数据看板卡片可以切换类型。"));
        }
        let did = data_pin_did(&kind).ok_or_else(|| AppError::invalid("不支持的数据看板。"))?;
        if pin.did == did {
            return Ok(());
        }
        self.check_scope(&pin.scope).await?;
        if self.gestures.lock().unwrap().contains_key(&pin.id) {
            return Err(AppError::new("busy", "请先结束拖动。", true));
        }
        {
            let mut store = self.store.lock().unwrap();
            let mut next = store.layout.clone();
            if next.pins.values().any(|other| {
                other.id != pin.id
                    && other.scope == pin.scope
                    && other.home_id == pin.home_id
                    && other.did == did
            }) {
                return Err(AppError::invalid("这张看板已经固定在桌面上了。"));
            }
            let target = next.pins.get_mut(&pin.id).ok_or_else(AppError::stale)?;
            target.did = did.clone();
            target.fingerprint = did;
            target.name = data_pin_name(&kind).into();
            store.save(next)?;
        }
        // 刚拉过看板历史就直接换上新指标，切换不需要再等一轮云端取数；没有缓存时先放类型占位。
        let cached = self
            .dashboard_cache
            .lock()
            .await
            .get(&format!("{}\n{}", pin.scope, pin.home_id))
            .map(|entry| entry.history.clone());
        let updated = {
            let mut views = self.views.lock().unwrap();
            views.get_mut(&pin.id).map(|view| {
                view.data = Some(match &cached {
                    Some(history) => data_snapshot(history, &kind),
                    None => serde_json::json!({"kind": kind}),
                });
                view.error = None;
                view.revision = self.next();
                view.clone()
            })
        };
        let _ = self.app.emit_to("main", "desktop-widgets-changed", ());
        if let Some(view) = updated {
            self.notify(view);
            // 视图已原地写回 views，notify 比较新旧视图相同会提前返回；显式同步宿主帧，卡片立即换成本次选中的指标。
            self.schedule_hosts();
        }
        self.schedule_refresh(&pin.scope, &pin.home_id);
        Ok(())
    }
    /// 数据看板组件的「立即刷新」：绕过 2 分钟缓存，重新向云端要一遍看板历史。
    pub async fn refresh_data(&self, window: &WebviewWindow, id: Option<&str>) -> Result<()> {
        let pin = self.pin_for_window(window, id)?;
        if pin.kind != PinKind::Data {
            return Err(AppError::invalid("只有数据看板卡片可以刷新数据。"));
        }
        self.check_scope(&pin.scope).await?;
        let key = format!("{}\n{}", pin.scope, pin.home_id);
        self.dashboard_cache.lock().await.remove(&key);
        self.refresh_home(&pin.scope, &pin.home_id).await;
        // 另一轮刷新正占着这个家庭时，直接调用会立刻返回；补一次延迟刷新保证手动刷新不丢。
        if !self.dashboard_cache.lock().await.contains_key(&key) {
            self.schedule_refresh(&pin.scope, &pin.home_id);
        }
        Ok(())
    }
    pub async fn unpin(&self, id: &str) -> Result<()> {
        let _lifecycle = self.lifecycle.lock().await;
        let scope = self.app.state::<AppState>().account_scope().await?;
        let pin = {
            let mut store = self.store.lock().unwrap();
            let p = store
                .layout
                .pins
                .get(id)
                .filter(|p| p.scope == scope)
                .cloned()
                .ok_or_else(AppError::stale)?;
            let mut next = store.layout.clone();
            next.pins.remove(id);
            store.save(next)?;
            p
        };
        platform::forget_widget(&pin.id);
        self.views.lock().unwrap().remove(&pin.id);
        self.gestures.lock().unwrap().remove(&pin.id);
        self.stop_monitor_session(&pin.id);
        let homes: std::collections::HashSet<_> = self
            .store
            .lock()
            .unwrap()
            .layout
            .pins
            .values()
            .filter(|p| p.scope == scope)
            .map(|p| format!("{}\n{}", scope, p.home_id))
            .collect();
        self.contexts
            .lock()
            .await
            .retain(|key, _| homes.contains(key));
        self.refresh_deadlines
            .lock()
            .unwrap()
            .retain(|key, _| homes.contains(key));
        self.failures
            .lock()
            .unwrap()
            .retain(|key, _| homes.contains(key));
        let _ = self.app.emit_to("main", "desktop-widgets-changed", ());
        self.schedule_hosts();
        Ok(())
    }
    fn schedule_raise_pin(&self, id: String) {
        let app = self.app.clone();
        tauri::async_runtime::spawn(async move {
            for _ in 0..10 {
                tokio::time::sleep(Duration::from_millis(40)).await;
                let Some(w) = app.try_state::<Arc<Widgets>>() else { return };
                let label = w
                    .hosts
                    .lock()
                    .unwrap()
                    .iter()
                    .find(|(_, host)| {
                        host.cards
                            .iter()
                            .any(|card| card.view.id == id && card.interactive)
                    })
                    .map(|(label, _)| label.clone());
                if let Some(label) = label {
                    if let Some(window) = app.get_webview_window(&label) {
                        let _ = platform::raise_window(&window);
                    }
                    return;
                }
            }
        });
    }
    fn schedule_refresh(&self, scope: &str, home: &str) {
        let w = self.app.state::<Arc<Widgets>>().inner().clone();
        let scope = scope.to_string();
        let home = home.to_string();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(30)).await;
            w.refresh_home(&scope, &home).await;
        });
    }
    async fn refresh_all(&self) {
        let Ok(scope) = self.current_scope() else {
            return;
        };
        let homes: std::collections::BTreeSet<_> = self
            .store
            .lock()
            .unwrap()
            .layout
            .pins
            .values()
            .filter(|p| p.scope == scope)
            .map(|p| p.home_id.clone())
            .collect();
        for home in homes {
            self.refresh_home(&scope, &home).await;
        }
    }
    /// 数据看板组件的数据来源：和首页看板共用同一份云端统计，按 2 分钟缓存；
    /// 刷新失败时退回上一份快照，卡片不会突然空掉。
    async fn dashboard_history_cached(
        &self,
        context: &AppState,
        scope: &str,
        home: &str,
        generation: u64,
    ) -> Result<crate::dashboard::History> {
        let key = format!("{scope}\n{home}");
        let fresh = self
            .dashboard_cache
            .lock()
            .await
            .get(&key)
            .filter(|entry| entry.at.elapsed() < DASHBOARD_TTL)
            .map(|entry| entry.history.clone());
        if let Some(history) = fresh {
            return Ok(history);
        }
        match context
            .dashboard_history(home.to_string(), generation, 72)
            .await
        {
            Ok(history) => {
                self.dashboard_cache.lock().await.insert(
                    key,
                    CachedDashboard {
                        at: Instant::now(),
                        history: history.clone(),
                    },
                );
                Ok(history)
            }
            Err(error) => {
                if let Some(stale) = self
                    .dashboard_cache
                    .lock()
                    .await
                    .get(&key)
                    .map(|entry| entry.history.clone())
                {
                    Ok(stale)
                } else {
                    Err(error)
                }
            }
        }
    }
    pub async fn refresh_home(&self, scope: &str, home: &str) {
        let retry_key = format!("{scope}\n{home}");
        if !self
            .refresh_flights
            .lock()
            .unwrap()
            .insert(retry_key.clone())
        {
            return;
        }
        let _flight = RefreshFlight {
            key: retry_key.clone(),
            flights: &self.refresh_flights,
        };
        if self
            .failures
            .lock()
            .unwrap()
            .get(&retry_key)
            .is_some_and(|(next, _)| *next > Instant::now())
        {
            return;
        }
        let resources=self.app.state::<Arc<crate::resources::Resources>>();
        let pins: Vec<_> = self
            .active_pins(scope)
            .into_iter()
            .filter(|p| p.home_id == home && resources.card_visible(&p.id))
            .collect();
        if pins.is_empty() {
            return;
        }
        let has_data = pins.iter().any(|p| p.kind == PinKind::Data);
        let has_monitor = pins.iter().any(|p| p.kind == PinKind::Monitor);
        let revision = self.revision.load(Ordering::Acquire);
        let trace = crate::mcp_core::metrics::Trace::new("desktop_card_refresh");
        let result = trace
            .scope(async {
                let context = self.context(scope, home).await?;
                let devices = context.context_devices().await?;
                let (_, generation) = context.context_identity().await?;
                let ids: Vec<_> = pins
                    .iter()
                    .filter(|p| p.kind == PinKind::Device)
                    .map(|p| p.did.clone())
                    .collect();
                let mut report = context.home_cards_for(home, generation, &ids).await?;
                let resources=self.app.state::<Arc<crate::resources::Resources>>();
                let large_ids=pins.iter().filter(|p|p.kind==PinKind::Device && p.geometry.size==crate::preferences::CardSize::Large && resources.card_visible(&p.id)).map(|p|p.did.clone()).collect();
                report.presentations=match context.home_card_presentations(home.into(),generation,large_ids).await {
                    Ok(updates) => updates,
                    Err(error) if !matches!(error.kind.as_str(), "authExpired" | "staleContext") => vec![],
                    Err(error) => return Err(error),
                };
                let dashboard = if has_data {
                    Some(self.dashboard_history_cached(&context, scope, home, generation).await)
                } else {
                    None
                };
                // 监控卡片的切换菜单：账号下（本家庭 + 共享家庭）所有可监看的摄像头，
                // 去掉各家庭在监控墙里明确排除的。
                let monitor_account = if has_monitor {
                    let account = self.app.state::<AppState>().monitor_catalog_view(false).await?;
                    let mut catalog = Vec::new();
                    let mut by_did: HashMap<String, Device> = HashMap::new();
                    let mut homes = std::collections::HashSet::new();
                    for household in account.homes {
                        if household.error.is_some() {
                            continue;
                        }
                        homes.insert(household.home.id.clone());
                        let excluded: std::collections::HashSet<String> =
                            household.excluded_device_ids.into_iter().collect();
                        let home_id = household.home.id;
                        for device in household.devices {
                            if excluded.contains(&device.did)
                                || !crate::monitor::eligible(&device)
                                || by_did.contains_key(&device.did)
                            {
                                continue;
                            }
                            catalog.push(serde_json::json!({
                                "did": device.did,
                                "name": device.name,
                                "model": device.model,
                                "roomName": device.room_name,
                                "online": device.online,
                                "sharedReadOnly": device.shared_read_only,
                                "homeId": home_id,
                            }));
                            by_did.insert(device.did.clone(), device);
                        }
                    }
                    Some(MonitorAccount {
                        catalog,
                        devices: by_did,
                        homes,
                    })
                } else {
                    None
                };
                self.check_scope(scope).await?;
                Ok::<_, AppError>((devices, report, dashboard, generation, monitor_account))
            })
            .await;
        self.sample(trace.result("refresh", None));
        {
            let now = self.started.elapsed().as_millis() as u64;
            let mut deadlines = self.refresh_deadlines.lock().unwrap();
            let d = deadlines.entry(retry_key.clone()).or_default();
            if result.is_ok() {
                d.success(now);
            }
        }
        {
            let mut failures = self.failures.lock().unwrap();
            if result.is_ok() {
                failures.remove(&retry_key);
            } else {
                let attempts = failures
                    .get(&retry_key)
                    .map(|(_, n)| n + 1)
                    .unwrap_or(1)
                    .min(4);
                failures.insert(
                    retry_key,
                    (
                        Instant::now() + Duration::from_secs((2u64 << attempts).min(30)),
                        attempts,
                    ),
                );
            }
        }
        if self.check_scope(scope).await.is_err() {
            return;
        }
        for pin in pins {
            if !self.store.lock().unwrap().layout.pins.contains_key(&pin.id) {
                continue;
            }
            let previous = self.views.lock().unwrap().get(&pin.id).cloned();
            if previous
                .as_ref()
                .is_some_and(|p| p.revision > revision || p.pending.is_some())
            {
                continue;
            }
            let mut view = previous.unwrap_or(View {
                id: pin.id.clone(),
                home_id: home.into(),
                revision: 0,
                device: None,
                card: None,
                status: None,
                presentation: None,
                presentation_stale: false,
                control_intent:None,
                group_intent:None,
                pending: None,
                origin: None,
                error: None,
                data: (pin.kind == PinKind::Data).then(|| {
                    serde_json::json!({"kind": pin.data_kind().unwrap_or_default()})
                }),
                monitor: (pin.kind == PinKind::Monitor)
                    .then(|| serde_json::json!({"kind": "monitor", "catalog": []})),
                geometry: pin.geometry.clone(),
                always_on_top: pin.kind == PinKind::Monitor && pin.always_on_top,
            });
            view.revision = self.next();
            if pin.kind == PinKind::Data {
                // 还没有拿到真实历史时，占位快照只用来告诉前端看板类型，不能当成有效数据。
                if view
                    .data
                    .as_ref()
                    .is_some_and(|value| value.get("fetchedAt").is_none())
                {
                    view.data = None;
                }
                match &result {
                    Ok((_, _, Some(Ok(history)), _, _)) => {
                        view.data = Some(data_snapshot(
                            history,
                            pin.data_kind().unwrap_or_default(),
                        ));
                        view.error = None;
                    }
                    Ok((_, _, Some(Err(error)), _, _)) => {
                        // 保留上一份快照，只在没有旧数据时把错误抛给卡片显示。
                        if view.data.is_none() {
                            view.error = Some(error.clone());
                        }
                    }
                    _ => {}
                }
                view.device = None;
                view.card = None;
                view.status = None;
                view.presentation = None;
                view.presentation_stale = false;
                self.notify(view);
                continue;
            }
            if pin.kind == PinKind::Monitor {
                view.data = None;
                match &result {
                    Ok((_, _, _, generation, Some(account))) => {
                        view.monitor = Some(monitor_snapshot(
                            *generation,
                            account.catalog.clone(),
                        ));
                        view.home_id = pin.home_id.clone();
                        let device = account
                            .devices
                            .get(&pin.did)
                            .filter(|d| {
                                crate::widget_layout::device_fingerprint(d) == pin.fingerprint
                            })
                            .cloned();
                        // 监控卡片可播放账号下任一家庭（含共享家庭）的摄像头。
                        let current = account.homes.contains(&pin.home_id);
                        if device.is_some() && !current {
                            view.device = None;
                            view.error = Some(AppError::new(
                                "staleContext",
                                "请先在米家切换到该监控所在家庭。",
                                false,
                            ));
                        } else {
                            view.error = if device.is_none() {
                                Some(AppError::new(
                                    "deviceUnavailable",
                                    "设备不可用，请重新固定。",
                                    false,
                                ))
                            } else {
                                None
                            };
                            view.device = device;
                        }
                    }
                    Err(e) => {
                        view.error = Some(e.clone());
                    }
                    // 没有监控卡片时不会走到这里；保险起见给一个空目录，避免旧逻辑退化成无菜单。
                    Ok((_, _, _, _, None)) => {
                        view.monitor = Some(monitor_snapshot(0, vec![]));
                        view.device = None;
                    }
                }
                view.card = None;
                view.status = None;
                view.presentation = None;
                view.presentation_stale = false;
                view.control_intent = None;
                self.notify(view);
                continue;
            }
            view.data = None;
            view.monitor = None;
            match &result {
                Ok((devices, report, _, _, _)) => {
                    let device = devices
                        .iter()
                        .find(|d| {
                            d.did == pin.did
                                && crate::widget_layout::device_fingerprint(d) == pin.fingerprint
                        })
                        .cloned();
                    view.error = if device.is_none() {
                        Some(AppError::new(
                            "deviceUnavailable",
                            "设备不可用，请重新固定。",
                            false,
                        ))
                    } else {
                        None
                    };
                    let status = report.statuses.iter().find(|s| s.did == pin.did);
                    if status.is_some() || view.status.is_none() || device.as_ref().is_none_or(|d| !d.online) {
                        view.card = report.cards.iter().find(|c| c.did == pin.did).cloned();
                        view.status = status.cloned();
                    }
                    view.device = device;
                    if view.device.as_ref().is_none_or(|d| !d.online || d.shared_read_only) {
                        view.control_intent = None;
                    }
                    if view.device.is_none() {
                        view.presentation = None;
                        view.presentation_stale = false;
                    } else if let Some(update) = report.presentations.iter().find(|p|p.did==pin.did) {
                        view.presentation = update.presentation.clone();
                        view.presentation_stale = false;
                    } else {
                        view.presentation_stale = true;
                    }
                }
                Err(e) => {
                    view.error = Some(e.clone());
                }
            }
            self.notify(view);
        }
    }
    pub fn publish_presentation(&self,result:&crate::home_cards::presentation::CardControlResult) {
        let views:Vec<_>=self.views.lock().unwrap().values().filter(|v|v.home_id==result.home_id && v.device.as_ref().is_some_and(|d|d.did==result.did)).cloned().collect();
        for mut view in views {
            if result.submitted || result.confirmation.is_some() {view.control_intent=Some(result.clone());view.revision=self.next();self.notify(view);continue;}
            if view.presentation.as_ref().zip(result.presentation.as_ref()).is_some_and(|(a,b)|a.revision>b.revision) {continue;}
            view.presentation=result.presentation.clone();view.card=result.card.clone();view.status=result.status.clone();view.error=None;view.revision=self.next();self.notify(view);
        }
        let _=self.app.emit_to("main","home-card-presentation",result);
    }
    pub fn publish_switch_group(&self,result:&crate::home_cards::switch_group::GroupResult){
        let views:Vec<_>=self.views.lock().unwrap().values().filter(|v|v.home_id==result.home_id&&v.device.as_ref().is_some_and(|d|d.did==result.card.did)).cloned().collect();
        for mut view in views{view.card=Some(result.card.clone());view.group_intent=Some(result.clone());view.revision=self.next();self.notify(view);}
        let _=self.app.emit_to("main","switch-group-result",result);
    }
    pub async fn control(
        &self,
        home: &str,
        did: &str,
        intent: String,
        confirm: bool,
        origin: String,
        pin_binding: Option<Pin>,
    ) -> Result<HomeCardResult> {
        let scope = self.app.state::<AppState>().account_scope().await?;
        let context = self.context(&scope, home).await?;
        let (_, generation) = context.context_identity().await?;
        let device = context
            .context_devices()
            .await?
            .into_iter()
            .find(|d| d.did == did)
            .ok_or_else(AppError::stale)?;
        if pin_binding.as_ref().is_some_and(|p| p.kind != PinKind::Device) {
            return Err(AppError::invalid("数据看板组件不支持设备控制。"));
        }
        if pin_binding.as_ref().is_some_and(|p| {
            p.scope != scope
                || p.home_id != home
                || p.did != did
                || p.fingerprint != crate::widget_layout::device_fingerprint(&device)
        }) {
            return Err(AppError::new(
                "deviceUnavailable",
                "设备路由已变化，请重新固定。",
                false,
            ));
        }
        let target = context
            .home_cards_for(home, generation, &[did.into()])
            .await?
            .cards
            .into_iter()
            .find(|c| c.did == did);
        let related = |v: &View| {
            v.home_id == home
                && v.device
                    .as_ref()
                    .is_some_and(|d| d.control_did() == device.control_did())
                && v.card.as_ref().zip(target.as_ref()).is_some_and(|(a, b)| {
                    a.binding.siid == b.binding.siid && a.binding.piid == b.binding.piid
                })
        };
        let key = format!(
            "{scope}\n{home}\n{}\n{:?}",
            device.control_did(),
            target.as_ref().map(|c| (&c.binding.siid, &c.binding.piid))
        );
        // A confirmation is an observation of an existing intent, not a new
        // write. It must never take ownership from a newer queued operation.
        let version = {
            let mut versions = self.operation_versions.lock().unwrap();
            if confirm {
                versions.get(&key).copied().unwrap_or(0)
            } else {
                let version = self.next();
                versions.insert(key.clone(), version);
                version
            }
        };
        let may_publish = !confirm
            || !self
                .views
                .lock()
                .unwrap()
                .values()
                .any(|v| related(v) && v.pending.is_some());
        if !confirm {
            let views: Vec<_> = self
                .views
                .lock()
                .unwrap()
                .values()
                .filter(|v| related(v))
                .cloned()
                .collect();
            for mut view in views {
                if related(&view) {
                    view.pending = Some(intent.clone());
                    view.origin = Some(origin.clone());
                    view.revision = version;
                    self.notify(view);
                }
            }
            if self
                .app
                .state::<Arc<crate::resources::Resources>>()
                .visible("main")
            {
                let _ = self.app.emit_to(
                "main",
                "desktop-card-intent",
                serde_json::json!({"homeId":home,"did":did,"intent":intent,"revision":version,"origin":origin}),
            );
            }
        }
        let confirmation_fields=target.as_ref().map(|c|vec![format!("{}:{}",c.binding.siid,c.binding.piid)]).unwrap_or_default();
        let future = async {
            if crate::camera::category_supported(&device) && matches!(intent.as_str(), "on" | "off")
            {
                let state = context
                    .camera_power(home.into(), generation, did.into())
                    .await?;
                let desired = intent == "on";
                let (verified, actual) = if confirm {
                    (state.awake == Some(desired), state.awake)
                } else {
                    let expected = state.awake.ok_or_else(|| {
                        AppError::new("unavailable", "摄像机状态暂不可用。", true)
                    })?;
                    let changed = context
                        .change_camera_power(home.into(), generation, did.into(), desired, expected)
                        .await?;
                    (changed.confirmed, changed.report.awake)
                };
                context.invalidate_home_card(home, generation, did).await?;
                let report = context
                    .home_cards_for(home, generation, &[did.into()])
                    .await?;
                Ok(HomeCardResult {
                    verified,
                    message: if verified {
                        "设备回读与目标一致。"
                    } else {
                        "操作仍待确认。"
                    }
                    .into(),
                    card: report.cards.into_iter().find(|c| c.did == did),
                    status: report.statuses.into_iter().find(|s| s.did == did),
                    actual: actual.map(|on| if on { "on" } else { "off" }.into()),
                })
            } else {
                context
                    .change_home_card(home.into(), generation, did.into(), intent, confirm)
                    .await
            }
        };
        let trace = crate::mcp_core::metrics::Trace::new("desktop_card_control");
        // UI submissions share a physical-device lane; verification runs outside it.
        // Separate key targets remain independent and no action is replayed.
        let future = Box::pin(future);
        let result = if confirm{trace.scope(context.with_ui_readback(home,generation,did,confirmation_fields,future)).await}else{trace.scope(context.with_ui_control(home,generation,did,future)).await};
        self.sample(trace.result("control", None));
        if self.check_scope(&scope).await.is_err() {
            return Err(AppError::stale());
        }
        if may_publish
            && self
                .operation_versions
                .lock()
                .unwrap()
                .get(&key)
                .copied()
                .unwrap_or(0)
                == version
        {
            let views: Vec<_> = self
                .views
                .lock()
                .unwrap()
                .values()
                .filter(|v| related(v))
                .cloned()
                .collect();
            for mut view in views {
                view.revision = self.next();
                view.pending = None;
                view.origin = Some(origin.clone());
                match &result {
                    Ok(reply) => {
                        if view.device.as_ref().is_some_and(|d| d.did == did) {
                            view.card = reply.card.clone().or(view.card);
                            view.status = reply.status.clone().or(view.status);
                        } else if let Some((own, source)) =
                            view.card.as_mut().zip(reply.card.as_ref())
                        {
                            own.selected = source.selected;
                            own.highlight = source.highlight;
                        }
                        view.error = None;
                    }
                    Err(e) => {
                        view.error = Some(e.clone());
                    }
                }
                self.notify(view);
            }
            if self
                .app
                .state::<Arc<crate::resources::Resources>>()
                .visible("main")
            {
                let _=self.app.emit_to("main","desktop-card-result",serde_json::json!({"homeId":home,"did":did,"revision":version,"result":result.as_ref().ok(),"error":result.as_ref().err()}));
            }
        }
        result
    }
    fn sample(&self, value: serde_json::Value) {
        let mut samples = self.samples.lock().unwrap();
        samples.push_back(value);
        while samples.len() > 32 {
            samples.pop_front();
        }
    }
    pub async fn open(&self, pin: &Pin) -> Result<()> {
        if !matches!(pin.kind, PinKind::Device | PinKind::Monitor) {
            return Err(AppError::invalid("数据看板组件没有可打开的设备页面。"));
        }
        self.check_scope(&pin.scope).await?;
        crate::app_runtime::Runtime::show_async(&self.app, "open").await?;
        self.app
            .emit_to(
                "main",
                "desktop-widget-open",
                serde_json::json!({"homeId":pin.home_id,"did":pin.did}),
            )
            .map_err(crate::app_settings::storage)
    }
    pub fn shutdown(&self) {
        self.stopped.store(true, Ordering::Release);
        platform::stop();
        let labels: Vec<_> = self.hosts.lock().unwrap().keys().cloned().collect();
        for label in labels {
            self.release_host(&label);
        }
    }
}

/// 小组件面板是独立窗口，但在后端眼里它和主窗口一样是「宿主」：看板固定、
/// 摄像头固定和取消固定都得从这里发起。
fn gallery_host(label: &str) -> bool {
    label == "main" || label == crate::widgets_gallery::LABEL
}

fn main_only(window: &WebviewWindow) -> Result<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(AppError::new(
            "permissionDenied",
            "此操作仅供主窗口使用。",
            false,
        ))
    }
}

fn gallery_allowed(window: &WebviewWindow) -> Result<()> {
    if gallery_host(window.label()) {
        Ok(())
    } else {
        Err(AppError::new(
            "permissionDenied",
            "此操作仅供主窗口和小组件面板使用。",
            false,
        ))
    }
}

/// 面板要自己摆出「已经固定了什么、还能固定什么」，所以主窗口那套家庭与设备
/// 快照得由后端直接给一份：面板不用为了列摄像头去把首页整个载入一遍。
#[tauri::command]
pub async fn widget_gallery_catalog(
    window: WebviewWindow,
    app: tauri::AppHandle,
) -> Result<serde_json::Value> {
    gallery_allowed(&window)?;
    let state = app.state::<AppState>();
    let (home_id, generation) = state.context_identity().await?;
    let devices = state.context_devices().await?;
    Ok(serde_json::json!({
        "homeId": home_id,
        "generation": generation,
        "devices": devices,
    }))
}
/// Reconcile the host's actual CSS viewport with its monitor's DIP space.
#[tauri::command]
pub async fn desktop_widget_viewport(
    window: WebviewWindow,
    app: tauri::AppHandle,
    css_width: f64,
    reduced_motion: Option<bool>,
    revision: Option<u64>,
) -> Result<hosts::Viewport> {
    let w = app.state::<Arc<Widgets>>();
    w.check_scope(&w.current_scope()?).await?;
    let _host_flight = w.host_flight.lock().await;
    if let Some(reduced) = reduced_motion {
        if w.reduced_motion.swap(reduced, Ordering::AcqRel) != reduced {
            w.schedule_hosts();
        }
    }
    let viewport = w.host_snapshot(&window)?.viewport;
    if !css_width.is_finite() || !(1. ..=32768.).contains(&css_width) {
        return Err(AppError::invalid("组件视口尺寸无效。"));
    }
    if (css_width - viewport.width).abs() > 1.25 {
        let next = (w
            .zooms
            .lock()
            .unwrap()
            .get(window.label())
            .copied()
            .unwrap_or(1.)
            * css_width
            / viewport.width)
            .clamp(0.2, 5.);
        window
            .set_zoom(next)
            .map_err(crate::app_settings::storage)?;
        w.zooms.lock().unwrap().insert(window.label().into(), next);
    }
    if (css_width - viewport.width).abs() <= 1.25 {
        let host = w.hosts.lock().unwrap().get_mut(window.label()).and_then(|host| {
            // A page reporting an older revision is still the page that will
            // paint this host; refusing it left the card permanently hidden.
            if revision.is_some_and(|revision| revision > host.revision) { return None; }
            host.ready = true;
            Some(host.clone())
        });
        if let Some(host) = host.filter(|h| h.ready && h.has_content()) {
            diag::write(format!(
                "viewport_ready {} css={css_width} revision={revision:?}",
                window.label()
            ));
            platform::set_host_region(&window, &host.region_rects())?;
            platform::show(&window)?;
            w.register_host_targets(&window, &host);
        }
    }
    Ok(viewport)
}
impl Widgets {
    async fn large_available(&self, pin: &Pin) -> Result<bool> {
        if pin.kind == PinKind::Monitor {
            // 监控画面不依赖设备卡片的大卡片布局，任意摄像头都能放大看。
            self.check_scope(&pin.scope).await?;
            return Ok(true);
        }
        if pin.kind != PinKind::Device {
            return Ok(false);
        }
        self.check_scope(&pin.scope).await?;
        let context = self.context(&pin.scope, &pin.home_id).await?;
        let (_, generation) = context.context_identity().await?;
        if !context.context_devices().await?.iter().any(|d|
            d.did == pin.did && crate::widget_layout::device_fingerprint(d) == pin.fingerprint)
        { return Err(AppError::stale()); }
        let result = context.home_card_large_available(&pin.home_id, generation, &pin.did).await?;
        self.check_scope(&pin.scope).await?;
        Ok(result)
    }
}

#[tauri::command]
pub async fn desktop_widget_large_available(window: WebviewWindow, app: tauri::AppHandle, widget_id: String) -> Result<bool> {
    let w = app.state::<Arc<Widgets>>();
    let pin = w.pin_for_window(&window, Some(&widget_id))?;
    w.large_available(&pin).await
}

#[tauri::command]
pub async fn desktop_widget_geometry(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    geometry: Option<Geometry>,
    size: Option<crate::preferences::CardSize>,
) -> Result<Geometry> {
    let w = app.state::<Arc<Widgets>>();
    let pin = w.pin_for_window(&window, widget_id.as_deref())?;
    w.check_scope(&pin.scope).await?;
    if w.gestures.lock().unwrap().contains_key(&pin.id) {
        return Err(AppError::new("busy", "请先结束拖动。", true));
    }
    let mut geometry = geometry.unwrap_or_else(|| pin.geometry.clone());
    if let Some(size) = size {
        geometry.size = size;
    }
    if pin.kind == PinKind::Data && geometry.size == crate::preferences::CardSize::Large {
        return Err(AppError::invalid("数据看板卡片只支持中卡片和小卡片。"));
    }
    if geometry.size == crate::preferences::CardSize::Large && geometry.size != pin.geometry.size {
        if !w.large_available(&pin).await? { return Err(AppError::invalid("此设备没有可用的大卡片布局。")); }
        let current = w.pin_for_window(&window, widget_id.as_deref())?;
        if current.id != pin.id || current.fingerprint != pin.fingerprint || current.geometry != pin.geometry {
            return Err(AppError::stale());
        }
        if w.gestures.lock().unwrap().contains_key(&pin.id) {
            return Err(AppError::new("busy", "请先结束拖动。", true));
        }
    }
    let resize = size.is_some() || geometry.size != pin.geometry.size;
    w.commit_drop(&pin.id, &geometry, resize)?;
    let actual = w.store.lock().unwrap().layout.pins[&pin.id]
        .geometry
        .clone();
    w.schedule_hosts();
    if actual.size==crate::preferences::CardSize::Large {w.schedule_refresh(&pin.scope,&pin.home_id);}
    Ok(actual)
}
#[tauri::command]
pub async fn desktop_widget_menu(
    window: WebviewWindow,
    app: tauri::AppHandle,
    rect: Option<crate::widget_layout::MenuRect>,
) -> Result<()> {
    let w = app.state::<Arc<Widgets>>();
    w.check_scope(&w.current_scope()?).await?;
    let _host_flight = w.host_flight.lock().await;
    {
        let mut hosts = w.hosts.lock().unwrap();
        let host = hosts.get_mut(window.label()).ok_or_else(AppError::stale)?;
        host.menu = match rect {
            Some(r) if !host.cards.is_empty() => {
                r.validate(host.viewport.width, host.viewport.height)?;
                Some(crate::widget_layout::PixelRect {
                    x: host.bounds.x + r.x * host.viewport.scale,
                    y: host.bounds.y + r.y * host.viewport.scale,
                    width: r.width * host.viewport.scale,
                    height: r.height * host.viewport.scale,
                })
            }
            _ => None,
        };
    }
    let host = w
        .hosts
        .lock()
        .unwrap()
        .get(window.label())
        .cloned()
        .ok_or_else(AppError::stale)?;
    platform::set_host_region(&window, &host.region_rects())?;
    w.register_host_targets(&window, &host);
    Ok(())
}
#[tauri::command]
pub async fn desktop_widget_diagnostics(
    window: WebviewWindow,
    app: tauri::AppHandle,
) -> Result<serde_json::Value> {
    main_only(&window)?;
    let w = app.state::<Arc<Widgets>>();
    let support = w.support().await;
    let hosts:Vec<_>=w.hosts.lock().unwrap().iter().filter_map(|(label,h)|app.get_webview_window(label).map(|window|serde_json::json!({"label":label,"cards":h.cards.len(),"viewport":h.viewport,"host":platform::diagnostics(&window)}))).collect();
    Ok(
        serde_json::json!({"supported":support.supported,"hosts":hosts,"monitors":platform::monitors(),"cache":app.state::<AppState>().home_card_metrics(),"samples":*w.samples.lock().unwrap(),"frontend":app.state::<crate::desktop_idle::Idle>().status(),"visibility":crate::resources::visibility_diagnostics(&window),"resources":app.state::<Arc<crate::resources::Resources>>().diagnostics()}),
    )
}
#[tauri::command]
pub async fn desktop_widget_support(
    window: WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Support> {
    gallery_allowed(&window)?;
    Ok(app.state::<Arc<Widgets>>().support().await)
}
#[tauri::command]
pub async fn desktop_widget_pin(
    window: WebviewWindow,
    app: tauri::AppHandle,
    home_id: String,
    generation: u64,
    did: String,
) -> Result<Support> {
    main_only(&window)?;
    app.state::<Arc<Widgets>>()
        .pin(home_id, generation, did)
        .await
}
#[tauri::command]
pub async fn desktop_widget_pin_data(
    window: WebviewWindow,
    app: tauri::AppHandle,
    home_id: String,
    generation: u64,
    kind: String,
) -> Result<Support> {
    gallery_allowed(&window)?;
    app.state::<Arc<Widgets>>()
        .pin_data(home_id, generation, kind)
        .await
}
#[tauri::command]
pub async fn desktop_widget_switch_data(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    kind: String,
) -> Result<()> {
    let w = app.state::<Arc<Widgets>>();
    w.switch_data(&window, widget_id.as_deref(), kind).await
}
#[tauri::command]
pub async fn desktop_widget_data_refresh(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
) -> Result<()> {
    let w = app.state::<Arc<Widgets>>();
    w.refresh_data(&window, widget_id.as_deref()).await
}
#[tauri::command]
pub async fn desktop_widget_pin_monitor(
    window: WebviewWindow,
    app: tauri::AppHandle,
    home_id: String,
    generation: u64,
    did: String,
) -> Result<Support> {
    gallery_allowed(&window)?;
    app.state::<Arc<Widgets>>()
        .pin_monitor(home_id, generation, did)
        .await
}
#[tauri::command]
pub async fn desktop_widget_switch_monitor(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    did: String,
) -> Result<()> {
    let w = app.state::<Arc<Widgets>>();
    w.switch_monitor(&window, widget_id.as_deref(), did).await
}
#[tauri::command]
pub async fn desktop_widget_monitor_always_on_top(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    enabled: bool,
) -> Result<bool> {
    let w = app.state::<Arc<Widgets>>();
    w.set_monitor_always_on_top(&window, widget_id.as_deref(), enabled).await
}
/// 监控卡片的视频会话：只能是该卡片固定着的那台摄像头，并且落在卡片自己的注册表里。
async fn widget_monitor_state(
    w: &Widgets,
    window: &WebviewWindow,
    widget_id: Option<&str>,
    home_id: &str,
    did: &str,
    generation: u64,
) -> Result<Arc<AppState>> {
    let pin = w.pin_for_window(window, widget_id)?;
    if pin.kind != PinKind::Monitor || pin.home_id != home_id || pin.did != did {
        return Err(AppError::new(
            "permissionDenied",
            "监控卡片只能操作自己固定的摄像头。",
            false,
        ));
    }
    w.monitor_state(&pin.scope, &pin.home_id, &pin.id, generation)
        .await
}
#[tauri::command]
pub async fn desktop_widget_monitor_create(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    home_id: String,
    generation: u64,
    dids: Vec<String>,
) -> Result<String> {
    let w = app.state::<Arc<Widgets>>();
    let pin = w.pin_for_window(&window, widget_id.as_deref())?;
    if pin.kind != PinKind::Monitor {
        return Err(AppError::invalid("只有监控卡片可以连接视频。"));
    }
    if home_id != pin.home_id || dids.len() != 1 || dids[0] != pin.did {
        return Err(AppError::new(
            "permissionDenied",
            "监控卡片只能连接自己固定的摄像头。",
            false,
        ));
    }
    let state = w
        .monitor_state(&pin.scope, &pin.home_id, &pin.id, generation)
        .await?;
    state.create_widget_monitor(home_id, generation, dids).await
}
#[tauri::command]
pub async fn desktop_widget_monitor_read(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    home_id: String,
    generation: u64,
    viewer_id: String,
) -> Result<Vec<crate::monitor::Row>> {
    let w = app.state::<Arc<Widgets>>();
    let pin = w.pin_for_window(&window, widget_id.as_deref())?;
    if pin.kind != PinKind::Monitor || pin.home_id != home_id {
        return Err(AppError::stale());
    }
    let state = w
        .monitor_state(&pin.scope, &pin.home_id, &pin.id, generation)
        .await?;
    state.read_monitor(home_id, generation, viewer_id).await
}
#[tauri::command]
pub async fn desktop_widget_monitor_retry(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    home_id: String,
    generation: u64,
    viewer_id: String,
    did: String,
) -> Result<()> {
    let w = app.state::<Arc<Widgets>>();
    let pin = w.pin_for_window(&window, widget_id.as_deref())?;
    if pin.kind != PinKind::Monitor || pin.home_id != home_id || pin.did != did {
        return Err(AppError::stale());
    }
    let state = w
        .monitor_state(&pin.scope, &pin.home_id, &pin.id, generation)
        .await?;
    state
        .retry_monitor(home_id, generation, viewer_id, did)
        .await
}
#[tauri::command]
pub async fn desktop_widget_monitor_stop(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    home_id: String,
    generation: u64,
    viewer_id: String,
) -> Result<()> {
    let w = app.state::<Arc<Widgets>>();
    // 卡片在普通宿主与常显宿主之间迁移时，旧宿主销毁卡片发出的停止命令
    // 必须仍然被允许；绝不能因为旧宿主已不再持有该卡片而拒绝，否则旧视频会泄漏。
    let pin = w.pin_for_monitor_stop(&window, widget_id.as_deref())?;
    let state = w
        .monitor_state(&pin.scope, &pin.home_id, &pin.id, generation)
        .await?;
    state.stop_monitor(home_id, generation, viewer_id).await
}
#[tauri::command]
pub async fn desktop_widget_monitor_command(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    target: crate::monitor::actions::Target,
    operation: crate::monitor::actions::Operation,
) -> Result<crate::camera::media_control::Reply> {
    let w = app.state::<Arc<Widgets>>();
    let state = widget_monitor_state(
        &w,
        &window,
        widget_id.as_deref(),
        &target.home_id,
        &target.did,
        target.generation,
    )
    .await?;
    let destination = if operation.starts_recording() {
        state.validate_monitor_media_target(&target).await?;
        Some(
            crate::desktop::camera_save_destination(crate::camera::saved_media::Kind::Recording).await?,
        )
    } else {
        None
    };
    state.monitor_command(target, operation, destination).await
}
#[tauri::command]
pub async fn desktop_widget_monitor_screenshot(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    target: crate::monitor::actions::Target,
    png: String,
) -> Result<Option<crate::camera::saved_media::SavedMedia>> {
    let w = app.state::<Arc<Widgets>>();
    let state = widget_monitor_state(
        &w,
        &window,
        widget_id.as_deref(),
        &target.home_id,
        &target.did,
        target.generation,
    )
    .await?;
    let path =
        crate::desktop::camera_save_destination(crate::camera::saved_media::Kind::Screenshot).await?;
    state
        .monitor_screenshot(target, png, path)
        .await
        .map(Some)
}
#[tauri::command]
pub async fn desktop_widget_monitor_detail_open(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    target: crate::monitor::actions::Target,
) -> Result<crate::monitor::actions::Detail> {
    let w = app.state::<Arc<Widgets>>();
    let state = widget_monitor_state(
        &w,
        &window,
        widget_id.as_deref(),
        &target.home_id,
        &target.did,
        target.generation,
    )
    .await?;
    state.monitor_detail_open(target).await
}
#[tauri::command]
pub async fn desktop_widget_monitor_detail_command(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    target: crate::monitor::actions::Target,
    lease_id: String,
    operation: crate::camera::media_control::Operation,
) -> Result<crate::camera::media_control::Reply> {
    let w = app.state::<Arc<Widgets>>();
    let state = widget_monitor_state(
        &w,
        &window,
        widget_id.as_deref(),
        &target.home_id,
        &target.did,
        target.generation,
    )
    .await?;
    state
        .monitor_detail_command(target, lease_id, operation)
        .await
}
#[tauri::command]
pub async fn desktop_widget_monitor_detail_microphone(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    target: crate::monitor::actions::Target,
    lease_id: Option<String>,
    packet: String,
) -> Result<()> {
    let w = app.state::<Arc<Widgets>>();
    let state = widget_monitor_state(
        &w,
        &window,
        widget_id.as_deref(),
        &target.home_id,
        &target.did,
        target.generation,
    )
    .await?;
    state
        .monitor_detail_microphone(target, lease_id, packet)
        .await
}
#[tauri::command]
pub async fn desktop_widget_monitor_detail_close(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    target: crate::monitor::actions::Target,
    lease_id: String,
) -> Result<()> {
    let w = app.state::<Arc<Widgets>>();
    let state = widget_monitor_state(
        &w,
        &window,
        widget_id.as_deref(),
        &target.home_id,
        &target.did,
        target.generation,
    )
    .await?;
    state.monitor_detail_close(target, lease_id).await
}
#[tauri::command]
pub async fn desktop_widget_unpin(
    window: WebviewWindow,
    app: tauri::AppHandle,
    id: Option<String>,
    widget_id: Option<String>,
) -> Result<()> {
    let w = app.state::<Arc<Widgets>>();
    let id = if gallery_host(window.label()) {
        id.ok_or_else(|| AppError::invalid("请选择组件。"))?
    } else {
        w.pin_for_window(&window, widget_id.as_deref().or(id.as_deref()))?
            .id
    };
    w.unpin(&id).await
}
#[tauri::command]
pub async fn desktop_widget_snapshot(
    window: WebviewWindow,
    app: tauri::AppHandle,
) -> Result<HostFrame> {
    let w = app.state::<Arc<Widgets>>();
    w.check_scope(&w.current_scope()?).await?;
    w.host_snapshot(&window)
}
#[tauri::command]
pub async fn desktop_widget_control(
    window: WebviewWindow,
    app: tauri::AppHandle,
    intent: String,
    confirm: Option<bool>,
    home_id: Option<String>,
    did: Option<String>,
    widget_id: Option<String>,
) -> Result<HomeCardResult> {
    let w = app.state::<Arc<Widgets>>();
    let pin = if gallery_host(window.label()) {
        None
    } else {
        Some(w.pin_for_window(&window, widget_id.as_deref())?)
    };
    let (home, did, origin) = if let Some(p) = &pin {
        if p.kind != PinKind::Device {
            return Err(AppError::invalid("数据看板组件不支持设备控制。"));
        }
        let view = w
            .views
            .lock()
            .unwrap()
            .get(&p.id)
            .cloned()
            .ok_or_else(AppError::stale)?;
        if view.error.is_some() && !confirm.unwrap_or(false) {
            return Err(AppError::stale());
        }
        (
            p.home_id.clone(),
            p.did.clone(),
            format!("{}:{}", window.label(), p.id),
        )
    } else {
        (
            home_id.ok_or_else(AppError::stale)?,
            did.ok_or_else(AppError::stale)?,
            "main".into(),
        )
    };
    if !matches!(intent.as_str(), "on" | "off" | "open" | "close" | "pause") {
        return Err(AppError::invalid("不支持的卡片操作。"));
    }
    w.control(&home, &did, intent, confirm.unwrap_or(false), origin, pin)
        .await
}
#[tauri::command]
pub async fn desktop_widget_open(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
) -> Result<()> {
    let w = app.state::<Arc<Widgets>>();
    let pin = w.pin_for_window(&window, widget_id.as_deref())?;
    if !matches!(pin.kind, PinKind::Device | PinKind::Monitor) {
        return Err(AppError::invalid("数据看板组件没有可打开的设备页面。"));
    }
    w.open(&pin).await
}
#[tauri::command]
pub async fn desktop_widget_switch_group(window:WebviewWindow,app:tauri::AppHandle,widget_id:String,group_id:String,on:bool,request_id:String,confirm_only:Option<bool>)->Result<crate::home_cards::switch_group::GroupResult>{
    let w=app.state::<Arc<Widgets>>();let pin=w.pin_for_window(&window,Some(&widget_id))?;if pin.kind!=PinKind::Device{return Err(AppError::invalid("数据看板组件不支持设备控制。"));}w.check_scope(&pin.scope).await?;
    let context=w.context(&pin.scope,&pin.home_id).await?;let (_,generation)=context.context_identity().await?;
    if !context.context_devices().await?.iter().any(|d|d.did==pin.did&&crate::widget_layout::device_fingerprint(d)==pin.fingerprint){return Err(AppError::stale());}
    let result = context.control_switch_group(pin.home_id.clone(), generation, pin.did.clone(), group_id, on, request_id, confirm_only.unwrap_or(false)).await?;
    w.check_scope(&pin.scope).await?;w.publish_switch_group(&result);Ok(result)
}
#[tauri::command]
pub async fn desktop_widget_card_control(window:WebviewWindow,app:tauri::AppHandle,widget_id:String,change:crate::home_cards::presentation::CardControlChange)->Result<crate::home_cards::presentation::CardControlResult>{
    let w=app.state::<Arc<Widgets>>();let pin=w.pin_for_window(&window,Some(&widget_id))?;
    if pin.kind!=PinKind::Device{return Err(AppError::invalid("数据看板组件不支持设备控制。"));}
    if pin.geometry.size!=crate::preferences::CardSize::Large {return Err(AppError::stale());}
    if !change.confirm_only&&w.views.lock().unwrap().get(&pin.id).is_none_or(|v|v.error.is_some()) {return Err(AppError::stale());}
    w.check_scope(&pin.scope).await?;
    let context=w.context(&pin.scope,&pin.home_id).await?;let (_,generation)=context.context_identity().await?;
    if !context.context_devices().await?.iter().any(|d|d.did==pin.did&&crate::widget_layout::device_fingerprint(d)==pin.fingerprint){return Err(AppError::stale());}
    let field=if change.value.is_boolean()||change.value.is_number(){Some(format!("template:{}:{}",change.template_id,change.control_id))}else{None};
    let result=if change.confirm_only{context.change_home_card_control(pin.home_id.clone(),generation,pin.did.clone(),change).await?}else{context.with_ui_control_key(&pin.home_id,generation,&pin.did,field,Box::pin(async{context.change_home_card_control(pin.home_id.clone(),generation,pin.did.clone(),change).await})).await?};
    w.check_scope(&pin.scope).await?;
    if w.store.lock().unwrap().layout.pins.get(&widget_id).is_none_or(|current|current.scope!=pin.scope||current.home_id!=pin.home_id||current.fingerprint!=pin.fingerprint){return Err(AppError::stale());}
    w.publish_presentation(&result);Ok(result)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GestureChange {
    phase: String,
    #[serde(rename = "kind")]
    _kind: Option<String>,
}
pub(super) fn start_native_gesture(
    app: tauri::AppHandle,
    owner: String,
    id: String,
    session: platform::PointerSession,
    kind: String,
) {
    let token = session.token();
    let w = app.state::<Arc<Widgets>>();
    let pin = w.store.lock().unwrap().layout.pins.get(&id).cloned();
    let Some(pin) = pin.filter(|p| w.current_scope().ok().as_ref() == Some(&p.scope)) else {
        platform::cancel_native(token);
        return;
    };
    tauri::async_runtime::spawn(async move {
        let w = app.state::<Arc<Widgets>>();
        let _flight = w.gesture_flight.lock().await;
        let initial = w
            .hosts
            .lock()
            .unwrap()
            .get(&owner)
            .and_then(|h| {
                h.cards
                    .iter()
                    .find(|c| c.interactive && c.view.id == id)
                    .map(|c| c.view.geometry.clone())
            })
            .unwrap_or_else(|| {
                w.store
                    .lock()
                    .unwrap()
                    .layout
                    .pins
                    .get(&id)
                    .map(|p| p.geometry.clone())
                    .unwrap_or_else(|| pin.geometry.clone())
            });
        app.state::<Arc<crate::resources::Resources>>()
            .prepare_widgets(&app);
        let layout = w.store.lock().unwrap().layout.clone();
        let screens = platform::displays();
        let topology = platform::topology();
        let mut topology_checked = Instant::now();
        let enabled = screens.iter().filter(|screen|layout.display(&screen.id).enabled).cloned().collect::<Vec<_>>();
        let pins = w.display_pins(layout.pins.values().filter(|entry|entry.scope == pin.scope).cloned().collect(), &enabled);
        let snapshot = Arc::new(DragSnapshot::new(enabled, layout, pins));
        let mut active = false;
        let mut cancelled = false;
        let mut last = None;
        let mut cadence = tokio::time::interval(Duration::from_millis(16));
        cadence.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            cadence.tick().await;
            let (down, cancel, held) = session.status();
            if cancel
                || w.stopped.load(Ordering::Acquire)
                || w.check_scope(&pin.scope).await.is_err()
                || !w.store.lock().unwrap().layout.pins.contains_key(&id)
            {
                cancelled = true;
                break;
            }
            if topology_checked.elapsed() >= Duration::from_millis(200) {
                topology_checked = Instant::now();
                if platform::topology() != topology { cancelled = true; break; }
            }
            if !down && !held {
                break;
            }
            if !active && held {
                let mut gestures = w.gestures.lock().unwrap();
                if !gestures.is_empty() {
                    cancelled = true;
                    break;
                }
                let Ok(geometry) = platform::fit_geometry(&initial) else {
                    cancelled = true;
                    break;
                };
                let Ok(mut native) = platform::begin(&geometry, &kind) else {
                    cancelled = true;
                    break;
                };
                platform::set_pin_kind(&mut native, pin.kind);
                if !platform::activate_native(&mut native, &session) {
                    break;
                }
                gestures.insert(
                    id.clone(),
                    Drag {
                        owner: owner.clone(),
                        native,
                        geometry,
                        kind: pin.kind,
                        gesture: kind.clone(),
                        snapshot: snapshot.clone(),
                        candidate: None,
                        candidate_monitor: String::new(),
                        plan: None,
                        hints: Arc::default(),
                    },
                );
                active = true;
                let _ = app.emit_to(
                    &owner,
                    "desktop-widget-gesture",
                    serde_json::json!({"widgetId":id,"phase":"started","kind":kind,"sequence":token}),
                );
            }
            if !down {
                break;
            }
            if active {
                let next = {
                    let mut gestures = w.gestures.lock().unwrap();
                    gestures
                        .get_mut(&id)
                        .filter(|d| d.owner == owner)
                        .and_then(|d| {
                            let moved = if kind == "resize" {
                                platform::resize_movement(&mut d.native, &snapshot.layout, &screens)
                            } else {
                                platform::grid_movement(&mut d.native, &snapshot.layout, &screens)
                            };
                            let g = match moved {
                                Ok(g) => g,
                                Err(e) => {
                                    let _ = app.emit_to("main", "desktop-widget-error", e);
                                    return None;
                                }
                            };
                            d.geometry = g.clone();
                            d.update_candidate(&id);
                            Some((g, platform::gesture_preview(&d.native)))
                        })
                };
                let Some(next) = next else {
                    cancelled = true;
                    break;
                };
                if last.as_ref() != Some(&next) || w.previews.lock().unwrap().active() {
                    last = Some(next);
                    // The pointer cadence already coalesces movement. Do not
                    // add the ordinary host scheduler's second 16 ms delay.
                    if let Err(e) = w.sync_hosts().await {
                        let _ = app.emit_to("main", "desktop-widget-error", e);
                    }
                }
            }
        }
        if active {
            let drag = w.gestures.lock().unwrap().remove(&id);
            if !cancelled && platform::topology() == topology {
                if let Some(mut d) = drag.filter(|d| platform::drop_allowed(&d.native)) {
                    let finished = if kind == "resize" {
                        platform::resize_movement(&mut d.native, &snapshot.layout, &screens)
                    } else {
                        platform::grid_movement(&mut d.native, &snapshot.layout, &screens)
                    };
                    if let Ok(g) = finished {
                        if let Err(e) = w.commit_drop(&id, &g, false) {
                            if e.kind != "desktopGridOccupied" {
                                let _ = app.emit_to("main", "desktop-widget-error", e);
                            }
                        }
                    }
                }
            }
            // Publish the committed/rolled-back terminal position before the
            // renderer releases its drag state or another press can start.
            if let Err(e) = w.sync_hosts().await {
                let _ = app.emit_to("main", "desktop-widget-error", e);
            }
        }
        platform::cancel_native(token);
        let _ = app.emit_to(
            &owner,
            "desktop-widget-gesture",
            serde_json::json!({"widgetId":id,"phase":if active{"ended"}else{"tap"},"kind":kind,"sequence":token}),
        );
    });
}
#[tauri::command]
pub async fn desktop_widget_gesture(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: Option<String>,
    change: GestureChange,
) -> Result<Geometry> {
    let w = app.state::<Arc<Widgets>>();
    let pin = w.pin_for_window(&window, widget_id.as_deref())?;
    w.check_scope(&pin.scope).await?;
    if change.phase == "cancel" {
        w.gestures.lock().unwrap().remove(&pin.id);
        w.schedule_hosts();
    } else if change.phase != "arm" {
        return Err(AppError::invalid("桌面拖动由原生输入接管。"));
    }
    Ok(pin.geometry)
}
/// 卡片页面按下时把宿主窗口临时提到最上层：系统鼠标钩子之外的第二条路径，
/// 保证点到卡片时不会被其他应用窗口（包括置顶窗口）挡住。
#[tauri::command]
pub fn desktop_widget_raise(window: WebviewWindow) -> Result<()> {
    if !window.label().starts_with("widget-") {
        return Ok(());
    }
    #[cfg(windows)]
    {
        platform::raise_window(&window)?;
    }
    let _ = &window;
    Ok(())
}
/// 单张监控卡片的可点控件（标题、工具栏、弹出菜单）比普通卡片多，输入区域上限留足余量。
const MAX_INPUT_REGIONS: usize = 64;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputRegion {
    kind: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
#[tauri::command]
pub async fn desktop_widget_regions(
    window: WebviewWindow,
    app: tauri::AppHandle,
    widget_id: String,
    width: f64,
    height: f64,
    regions: Vec<InputRegion>,
    presentation: Option<crate::widget_layout::MenuRect>,
) -> Result<()> {
    let w = app.state::<Arc<Widgets>>();
    w.pin_for_window(&window, Some(&widget_id))?;
    if !width.is_finite()
        || !height.is_finite()
        || width <= 0.
        || height <= 0.
        || regions.len() > MAX_INPUT_REGIONS
    {
        return Err(AppError::invalid("卡片输入区域无效。"));
    }
    let mut normalized = vec![];
    for r in regions {
        if !["body", "control"].contains(&r.kind.as_str())
            || ![r.x, r.y, r.width, r.height].iter().all(|v| v.is_finite())
            || r.x < 0.
            || r.y < 0.
            || r.width < 0.
            || r.height < 0.
            || r.x + r.width > width + 1.
            || r.y + r.height > height + 1.
        {
            return Err(AppError::invalid("卡片输入区域无效。"));
        }
        normalized.push((
            r.kind,
            crate::widget_layout::PixelRect {
                x: r.x / width,
                y: r.y / height,
                width: r.width / width,
                height: r.height / height,
            },
        ));
    }
    let physical = if let Some(r) = presentation {
        let hosts = w.hosts.lock().unwrap();
        let h = hosts.get(window.label()).ok_or_else(AppError::stale)?;
        r.validate(h.viewport.width, h.viewport.height)?;
        Some(crate::widget_layout::PixelRect {
            x: h.bounds.x + r.x * h.viewport.scale,
            y: h.bounds.y + r.y * h.viewport.scale,
            width: r.width * h.viewport.scale,
            height: r.height * h.viewport.scale,
        })
    } else {
        None
    };
    platform::set_regions(window.label(), &widget_id, normalized, physical)
}

#[cfg(test)]
mod tests {
    use super::widget_command_allowed;

    #[test]
    fn widget_guard_allows_its_software_decoder_commands() {
        for command in [
            "camera_decode_open",
            "camera_decode_viewport",
            "camera_decode_feed",
            "camera_decode_finish",
            "camera_decode_ack",
            "camera_decode_close",
        ] {
            assert!(widget_command_allowed(command), "{command} should be callable by desktop monitor cards");
        }
        assert!(!widget_command_allowed("camera_command"));
        assert!(!widget_command_allowed("logout"));
    }
}
