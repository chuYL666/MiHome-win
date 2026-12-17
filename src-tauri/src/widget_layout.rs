//! Account-scoped desktop layout. No credentials or observed values are persisted.
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::PathBuf};

pub const MIN_WIDTH: f64 = 160.;
pub const MAX_WIDTH: f64 = 4096.;
pub const MIN_HEIGHT: f64 = 96.;
pub const MAX_HEIGHT: f64 = 4096.;
/// Physical desktop pixels. Screen origins may be negative; never mix these
/// with the per-card DIP coordinates persisted in Geometry.
#[derive(Clone, Copy, Debug, Serialize, PartialEq)]
pub struct PixelRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MenuRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
impl MenuRect {
    pub fn validate(&self, width: f64, height: f64) -> Result<()> {
        if ![self.x, self.y, self.width, self.height]
            .iter()
            .all(|v| v.is_finite())
            || self.x < 0.
            || self.y < 0.
            || self.width <= 0.
            || self.height <= 0.
            || self.x + self.width > width + 1.
            || self.y + self.height > height + 1.
        {
            return Err(AppError::invalid("组件菜单区域无效。"));
        }
        Ok(())
    }
}
impl PixelRect {
    pub fn intersection(&self, other: &Self) -> Option<Self> {
        let x = self.x.max(other.x);
        let y = self.y.max(other.y);
        let right = (self.x + self.width).min(other.x + other.width);
        let bottom = (self.y + self.height).min(other.y + other.height);
        (right > x && bottom > y).then_some(Self {
            x,
            y,
            width: right - x,
            height: bottom - y,
        })
    }
    pub fn union(&self, other: &Self) -> Self {
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        Self {
            x,
            y,
            width: (self.x + self.width).max(other.x + other.width) - x,
            height: (self.y + self.height).max(other.y + other.height) - y,
        }
    }
    pub fn rounded(&self) -> Self {
        Self {
            x: self.x.floor(),
            y: self.y.floor(),
            width: (self.x + self.width).ceil() - self.x.floor(),
            height: (self.y + self.height).ceil() - self.y.floor(),
        }
    }
}
/// Names/rooms may change; physical routing identities must not be silently rebound.
pub fn device_fingerprint(d: &crate::models::Device) -> String {
    crate::mcp_core::fingerprint(&(
        &d.did,
        &d.model,
        &d.spec_type,
        d.control_did(),
        d.control_service_id,
        d.split_route.as_ref().map(|r| r.service_iid),
        &d.group_members,
    ))
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Geometry {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid: Option<crate::widget_grid::Placement>,
    #[serde(default)]
    pub size: crate::preferences::CardSize,
    /// 卡片占用的列数。监控卡片用 1/2/4 列呈现三种大小，其它卡片沿用
    /// 1/1/2 列；缺省时按 size 推导以兼容旧数据。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub span: Option<u8>,
    /// 视频卡片的目标宽高比（高/宽）。监控卡片为 9/16（16:9），表示
    /// 卡片高度 = 宽度 × aspect，让画面完整铺满卡片、不产生黑边。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub aspect: Option<f64>,
    /// 自由缩放后的卡片高度（DIP）。监控卡片由 width × aspect 推导，这里为空。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
    pub monitor: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
}
impl Default for Geometry {
    fn default() -> Self {
        Self {
            grid: None,
            size: crate::preferences::CardSize::Medium,
            span: None,
            aspect: None,
            height: None,
            monitor: String::new(),
            x: 40.,
            y: 40.,
            width: 240.,
        }
    }
}
impl Geometry {
    pub fn validate(&self) -> Result<()> {
        let kind = if self.aspect.is_some() {
            PinKind::Monitor
        } else {
            PinKind::Device
        };
        self.validate_for(kind)
    }
    pub fn validate_for(&self, kind: PinKind) -> Result<()> {
        if !self.x.is_finite()
            || !self.y.is_finite()
            || !self.width.is_finite()
            || !(if self.grid.is_some() { 120. } else { MIN_WIDTH }..=if self.grid.is_some() {
                8192.
            } else {
                MAX_WIDTH
            })
                .contains(&self.width)
            || self.height.is_some_and(|h| {
                !h.is_finite() || !(MIN_HEIGHT..=MAX_HEIGHT).contains(&h)
            })
            || self.monitor.len() > 512
            || self.x.abs() > 100000.
            || self.y.abs() > 100000.
        {
            return Err(AppError::invalid("组件位置或尺寸无效。"));
        }
        if let Some(p) = &self.grid {
            let (c, r) = p.preset.dimensions();
            if p.column as u16 + crate::widget_grid::span(kind, self.size) as u16 > c as u16
                || p.half_row as u16 + crate::widget_grid::half_rows(kind, self.size) as u16
                    > (r as u16) * 2
                || !p.step.is_finite()
                || p.step < self.width
                || p.step > 16384.
            {
                return Err(AppError::invalid("组件栅格位置无效。"));
            }
        }
        Ok(())
    }
    pub fn span(&self) -> u8 {
        self.span.unwrap_or_else(|| match self.size {
            crate::preferences::CardSize::Large => 2,
            _ => 1,
        })
    }
    pub fn actual_width(&self) -> f64 {
        if self.grid.is_none() {
            return self.width;
        }
        if let (Some(p), Some(span)) = (&self.grid, self.span) {
            self.width + (span as f64 - 1.) * p.step
        } else if self.size == crate::preferences::CardSize::Large {
            self.width
                + self
                    .grid
                    .as_ref()
                    .map(|p| p.step)
                    .unwrap_or(self.width + 12.)
        } else {
            self.width
        }
    }
    pub fn height(&self) -> f64 {
        if let Some(aspect) = self.aspect {
            self.actual_width() * aspect
        } else if let Some(height) = self.height {
            height
        } else if self.size == crate::preferences::CardSize::Small {
            (self.width * 0.8 - 12.) / 2.
        } else {
            self.width * 0.8
        }
    }
    pub fn fit(&self, width: f64, height: f64) -> Self {
        if self.grid.is_some() {
            let mut result = self.clone();
            result.x = result.x.clamp(0., (width - result.actual_width()).max(0.));
            result.y = result.y.clamp(0., (height - result.height()).max(0.));
            return result;
        }
        let mut result = self.clone();
        let max_width = width.max(MIN_WIDTH).min(MAX_WIDTH);
        let max_height = height.max(MIN_HEIGHT).min(MAX_HEIGHT);
        result.width = result.width.clamp(MIN_WIDTH.min(max_width), max_width);
        if let Some(aspect) = result.aspect {
            if aspect > 0. {
                result.width = result.width.min(max_height / aspect).max(MIN_WIDTH.min(max_width));
            }
            result.height = None;
        } else {
            let custom = self.height();
            result.height = Some(custom.clamp(MIN_HEIGHT.min(max_height), max_height));
        }
        result.x = result.x.clamp(0., (width - result.actual_width()).max(0.));
        result.y = result.y.clamp(0., (height - result.height()).max(0.));
        result
    }
}
/// 桌面组件类型：普通设备卡片、首页数据看板（温度/湿度/用电/用水），或摄像头监控画面卡片。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PinKind {
    #[default]
    Device,
    Data,
    Monitor,
}
fn is_false(v: &bool) -> bool { !*v }
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Pin {
    #[serde(default)]
    pub layouts: BTreeMap<String, BTreeMap<String, crate::widget_grid::Anchor>>,
    #[serde(default)]
    pub kind: PinKind,
    pub id: String,
    pub scope: String,
    pub home_id: String,
    pub did: String,
    pub fingerprint: String,
    pub name: String,
    pub geometry: Geometry,
    /// 监控卡片常显锁定：为 true 时卡片所在宿主窗口始终置顶，不被其它应用遮挡。
    #[serde(default, skip_serializing_if = "is_false")]
    pub always_on_top: bool,
}
/// 四张可固定到桌面的首页数据看板。
pub const DATA_PIN_KINDS: [(&str, &str); 4] = [
    ("temperature", "温度"),
    ("humidity", "湿度"),
    ("energy", "用电统计"),
    ("water", "用水统计"),
];
pub fn data_pin_did(kind: &str) -> Option<String> {
    DATA_PIN_KINDS
        .iter()
        .any(|(id, _)| *id == kind)
        .then(|| format!("dashboard:{kind}"))
}
pub fn data_pin_kind(did: &str) -> Option<&'static str> {
    let kind = did.strip_prefix("dashboard:")?;
    DATA_PIN_KINDS
        .iter()
        .find(|(id, _)| *id == kind)
        .map(|(id, _)| *id)
}
pub fn data_pin_name(kind: &str) -> &'static str {
    DATA_PIN_KINDS
        .iter()
        .find(|(id, _)| *id == kind)
        .map(|(_, name)| *name)
        .unwrap_or("数据看板")
}
impl Pin {
    pub fn label(&self) -> String {
        format!("widget-{}", self.id)
    }
    pub fn data_kind(&self) -> Option<&'static str> {
        (self.kind == PinKind::Data)
            .then(|| data_pin_kind(&self.did))
            .flatten()
    }
    pub fn is_monitor(&self) -> bool {
        self.kind == PinKind::Monitor
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Padding {
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
}
impl Padding {
    pub fn validate(self) -> Result<()> {
        if [self.top, self.right, self.bottom, self.left]
            .iter()
            .any(|v| !v.is_finite() || *v < 0. || v.fract() != 0. || *v > 100000.)
        {
            return Err(AppError::invalid("留白请输入非负整数。"));
        }
        Ok(())
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DisplayPreferences {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub padding: Padding,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Layout {
    #[serde(default)]
    pub grids: BTreeMap<String, crate::widget_grid::Preset>,
    #[serde(default)]
    pub displays: BTreeMap<String, DisplayPreferences>,
    pub version: u32,
    pub pins: BTreeMap<String, Pin>,
}
impl Default for Layout {
    fn default() -> Self {
        Self {
            grids: BTreeMap::new(),
            displays: BTreeMap::new(),
            version: 3,
            pins: BTreeMap::new(),
        }
    }
}
impl Layout {
    pub fn display(&self, id: &str) -> DisplayPreferences {
        self.displays.get(id).copied().unwrap_or_default()
    }
    /// Fresh installs and new monitor identifiers have no saved preference yet. Enable the
    /// connected displays once so desktop cards work out of the box; if any current display
    /// already has a saved choice, keep it untouched (including an explicit "all off").
    pub fn enable_unconfigured_displays(&mut self, ids: &[String]) -> bool {
        if ids.is_empty() || ids.iter().any(|id| self.displays.contains_key(id)) {
            return false;
        }
        for id in ids {
            self.displays.insert(
                id.clone(),
                DisplayPreferences {
                    enabled: true,
                    padding: Padding::default(),
                },
            );
        }
        self.version = 3;
        true
    }
    pub fn validate(&self) -> Result<()> {
        if ![1, 2, 3].contains(&self.version)
            || self.pins.len() > 512
            || self.grids.len() > 128
            || self.displays.len() > 128
        {
            return Err(AppError::invalid("不支持的桌面组件配置。"));
        }
        for (id, preferences) in &self.displays {
            if id.is_empty() || id.len() > 512 {
                return Err(AppError::invalid("显示器设置无效。"));
            }
            preferences.padding.validate()?;
        }
        for (key, pin) in &self.pins {
            if key != &pin.id
                || uuid::Uuid::parse_str(key).is_err()
                || pin.scope.is_empty()
                || pin.home_id.is_empty()
                || pin.did.is_empty()
                || pin.scope.len() > 256
                || pin.home_id.len() > 256
                || pin.did.len() > 256
                || pin.fingerprint.len() > 256
                || pin.name.len() > 1024
            {
                return Err(AppError::invalid("桌面组件身份无效。"));
            }
            if pin.kind == PinKind::Data
                && (data_pin_kind(&pin.did).is_none() || pin.fingerprint != pin.did)
            {
                return Err(AppError::invalid("桌面数据看板身份无效。"));
            }
            if pin.kind == PinKind::Monitor && data_pin_kind(&pin.did).is_some() {
                return Err(AppError::invalid("桌面监控卡片身份无效。"));
            }
            pin.geometry.validate_for(pin.kind)?;
            if pin.layouts.len() > 128
                || pin.layouts.iter().any(|(monitor, profiles)| {
                    monitor.len() > 512
                        || profiles.len() > 2
                        || profiles.iter().any(|(key, a)| {
                            let p = match key.as_str() {
                                "6x4" => crate::widget_grid::Preset::Six,
                                "8x6" => crate::widget_grid::Preset::Eight,
                                _ => return true,
                            };
                            let (c, r) = p.dimensions();
                            a.column as u16
                                + crate::widget_grid::span(pin.kind, a.size) as u16
                                > c as u16
                                || a.half_row as u16
                                    + crate::widget_grid::half_rows(pin.kind, a.size) as u16
                                    > (r as u16) * 2
                                || (pin.kind != PinKind::Monitor
                                    && a.size != crate::preferences::CardSize::Small
                                    && a.half_row % 2 != 0)
                        })
                })
            {
                return Err(AppError::invalid("组件布局记录无效。"));
            }
        }
        // 同一台摄像头可以同时有普通设备卡片和监控画面卡片，因此身份里带上卡片类型。
        let mut identities = std::collections::HashSet::new();
        if self
            .pins
            .values()
            .any(|p| !identities.insert((&p.scope, &p.home_id, p.kind, &p.did)))
        {
            return Err(AppError::invalid("重复的桌面组件。"));
        }
        Ok(())
    }
    /// 兼容 1.3.x 保存的监控卡片：旧配置没有 aspect/span，且中号卡片只占 1 列。
    /// 升级到 1.4 的 2 列网格后，把仍有效的旧卡片迁移到最近的可放置位置，
    /// 避免整份配置校验失败被当成损坏文件而丢失所有桌面卡片。
    pub fn migrate(&mut self) {
        use crate::widget_grid::{half_rows, span, Preset, MONITOR_ASPECT};
        for pin in self.pins.values_mut() {
            if pin.kind != PinKind::Monitor {
                continue;
            }
            let geometry = &mut pin.geometry;
            if geometry.aspect.is_none() {
                geometry.aspect = Some(MONITOR_ASPECT);
            }
            if geometry.span.is_none() {
                geometry.span = Some(span(PinKind::Monitor, geometry.size));
            }
            let row_span = half_rows(PinKind::Monitor, geometry.size);
            if let Some(placement) = &mut geometry.grid {
                let (columns, rows) = placement.preset.dimensions();
                let column_span = span(PinKind::Monitor, geometry.size);
                placement.column = placement.column.min(columns.saturating_sub(column_span));
                placement.half_row = placement
                    .half_row
                    .min(rows.saturating_mul(2).saturating_sub(row_span))
                    & !1;
            }
            for profiles in pin.layouts.values_mut() {
                for (key, anchor) in profiles.iter_mut() {
                    let preset = match key.as_str() {
                        "6x4" => Preset::Six,
                        "8x6" => Preset::Eight,
                        _ => continue,
                    };
                    let (columns, rows) = preset.dimensions();
                    let column_span = span(PinKind::Monitor, anchor.size);
                    let rows_needed = half_rows(PinKind::Monitor, anchor.size);
                    anchor.column = anchor.column.min(columns.saturating_sub(column_span));
                    anchor.half_row = anchor
                        .half_row
                        .min(rows.saturating_mul(2).saturating_sub(rows_needed))
                        & !1;
                }
            }
        }
    }
    pub fn existing(&self, scope: &str, home: &str, did: &str) -> Option<&Pin> {
        self.pins
            .values()
            .find(|p| !p.is_monitor() && p.scope == scope && p.home_id == home && p.did == did)
    }
    pub fn monitor_pin(&self, scope: &str, home: &str, did: &str) -> Option<&Pin> {
        self.pins
            .values()
            .find(|p| p.is_monitor() && p.scope == scope && p.home_id == home && p.did == did)
    }
}
pub struct Store {
    path: PathBuf,
    pub layout: Layout,
    pub failure: Option<AppError>,
}
impl Store {
    pub fn new(path: PathBuf) -> Result<Self> {
        let layout = if path.exists() {
            let parsed = std::fs::read(&path)
                .ok()
                .filter(|b| b.len() <= 2 * 1024 * 1024)
                .and_then(|b| serde_json::from_slice::<Layout>(&b).ok())
                .map(|mut l| {
                    l.migrate();
                    l
                })
                .filter(|l| l.validate().is_ok());
            match parsed {
                Some(l) => {
                    if l.version == 1 {
                        let backup = path.with_extension("before-grid-v1.json");
                        if !backup.exists() {
                            std::fs::copy(&path, backup).map_err(crate::app_settings::storage)?;
                        }
                    }
                    l
                }
                None => {
                    let backup =
                        path.with_extension(format!("damaged-{}.json", uuid::Uuid::new_v4()));
                    std::fs::copy(&path, backup).map_err(crate::app_settings::storage)?;
                    Layout::default()
                }
            }
        } else {
            Layout::default()
        };
        Ok(Self {
            path,
            layout,
            failure: None,
        })
    }
    pub fn disabled(path: PathBuf, error: AppError) -> Self {
        Self {
            path,
            layout: Layout::default(),
            failure: Some(error),
        }
    }
    pub fn save(&mut self, mut next: Layout) -> Result<()> {
        if let Some(error) = &self.failure {
            return Err(error.clone());
        }
        next.validate()?;
        next.version = 3;
        let parent = self
            .path
            .parent()
            .ok_or_else(|| AppError::invalid("组件配置目录无效。"))?;
        std::fs::create_dir_all(parent).map_err(crate::app_settings::storage)?;
        if self.layout.version < 3 && self.path.exists() {
            let backup = self
                .path
                .with_extension(format!("before-displays-v{}.json", self.layout.version));
            if !backup.exists() {
                std::fs::copy(&self.path, backup).map_err(crate::app_settings::storage)?;
            }
        }
        let temp = self
            .path
            .with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
        let result = (|| {
            use std::io::Write;
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp)
                .map_err(crate::app_settings::storage)?;
            file.write_all(&serde_json::to_vec(&next).map_err(crate::app_settings::storage)?)
                .map_err(crate::app_settings::storage)?;
            file.sync_all().map_err(crate::app_settings::storage)?;
            drop(file);
            std::fs::rename(&temp, &self.path).map_err(crate::app_settings::storage)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(temp);
        } else {
            self.layout = next;
        }
        result
    }
}

/// Hit-testing includes the rounded card, not its transparent corner pixels.
pub fn rounded_hit(x: f64, y: f64, width: f64, height: f64, radius: f64) -> bool {
    if x < 0. || y < 0. || x >= width || y >= height {
        return false;
    }
    let r = radius.min(width / 2.).min(height / 2.);
    let dx = (r - x).max(x - (width - r)).max(0.);
    let dy = (r - y).max(y - (height - r)).max(0.);
    dx * dx + dy * dy <= r * r
}
#[cfg(test)]
mod tests {
    use super::*;
    fn pin(scope: &str, home: &str, did: &str) -> Pin {
        Pin {
            layouts: BTreeMap::new(),
            kind: PinKind::Device,
            id: uuid::Uuid::new_v4().to_string(),
            scope: scope.into(),
            home_id: home.into(),
            did: did.into(),
            fingerprint: "route".into(),
            name: "灯".into(),
            geometry: Geometry::default(),
            always_on_top: false,
        }
    }
    #[test]
    fn persistence_is_scoped_and_idempotent() {
        let path = std::env::temp_dir().join(format!("widget-test-{}.json", uuid::Uuid::new_v4()));
        let mut store = Store::new(path.clone()).unwrap();
        let mut next = store.layout.clone();
        for p in [
            pin("a", "h", "d"),
            pin("b", "h", "d"),
            pin("a", "other", "d"),
        ] {
            next.pins.insert(p.id.clone(), p);
        }
        store.save(next).unwrap();
        let restored = Store::new(path.clone()).unwrap();
        assert_eq!(restored.layout.pins.len(), 3);
        assert!(restored.layout.existing("a", "h", "d").is_some());
        assert!(restored.layout.existing("a", "h", "x").is_none());
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn grid_profiles_survive_restart_and_unpin_removes_all_profiles() {
        use crate::preferences::CardSize;
        use crate::widget_grid::{Anchor, Grid, Preset};
        let path = std::env::temp_dir().join(format!("widget-grid-{}.json", uuid::Uuid::new_v4()));
        let mut store = Store::new(path.clone()).unwrap();
        let mut next = store.layout.clone();
        let mut p = pin("account", "home", "device");
        let six = Grid::new(Preset::Six, 1600., 900.).unwrap();
        let eight = Grid::new(Preset::Eight, 1600., 900.).unwrap();
        for (g, a) in [
            (
                six,
                Anchor {
                    column: 1,
                    half_row: 2,
                    size: CardSize::Medium,
                },
            ),
            (
                eight,
                Anchor {
                    column: 5,
                    half_row: 7,
                    size: CardSize::Small,
                },
            ),
        ] {
            p.layouts
                .entry("screen".into())
                .or_default()
                .insert(g.preset.key().into(), a);
            p.geometry = g.geometry("screen", PinKind::Device, a);
        }
        let id = p.id.clone();
        next.pins.insert(id.clone(), p);
        next.grids.insert("screen".into(), Preset::Eight);
        store.save(next).unwrap();
        let mut restored = Store::new(path.clone()).unwrap();
        assert_eq!(restored.layout.pins[&id].layouts["screen"].len(), 2);
        assert_eq!(restored.layout.grids["screen"], Preset::Eight);
        let mut next = restored.layout.clone();
        next.pins.remove(&id);
        restored.save(next).unwrap();
        assert!(Store::new(path.clone()).unwrap().layout.pins.is_empty());
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn invalid_write_keeps_previous_layout() {
        let path = std::env::temp_dir().join(format!("widget-test-{}.json", uuid::Uuid::new_v4()));
        let mut store = Store::new(path.clone()).unwrap();
        store.save(Layout::default()).unwrap();
        let before = std::fs::read(&path).unwrap();
        let mut next = store.layout.clone();
        let mut p = pin("a", "h", "d");
        p.geometry.width = f64::NAN;
        next.pins.insert(p.id.clone(), p);
        assert!(store.save(next).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), before);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn duplicate_identity_and_invalid_geometry_rejected() {
        let mut l = Layout::default();
        for p in [pin("a", "h", "d"), pin("a", "h", "d")] {
            l.pins.insert(p.id.clone(), p);
        }
        assert!(l.validate().is_err());
        let mut g = Geometry::default();
        g.width = MAX_WIDTH + 1.;
        assert!(g.validate().is_err());
        g.width = 160.;
        assert_eq!(g.height(), 128.);
        g.width = 700.;
        g.height = Some(420.);
        g.validate().unwrap();
        assert_eq!(g.height(), 420.);
    }
    #[test]
    fn missing_monitor_fit_does_not_change_preferred_geometry() {
        let g = Geometry {
            grid: None,
            size: crate::preferences::CardSize::Medium,
            span: None,
            aspect: None,
            height: None,
            monitor: "removed".into(),
            x: 1300.,
            y: 900.,
            width: 240.,
        };
        let fit = g.fit(1000., 700.);
        assert_eq!((fit.x, fit.y), (760., 508.));
        assert_eq!((g.x, g.y), (1300., 900.));
    }
    #[test]
    fn legacy_geometry_defaults_medium_and_preserves_base_width() {
        let mut g: Geometry =
            serde_json::from_value(serde_json::json!({"monitor":"old","x":40,"y":50,"width":300}))
                .unwrap();
        assert_eq!(g.size, crate::preferences::CardSize::Medium);
        assert_eq!((g.actual_width(), g.height()), (300., 240.));
        g.size = crate::preferences::CardSize::Small;
        assert_eq!(g.height(), 114.);
        g.size = crate::preferences::CardSize::Large;
        // 自由布局下宽度就是实际宽度，不再为 Large 额外拼接栅格间距。
        assert_eq!((g.actual_width(), g.height()), (300., 240.));
        assert_eq!(g.fit(1000., 700.).width, 300.);
        g.validate().unwrap();
        let temporary = g.fit(500., 700.);
        assert_eq!(temporary.actual_width(), 300.);
        assert_eq!(temporary.fit(200., 700.).actual_width(), 200.);
        assert_eq!(g.width, 300.);
    }
    #[test]
    fn transparent_corners_pass_through() {
        assert!(!rounded_hit(1., 1., 240., 192., 20.));
        assert!(rounded_hit(20., 1., 240., 192., 20.));
        assert!(rounded_hit(120., 90., 240., 192., 20.));
        assert!(!rounded_hit(240., 90., 240., 192., 20.));
    }
    #[test]
    fn host_bounds_preserve_negative_monitor_coordinates() {
        let a = PixelRect {
            x: -1800.,
            y: 40.,
            width: 300.,
            height: 240.,
        };
        let b = PixelRect {
            x: -1400.,
            y: 100.,
            width: 240.,
            height: 192.,
        };
        assert_eq!(
            a.union(&b),
            PixelRect {
                x: -1800.,
                y: 40.,
                width: 640.,
                height: 252.
            }
        );
        assert!(a.intersection(&b).is_none());
    }
    #[test]
    fn crossing_card_is_clipped_without_changing_physical_geometry() {
        let card = PixelRect {
            x: -50.,
            y: 10.,
            width: 300.,
            height: 240.,
        };
        let right = PixelRect {
            x: 0.,
            y: 0.,
            width: 1920.,
            height: 1080.,
        };
        assert_eq!(
            card.intersection(&right),
            Some(PixelRect {
                x: 0.,
                y: 10.,
                width: 250.,
                height: 240.
            })
        );
        assert_eq!(card.x, -50.);
    }
    #[test]
    fn menu_regions_cannot_expand_outside_the_host_or_use_nonfinite_values() {
        assert!(MenuRect {
            x: 0.,
            y: 0.,
            width: 140.,
            height: 50.
        }
        .validate(240., 192.)
        .is_ok());
        assert!(MenuRect {
            x: 230.,
            y: 0.,
            width: 140.,
            height: 50.
        }
        .validate(240., 192.)
        .is_err());
        assert!(MenuRect {
            x: f64::NAN,
            y: 0.,
            width: 140.,
            height: 50.
        }
        .validate(240., 192.)
        .is_err());
    }
}
#[cfg(test)]
mod display_settings_tests {
    use super::*;
    #[test]
    fn fresh_layout_enables_unconfigured_connected_displays_only() {
        let mut fresh = Layout::default();
        assert!(fresh.enable_unconfigured_displays(&["a".into(), "b".into()]));
        assert!(fresh.display("a").enabled && fresh.display("b").enabled);
        assert!(!fresh.enable_unconfigured_displays(&["a".into(), "b".into()]));

        let mut explicit = Layout::default();
        explicit.displays.insert(
            "a".into(),
            DisplayPreferences {
                enabled: false,
                padding: Padding::default(),
            },
        );
        assert!(!explicit.enable_unconfigured_displays(&["a".into(), "b".into()]));
        assert!(!explicit.display("b").enabled);

        let mut moved = Layout::default();
        moved.displays.insert(
            "old".into(),
            DisplayPreferences {
                enabled: true,
                padding: Padding::default(),
            },
        );
        assert!(moved.enable_unconfigured_displays(&["new".into()]));
        assert!(moved.display("new").enabled);
    }
    #[test]
    fn old_layouts_default_off_and_backup_only_before_first_write() {
        let path =
            std::env::temp_dir().join(format!("widget-display-{}.json", uuid::Uuid::new_v4()));
        let old = br#"{"version":2,"grids":{"screen":"6x4"},"pins":{}}"#;
        std::fs::write(&path, old).unwrap();
        let mut store = Store::new(path.clone()).unwrap();
        assert!(!store.layout.display("screen").enabled);
        assert_eq!(std::fs::read(&path).unwrap(), old);
        assert!(!path.with_extension("before-displays-v2.json").exists());
        let mut next = store.layout.clone();
        next.displays.entry("screen".into()).or_default().enabled = true;
        store.save(next).unwrap();
        assert_eq!(store.layout.version, 3);
        assert_eq!(
            std::fs::read(path.with_extension("before-displays-v2.json")).unwrap(),
            old
        );
        let restored = Store::new(path.clone()).unwrap();
        assert!(restored.layout.display("screen").enabled);
        assert!(!restored.layout.display("new-screen").enabled);
        let _ = std::fs::remove_file(path.with_extension("before-displays-v2.json"));
        let _ = std::fs::remove_file(path);
    }
}

#[cfg(test)]
mod data_pin_tests {
    use super::*;

    fn data_pin(kind: &str) -> Pin {
        let did = data_pin_did(kind).unwrap();
        Pin {
            layouts: BTreeMap::new(),
            kind: PinKind::Data,
            id: uuid::Uuid::new_v4().to_string(),
            scope: "account".into(),
            home_id: "home".into(),
            did: did.clone(),
            fingerprint: did,
            name: data_pin_name(kind).into(),
            geometry: Geometry::default(),
            always_on_top: false,
        }
    }

    #[test]
    fn data_pins_round_trip_through_v3_layout_without_changing_device_pins() {
        let mut layout = Layout::default();
        let pin = data_pin("temperature");
        let id = pin.id.clone();
        layout.pins.insert(id.clone(), pin);
        layout.validate().unwrap();
        let text = serde_json::to_string(&layout).unwrap();
        let restored: Layout = serde_json::from_str(&text).unwrap();
        assert_eq!(restored.pins[&id].kind, PinKind::Data);
        assert_eq!(restored.pins[&id].data_kind(), Some("temperature"));
        assert!(restored.existing("account", "home", "dashboard:temperature").is_some());
        // 旧版没有 kind 字段的设备卡片仍按 Device 读取。
        let legacy: Pin = serde_json::from_value(serde_json::json!({
            "id": uuid::Uuid::new_v4().to_string(), "scope": "a", "homeId": "h",
            "did": "dev-1", "fingerprint": "route", "name": "灯",
            "geometry": {"monitor":"m","x":10,"y":10,"width":240}
        })).unwrap();
        assert_eq!(legacy.kind, PinKind::Device);
        assert_eq!(legacy.data_kind(), None);
    }

    #[test]
    fn malformed_data_pins_are_rejected() {
        let mut pin = data_pin("energy");
        pin.did = "dashboard:unknown".into();
        pin.fingerprint = pin.did.clone();
        let mut layout = Layout::default();
        layout.pins.insert(pin.id.clone(), pin);
        assert!(layout.validate().is_err());
        let mut pin = data_pin("water");
        pin.fingerprint = "device".into();
        let mut layout = Layout::default();
        layout.pins.insert(pin.id.clone(), pin);
        assert!(layout.validate().is_err());
    }

    #[test]
    fn identical_data_pin_cannot_be_pinned_twice_in_one_home() {
        let mut layout = Layout::default();
        for _ in 0..2 {
            let pin = data_pin("humidity");
            layout.pins.insert(pin.id.clone(), pin);
        }
        assert!(layout.validate().is_err());
    }
}

#[cfg(test)]
mod monitor_pin_tests {
    use super::*;

    fn monitor_pin(did: &str) -> Pin {
        Pin {
            layouts: BTreeMap::new(),
            kind: PinKind::Monitor,
            id: uuid::Uuid::new_v4().to_string(),
            scope: "account".into(),
            home_id: "home".into(),
            did: did.into(),
            fingerprint: "model:route".into(),
            name: "客厅摄像头".into(),
            geometry: Geometry::default(),
            always_on_top: false,
        }
    }

    #[test]
    fn monitor_always_on_top_defaults_off_and_round_trips() {
        let mut pin = monitor_pin("cam-1");
        assert!(!pin.always_on_top);
        let mut layout = Layout::default();
        layout.pins.insert(pin.id.clone(), pin.clone());
        let json = serde_json::to_string(&layout).unwrap();
        let parsed: Layout = serde_json::from_str(&json).unwrap();
        assert!(!parsed.pins[&pin.id].always_on_top);

        pin.always_on_top = true;
        layout.pins.insert(pin.id.clone(), pin.clone());
        let json = serde_json::to_string(&layout).unwrap();
        assert!(json.contains("\"alwaysOnTop\":true"));
        let parsed: Layout = serde_json::from_str(&json).unwrap();
        assert!(parsed.pins[&pin.id].always_on_top);
    }

    #[test]
    fn monitor_pins_round_trip_alongside_device_cards() {
        let mut layout = Layout::default();
        let device = Pin {
            layouts: BTreeMap::new(),
            kind: PinKind::Device,
            id: uuid::Uuid::new_v4().to_string(),
            scope: "account".into(),
            home_id: "home".into(),
            did: "cam-1".into(),
            fingerprint: "model:route".into(),
            name: "客厅摄像头".into(),
            geometry: Geometry::default(),
            always_on_top: false,
        };
        let monitor = monitor_pin("cam-1");
        let monitor_id = monitor.id.clone();
        layout.pins.insert(device.id.clone(), device);
        layout.pins.insert(monitor_id.clone(), monitor);
        layout.validate().unwrap();
        let restored: Layout =
            serde_json::from_str(&serde_json::to_string(&layout).unwrap()).unwrap();
        assert_eq!(restored.pins[&monitor_id].kind, PinKind::Monitor);
        assert!(restored.pins[&monitor_id].is_monitor());
        assert!(restored.monitor_pin("account", "home", "cam-1").is_some());
        // 普通设备卡片的查找不会被监控卡片顶掉。
        assert!(!restored.existing("account", "home", "cam-1").unwrap().is_monitor());
    }

    #[test]
    fn legacy_monitor_card_missing_aspect_is_migrated_instead_of_lost() {
        let path =
            std::env::temp_dir().join(format!("widget-legacy-{}.json", uuid::Uuid::new_v4()));
        let id = "e3db626b-7253-4600-bbae-b8b836c12a53";
        let legacy = serde_json::json!({
            "version": 3,
            "grids": {},
            "displays": {"screen": {"enabled": true, "padding": {"top": 0, "right": 0, "bottom": 0, "left": 0}}},
            "pins": {
                id: {
                    "kind": "monitor",
                    "id": id,
                    "scope": "account",
                    "homeId": "home",
                    "did": "1034334793",
                    "fingerprint": "fp",
                    "name": "老家二楼",
                    "layouts": {"screen": {"6x4": {"column": 5, "halfRow": 0, "size": "medium"}}},
                    "geometry": {
                        "size": "medium",
                        "monitor": "screen",
                        "x": 1335.33,
                        "y": 22.43,
                        "width": 252.67,
                        "grid": {"preset": "6x4", "column": 5, "halfRow": 0, "step": 264.67}
                    }
                }
            }
        });
        std::fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let restored = Store::new(path.clone()).unwrap();
        let pin = &restored.layout.pins[id];
        assert_eq!(pin.kind, PinKind::Monitor);
        assert_eq!(pin.geometry.aspect, Some(crate::widget_grid::MONITOR_ASPECT));
        assert_eq!(pin.geometry.span, Some(2));
        assert_eq!(pin.geometry.grid.as_ref().unwrap().column, 4);
        assert_eq!(pin.layouts["screen"]["6x4"].column, 4);
        restored.layout.validate().unwrap();
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn monitor_pins_reject_dashboard_ids_and_duplicate_cameras() {
        let mut layout = Layout::default();
        layout
            .pins
            .insert("a".into(), {
                let mut pin = monitor_pin("dashboard:temperature");
                pin.id = "a".into();
                pin
            });
        // id 不是 uuid 也会被身份校验拒绝，这里只验证监控卡片不能用看板 did。
        assert!(layout.validate().is_err());

        let mut layout = Layout::default();
        for _ in 0..2 {
            let pin = monitor_pin("cam-2");
            layout.pins.insert(pin.id.clone(), pin);
        }
        assert!(layout.validate().is_err());
    }
}
