//! 摄像头看家助手报警气泡通知（Windows）。
//!
//! 不用 tauri-plugin-notification 的点击回传：它的 Windows 实现（notify-rust 的
//! `wait_for_response`）只收一个事件就关闭通道，而气泡 5~7 秒过期时系统先发一个
//! `Dismissed`，通道就此关掉——用户之后再从通知中心点那条通知，点击信号没人接收，
//! 于是「点了没反应」。这里自己发 toast，把点击回调挂在通知上：点正文或点其中的
//! 「查看录像」按钮，都会恢复主窗口并 emit 事件给前端。
//!
//! 轮询也放在 Rust 后台：主窗口关闭/隐藏到托盘后，主 WebView 会被内存策略挂起，
//! 前端定时器不再运行；后台 worker 仍在运行，所以隐藏主界面也能继续发现新报警。
//! 前端只负责把当前家庭的报警开关和停留时长同步过来。

use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Notify;

/// 前端监听的点击回传事件名。载荷是 did / date / eventId。
const CLICK_EVENT: &str = "camera-alert-click";
/// 每台摄像头最多记住这么多个事件，和前端原来的 localStorage 上限一致。
const SEEN_LIMIT: usize = 60;
/// 后台轮询间隔，默认一分钟。
const POLL_INTERVAL: Duration = Duration::from_secs(60);
/// 配置变化后稍等一下再查，合并连续开关操作；首轮只建立基线，不会弹旧报警。
const FIRST_POLL_DELAY: Duration = Duration::from_millis(1200);
/// 消息中心（铃铛）里有新消息或状态变化时发给前端的全量列表事件。
const INBOX_EVENT: &str = "camera-alert-inbox";
/// 消息中心最多保留的条数，老的先顶掉。
const INBOX_LIMIT: usize = 100;
/// 消息中心落盘文件名，和设置文件放在同一个应用数据目录。
const INBOX_FILE: &str = "camera-alert-inbox-v1.json";

fn default_true() -> bool {
    true
}

#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AlertTarget {
    pub did: String,
    pub name: String,
    pub home_id: String,
    pub generation: u64,
    /// 这台摄像头的报警通知开关：关着就既不进消息中心（铃铛未读），也不弹系统气泡。
    #[serde(default = "default_true")]
    pub notify: bool,
}

/// 消息中心里的一条摄像头报警。
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InboxItem {
    pub id: String,
    pub did: String,
    pub name: String,
    pub home_id: String,
    pub date: String,
    pub event_id: String,
    pub kind: String,
    pub time: u64,
    pub read: bool,
    pub recorded_at: u64,
}

/// 报警消息盒子：新报警先记在这里并落盘，标题栏铃铛和气泡读的是同一份记录。
pub struct Inbox {
    path: Option<PathBuf>,
    items: Mutex<Vec<InboxItem>>,
}

impl Inbox {
    fn open() -> Arc<Self> {
        let path = crate::app_settings::directory().ok().map(|dir| dir.join(INBOX_FILE));
        let items = path.as_ref().and_then(|path| std::fs::read(path).ok()).and_then(|bytes| serde_json::from_slice::<Vec<InboxItem>>(&bytes).ok()).unwrap_or_default();
        Arc::new(Self { path, items: Mutex::new(items.into_iter().take(INBOX_LIMIT).collect()) })
    }
    fn persist(&self, items: &[InboxItem]) {
        let Some(path) = &self.path else { return; };
        if let Ok(bytes) = serde_json::to_vec(items) {
            let _ = crate::app_settings::atomic_write(path, &bytes);
        }
    }
    fn snapshot(&self) -> Vec<InboxItem> {
        self.items.lock().unwrap().clone()
    }
    fn record(&self, item: InboxItem) -> Vec<InboxItem> {
        let mut items = self.items.lock().unwrap();
        if let Some(index) = items.iter().position(|old| old.id == item.id) {
            // 同一事件重复上报：保留原来的已读状态，只刷新名字和类型。
            items[index].name = item.name;
            items[index].kind = item.kind;
        } else {
            items.insert(0, item);
        }
        items.truncate(INBOX_LIMIT);
        let copy = items.clone();
        drop(items);
        self.persist(&copy);
        copy
    }
    fn mark_read(&self, ids: &[String]) -> Vec<InboxItem> {
        let mut items = self.items.lock().unwrap();
        for item in items.iter_mut() {
            if ids.is_empty() || ids.iter().any(|id| id == &item.id) {
                item.read = true;
            }
        }
        let copy = items.clone();
        drop(items);
        self.persist(&copy);
        copy
    }
    fn dismiss(&self, ids: &[String]) -> Vec<InboxItem> {
        let mut items = self.items.lock().unwrap();
        items.retain(|item| !ids.iter().any(|id| id == &item.id));
        let copy = items.clone();
        drop(items);
        self.persist(&copy);
        copy
    }
    fn clear(&self) -> Vec<InboxItem> {
        let mut items = self.items.lock().unwrap();
        items.clear();
        drop(items);
        self.persist(&[]);
        Vec::new()
    }
    /// 只保留这些摄像头（已打开通知开关）的记录，关掉开关的摄像头留下的旧消息一并清掉。
    fn retain_dids(&self, keep: &HashSet<String>) -> Vec<InboxItem> {
        let mut items = self.items.lock().unwrap();
        let before = items.len();
        items.retain(|item| keep.contains(&item.did));
        let changed = items.len() != before;
        let copy = items.clone();
        drop(items);
        if changed {
            self.persist(&copy);
        }
        copy
    }
}

#[derive(Default)]
struct Watch {
    epoch: u64,
    scope: String,
    armed_at: u64,
    duration: u32,
    targets: Vec<AlertTarget>,
    seen: HashMap<String, Vec<String>>,
    next_poll: Option<Instant>,
}

pub struct Watcher {
    state: Mutex<Watch>,
    wake: Notify,
    inbox: Arc<Inbox>,
}

impl Watcher {
    fn configure(&self, scope: String, duration: u32, targets: Vec<AlertTarget>) {
        let now = Instant::now();
        let seconds = unix_now();
        let mut s = self.state.lock().unwrap();
        let scope_changed = s.scope != scope;
        let was_idle = s.targets.is_empty();
        let same = !scope_changed
            && s.duration == duration
            && s.targets.len() == targets.len()
            && s.targets.iter().zip(&targets).all(|(a, b)| a == b);
        if same {
            return;
        }
        let added = targets
            .iter()
            .any(|target| !s.targets.iter().any(|old| old.did == target.did));
        if scope_changed || was_idle {
            // 每次打开软件 / 换家庭都重新取基线，并且只推送这之后产生的告警。
            s.armed_at = seconds;
            s.seen.clear();
        }
        let dids: HashSet<String> = targets.iter().map(|target| target.did.clone()).collect();
        s.seen.retain(|did, _| dids.contains(did));
        drop(dids);
        // 没开通知开关的摄像头不进消息中心：把它的旧记录从收件箱里清掉。
        let enabled: HashSet<String> = targets
            .iter()
            .filter(|target| target.notify)
            .map(|target| target.did.clone())
            .collect();
        if !targets.is_empty() {
            let _ = self.inbox.retain_dids(&enabled);
        }
        s.scope = scope;
        s.duration = duration;
        s.targets = targets;
        s.epoch += 1;
        if s.targets.is_empty() {
            s.next_poll = None;
        } else if scope_changed || was_idle || added {
            s.next_poll = Some(now + FIRST_POLL_DELAY);
        } else if s.next_poll.is_none() {
            s.next_poll = Some(now + FIRST_POLL_DELAY);
        }
        drop(s);
        self.wake.notify_one();
    }
}

pub fn install(app: &AppHandle) {
    let inbox = Inbox::open();
    app.manage(inbox.clone());
    let watcher = Arc::new(Watcher {
        state: Mutex::new(Watch::default()),
        wake: Notify::new(),
        inbox,
    });
    app.manage(watcher.clone());
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        run(app, watcher).await;
    });
}

async fn run(app: AppHandle, watcher: Arc<Watcher>) {
    loop {
        let wait = {
            let s = watcher.state.lock().unwrap();
            s.next_poll.map(|at| at.saturating_duration_since(Instant::now()))
        };
        match wait {
            None => {
                watcher.wake.notified().await;
                continue;
            }
            Some(delay) => {
                let sleep = tokio::time::sleep(delay);
                tokio::pin!(sleep);
                tokio::select! {
                    _ = &mut sleep => {}
                    _ = watcher.wake.notified() => continue,
                }
            }
        }
        let now = Instant::now();
        let due = {
            let mut s = watcher.state.lock().unwrap();
            if s.targets.is_empty() {
                s.next_poll = None;
                false
            } else if s.next_poll.is_some_and(|at| at <= now) {
                s.next_poll = Some(now + POLL_INTERVAL);
                true
            } else {
                false
            }
        };
        if due {
            poll(&app, &watcher).await;
        }
    }
}

async fn poll(app: &AppHandle, watcher: &Arc<Watcher>) {
    let (epoch, duration, targets, armed_at, date) = {
        let s = watcher.state.lock().unwrap();
        if s.targets.is_empty() {
            return;
        }
        (
            s.epoch,
            s.duration,
            s.targets.clone(),
            s.armed_at,
            camera_date(unix_now()),
        )
    };
    let state = app.state::<crate::state::AppState>();
    for target in targets {
        // 没开通知开关的摄像头不轮询、不进消息中心、不弹气泡。
        if !target.notify {
            continue;
        }
        if watcher.state.lock().unwrap().epoch != epoch {
            return;
        }
        let report = match state
            .camera_care(
                target.home_id.clone(),
                target.generation,
                target.did.clone(),
                date.clone(),
            )
            .await
        {
            Ok(report) => report,
            Err(_) => continue,
        };
        let events = report.events;
        let alerts = {
            let mut s = watcher.state.lock().unwrap();
            if s.epoch != epoch {
                return;
            }
            if !s.seen.contains_key(&target.did) {
                // 第一次盯上这台摄像头：把今天已有的事件记为基线，不弹旧报警。
                s.seen.insert(
                    target.did.clone(),
                    events.iter().take(SEEN_LIMIT).map(|event| event.id.clone()).collect(),
                );
                continue;
            }
            let known: HashSet<String> = s
                .seen
                .get(&target.did)
                .into_iter()
                .flatten()
                .cloned()
                .collect();
            let alerts: Vec<_> = events
                .iter()
                .filter(|event| !known.contains(&event.id))
                // 只推送打开软件之后产生的告警：打开前发生、只是晚一点才在云端列表里出现的事件也吞掉。
                .filter(|event| armed_at == 0 || event.time >= armed_at)
                .cloned()
                .collect();
            s.seen.insert(
                target.did.clone(),
                events.iter().take(SEEN_LIMIT).map(|event| event.id.clone()).collect(),
            );
            alerts
        };
        for event in alerts {
            // 只有开了通知开关的摄像头才走到这里：记进消息中心并弹气泡。
            let items = watcher.inbox.record(InboxItem {
                id: format!("{}:{}:{}", target.did, date, event.id),
                did: target.did.clone(),
                name: target.name.clone(),
                home_id: target.home_id.clone(),
                date: date.clone(),
                event_id: event.id.clone(),
                kind: event.kind.clone(),
                time: event.time,
                read: false,
                recorded_at: unix_now(),
            });
            let _ = app.emit(INBOX_EVENT, &items);
            let title = format!("{} 报警", target.name);
            let body = format!("{} {} · 点击查看录像", event.kind, clock(event.time));
            let _ = show_toast(
                app,
                &title,
                &body,
                &target.did,
                &date,
                &event.id,
                duration,
            );
        }
    }
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

// 和设备列表一致：看家事件统一按 UTC+8 查日期、显示时间，不跟随本机时区。
fn camera_date(seconds: u64) -> String {
    chrono::DateTime::<chrono::Utc>::from_timestamp(seconds as i64, 0)
        .map(|at| (at + chrono::Duration::hours(8)).format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

fn clock(seconds: u64) -> String {
    chrono::DateTime::<chrono::Utc>::from_timestamp(seconds as i64, 0)
        .map(|at| (at + chrono::Duration::hours(8)).format("%H:%M").to_string())
        .unwrap_or_default()
}

/// 前端把当前家庭的报警配置同步给后台轮询。targets 带每台摄像头的通知开关（notify）；
/// targets 为空表示停止后台轮询（退出登录或当前家庭没有看家摄像头）。
#[tauri::command]
pub fn camera_alert_configure(
    app: AppHandle,
    watcher: tauri::State<'_, Arc<Watcher>>,
    scope: String,
    duration: u32,
    targets: Vec<AlertTarget>,
) -> Result<(), String> {
    let targets: Vec<_> = targets
        .into_iter()
        .filter(|target| {
            !target.did.is_empty()
                && target.did.len() <= 256
                && target.name.len() <= 256
                && !target.home_id.is_empty()
                && target.home_id.len() <= 256
        })
        .collect();
    watcher.configure(scope, duration, targets);
    // 关掉通知开关的摄像头，其旧消息已在 configure 里清出收件箱：把最新列表推给界面刷新未读角标。
    let _ = app.emit(INBOX_EVENT, &watcher.inbox.snapshot());
    Ok(())
}

/// 消息中心当前的全部记录（新的在前）。
#[tauri::command]
pub fn camera_alert_inbox_list(
    app: AppHandle,
    inbox: tauri::State<'_, Arc<Inbox>>,
) -> Vec<InboxItem> {
    let items = inbox.snapshot();
    let _ = app.emit(INBOX_EVENT, &items);
    items
}

/// 标记已读：ids 为空表示全部已读。
#[tauri::command]
pub fn camera_alert_inbox_mark_read(
    app: AppHandle,
    inbox: tauri::State<'_, Arc<Inbox>>,
    ids: Vec<String>,
) -> Vec<InboxItem> {
    let items = inbox.mark_read(&ids);
    let _ = app.emit(INBOX_EVENT, &items);
    items
}

/// 删除指定消息（用户点每条消息上的 ×）。
#[tauri::command]
pub fn camera_alert_inbox_dismiss(
    app: AppHandle,
    inbox: tauri::State<'_, Arc<Inbox>>,
    ids: Vec<String>,
) -> Vec<InboxItem> {
    let items = inbox.dismiss(&ids);
    let _ = app.emit(INBOX_EVENT, &items);
    items
}

/// 清空全部消息。
#[tauri::command]
pub fn camera_alert_inbox_clear(
    app: AppHandle,
    inbox: tauri::State<'_, Arc<Inbox>>,
) -> Vec<InboxItem> {
    let items = inbox.clear();
    let _ = app.emit(INBOX_EVENT, &items);
    items
}

/// 弹一条摄像头报警气泡。点击通知或其中的「查看录像」按钮，都会恢复并显示主窗口，
/// 再向前端发 `camera-alert-click`。非 Windows 平台没有系统气泡，返回不支持。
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
    show_toast(&app, &title, &body, &did, &date, &event_id, duration)
}

fn show_toast(
    app: &AppHandle,
    title: &str,
    body: &str,
    did: &str,
    date: &str,
    event_id: &str,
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
        let did_click = did.to_owned();
        let date_click = date.to_owned();
        let event_click = event_id.to_owned();
        let click_app = app.clone();

        let toast = Toast::new(&app_id)
            .title(title)
            .text1(body)
            .duration(duration)
            .add_button("查看录像", "view")
            .on_activated(move |action| {
                // 点正文（action 为空）或点「查看录像」按钮都算数：气泡是报警入口，
                // 用户点它就是想看那段录像。别的 action 一律忽略。
                if action.as_deref().is_some_and(|value| value != "view") {
                    return Ok(());
                }
                let click_app = click_app.clone();
                let payload = json!({"did": did_click, "date": date_click, "eventId": event_click});
                // 隐藏到托盘时主 WebView 被挂起：先把主窗口恢复显示，再投递点击事件；
                // 否则事件到了页面也没人处理，表现就是「点了通知没画面」。
                tauri::async_runtime::spawn(async move {
                    let _ = crate::app_runtime::Runtime::show_async(&click_app, "camera-alert").await;
                    tokio::time::sleep(std::time::Duration::from_millis(350)).await;
                    let _ = click_app.emit(CLICK_EVENT, payload);
                });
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn date_and_clock_use_camera_timezone() {
        // 2026-12-16 15:30:00 UTC = 2026-12-16 23:30 UTC+8
        assert_eq!(camera_date(1_797_435_000), "2026-12-16");
        assert_eq!(clock(1_797_435_000), "23:30");
    }

    fn inbox_item(did: &str, id: &str) -> InboxItem {
        InboxItem {
            id: id.to_string(),
            did: did.to_string(),
            name: did.to_string(),
            home_id: "home".to_string(),
            date: "2026-12-24".to_string(),
            event_id: "event".to_string(),
            kind: "画面变动".to_string(),
            time: 1,
            read: false,
            recorded_at: 1,
        }
    }

    #[test]
    fn inbox_drops_records_of_cameras_with_notifications_off() {
        // 只开了「二楼」一台的通知：其他摄像头留下的旧记录不该继续算进未读。
        let inbox = Inbox {
            path: None,
            items: Mutex::new(vec![inbox_item("cam-upstairs", "a:1"), inbox_item("cam-yard", "b:1")]),
        };
        let keep: HashSet<String> = ["cam-upstairs".to_string()].into_iter().collect();
        let left = inbox.retain_dids(&keep);
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].did, "cam-upstairs");
    }
}
