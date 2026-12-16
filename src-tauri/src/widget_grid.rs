//! Pure desktop grid arithmetic. Coordinates are work-area DIP, never pixels.
use crate::{
    error::{AppError, Result},
    preferences::CardSize,
    widget_layout::{Geometry, PinKind, PixelRect},
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum Preset {
    #[default]
    #[serde(rename = "6x4")]
    Six,
    #[serde(rename = "8x6")]
    Eight,
}
impl Preset {
    pub fn dimensions(self) -> (u8, u8) {
        match self {
            Self::Six => (6, 4),
            Self::Eight => (8, 6),
        }
    }
    pub fn key(self) -> &'static str {
        match self {
            Self::Six => "6x4",
            Self::Eight => "8x6",
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Anchor {
    pub column: u8,
    pub half_row: u8,
    pub size: CardSize,
}
/// 卡片跨的列数。监控卡片用 1/2/4 列呈现小/中/大三种大小，其它卡片沿用 1/1/2。
pub fn span(kind: PinKind, size: CardSize) -> u8 {
    if kind == PinKind::Monitor {
        match size {
            CardSize::Small => 1,
            CardSize::Medium => 2,
            CardSize::Large => 4,
        }
    } else {
        match size {
            CardSize::Large => 2,
            _ => 1,
        }
    }
}
/// 卡片占用的半行数。监控卡片占 span×span 个网格（正方形占位），画面按
/// 16:9 在占位内垂直居中；数据卡沿用半行/全行语义。
pub fn half_rows(kind: PinKind, size: CardSize) -> u8 {
    if kind == PinKind::Monitor {
        span(kind, size) * 2
    } else if size == CardSize::Small {
        1
    } else {
        2
    }
}
/// 监控卡片的目标宽高比（高/宽）。画面按 16:9 完整铺满卡片。
pub const MONITOR_ASPECT: f64 = 9.0 / 16.0;
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Placement {
    pub preset: Preset,
    pub column: u8,
    pub half_row: u8,
    pub step: f64,
}
#[derive(Clone, Copy, Debug)]
pub struct Grid {
    pub left: f64,
    pub top: f64,
    pub preset: Preset,
    pub cell_w: f64,
    pub cell_h: f64,
    pub width: f64,
    pub height: f64,
}
impl Grid {
    pub fn new(preset: Preset, width: f64, height: f64) -> Result<Self> {
        let (c, r) = preset.dimensions();
        let cell_w = (width - 24. - (c - 1) as f64 * 12.) / c as f64;
        let cell_h = (height - 24. - (r - 1) as f64 * 12.) / r as f64;
        let w = cell_w.min(cell_h / 0.8);
        if !w.is_finite() || w < 120. {
            return Err(AppError::new(
                "desktopGridTooSmall",
                "此显示器的可用空间不足以使用该栅格。",
                false,
            ));
        }
        Ok(Self {
            left: 0.,
            top: 0.,
            preset,
            cell_w,
            cell_h,
            width: w,
            height: w * 0.8,
        })
    }
    pub fn padded(
        preset: Preset,
        width: f64,
        height: f64,
        padding: crate::widget_layout::Padding,
    ) -> Result<Self> {
        padding.validate()?;
        let mut grid = Self::new(
            preset,
            width - padding.left - padding.right,
            height - padding.top - padding.bottom,
        )?;
        grid.left = padding.left;
        grid.top = padding.top;
        Ok(grid)
    }
    pub fn valid(self, kind: PinKind, a: Anchor) -> bool {
        let (c, r) = self.preset.dimensions();
        let (cols, rows) = (span(kind, a.size) as u16, half_rows(kind, a.size) as u16);
        a.column as u16 + cols <= c as u16
            && a.half_row as u16 + rows <= r as u16 * 2
            && (a.half_row % 2 == 0 || (kind != PinKind::Monitor && a.size == CardSize::Small))
    }
    pub fn anchors(self, kind: PinKind, size: CardSize) -> impl Iterator<Item = Anchor> {
        let (c, r) = self.preset.dimensions();
        (0..r * 2)
            .flat_map(move |half_row| {
                (0..c).map(move |column| Anchor {
                    column,
                    half_row,
                    size,
                })
            })
            .filter(move |a| self.valid(kind, *a))
    }
    pub fn rect(self, kind: PinKind, a: Anchor) -> PixelRect {
        let cols = span(kind, a.size) as f64;
        let rows = half_rows(kind, a.size) as f64 / 2.;
        let width = if kind == PinKind::Monitor {
            self.width + (cols - 1.) * (self.cell_w + 12.)
        } else if a.size == CardSize::Large {
            self.width + self.cell_w + 12.
        } else {
            self.width
        };
        let cell_top = self.top
            + 12.
            + (a.half_row / 2) as f64 * (self.cell_h + 12.)
            + (self.cell_h - self.height) / 2.
            + if a.half_row % 2 == 1 {
                (self.height + 12.) / 2.
            } else {
                0.
            };
        let slot_height = rows * self.cell_h + (rows - 1.) * 12.;
        let height = if kind == PinKind::Monitor {
            width * MONITOR_ASPECT
        } else if a.size == CardSize::Small {
            (self.height - 12.) / 2.
        } else {
            self.height
        };
        let y = if kind == PinKind::Monitor {
            // 画面在正方形占位内垂直居中，上下留白对称。
            cell_top + (slot_height - height) / 2.
        } else {
            cell_top
        };
        PixelRect {
            x: self.left
                + 12.
                + a.column as f64 * (self.cell_w + 12.)
                + (self.cell_w - self.width) / 2.,
            y,
            width,
            height,
        }
    }
    pub fn nearest(self, kind: PinKind, size: CardSize, x: f64, y: f64) -> Anchor {
        self.anchors(kind, size)
            .min_by(|a, b| {
                let d = |a: Anchor| {
                    let r = self.rect(kind, a);
                    (r.x - x).hypot(r.y - y)
                };
                d(*a).total_cmp(&d(*b))
            })
            .unwrap()
    }
    pub fn geometry(self, monitor: &str, kind: PinKind, a: Anchor) -> Geometry {
        let r = self.rect(kind, a);
        Geometry {
            size: a.size,
            span: (kind == PinKind::Monitor).then(|| span(kind, a.size)),
            aspect: (kind == PinKind::Monitor).then_some(MONITOR_ASPECT),
            height: None,
            monitor: monitor.into(),
            x: r.x,
            y: r.y,
            width: self.width,
            grid: Some(Placement {
                preset: self.preset,
                column: a.column,
                half_row: a.half_row,
                step: self.cell_w + 12.,
            }),
        }
    }
    pub fn place(
        self,
        kind: PinKind,
        size: CardSize,
        x: f64,
        y: f64,
        occupied: &[Anchor],
    ) -> Option<Anchor> {
        self.anchors(kind, size)
            .filter(|a| occupied.iter().all(|b| !overlap(kind, *a, *b)))
            .min_by(|a, b| {
                let d = |a: Anchor| {
                    let r = self.rect(kind, a);
                    (r.x - x).hypot(r.y - y)
                };
                d(*a).total_cmp(&d(*b))
            })
    }
}
pub fn overlap(kind: PinKind, a: Anchor, b: Anchor) -> bool {
    let (aw, ah) = (span(kind, a.size) as u16, half_rows(kind, a.size) as u16);
    let (bw, bh) = (span(kind, b.size) as u16, half_rows(kind, b.size) as u16);
    (a.column as u16) < (b.column as u16) + bw
        && (b.column as u16) < (a.column as u16) + aw
        && (a.half_row as u16) < (b.half_row as u16) + bh
        && (b.half_row as u16) < (a.half_row as u16) + ah
}
pub fn anchor(g: &Geometry) -> Option<Anchor> {
    g.grid.as_ref().map(|p| Anchor {
        column: p.column,
        half_row: p.half_row,
        size: g.size,
    })
}
/// Mouse drag intent is independent of renderer/worker timing.
pub fn drag_intent(dx: f64, dy: f64, scale: f64) -> bool {
    dx.hypot(dy) >= 4. * scale
}
#[cfg(test)]
mod tests {
    use super::*;
    fn a(c: u8, r: u8, s: CardSize) -> Anchor {
        Anchor {
            column: c,
            half_row: r,
            size: s,
        }
    }
    #[test]
    fn counts_and_shapes() {
        for (p, c, r) in [(Preset::Six, 6, 4), (Preset::Eight, 8, 6)] {
            let g = Grid::new(p, 1706., 930.).unwrap();
            assert_eq!(g.anchors(PinKind::Device, CardSize::Medium).count(), c * r);
            assert_eq!(
                g.anchors(PinKind::Device, CardSize::Small).count(),
                c * r * 2
            );
            let m = g.rect(PinKind::Device, a(0, 0, CardSize::Medium));
            let s = g.rect(PinKind::Device, a(0, 0, CardSize::Small));
            let l = g.rect(PinKind::Device, a(0, 0, CardSize::Large));
            assert!((m.width / m.height - 1.25).abs() < 0.001);
            assert_eq!(s.height * 2. + 12., m.height);
            assert!(
                (l.width
                    - (g.rect(PinKind::Device, a(1, 0, CardSize::Medium)).x + m.width - m.x))
                    .abs()
                    < 0.001
            );
        }
    }
    #[test]
    fn holes_and_half_cells() {
        let g = Grid::new(Preset::Six, 1920., 1040.).unwrap();
        let top = a(0, 0, CardSize::Small);
        let bottom = a(0, 1, CardSize::Small);
        assert!(!overlap(PinKind::Device, top, bottom));
        assert!(overlap(PinKind::Device, top, a(0, 0, CardSize::Medium)));
        assert_eq!(
            g.place(PinKind::Device, CardSize::Small, 12., 12., &[top]),
            Some(bottom)
        );
        assert!(!g.valid(PinKind::Device, a(5, 0, CardSize::Large)));
        assert!(!g.valid(PinKind::Device, a(0, 1, CardSize::Medium)));
    }
    #[test]
    fn dense_and_tiny() {
        assert!(Grid::new(Preset::Eight, 1100., 650.).is_err());
        assert!(Grid::new(Preset::Eight, 1536., 830.).is_ok());
        assert!(Grid::new(Preset::Six, 1280., 690.).is_ok());
    }
    #[test]
    fn instant_drag_intent() {
        assert!(!drag_intent(3., 0., 1.));
        assert!(drag_intent(4., 0., 1.));
        assert!(drag_intent(6., 0., 1.5));
    }
}
#[cfg(test)]
mod padding_tests {
    use super::*;
    use crate::{preferences::CardSize, widget_layout::Padding};
    #[test]
    fn each_edge_reserves_space_without_changing_slot_counts() {
        let padding = Padding {
            top: 40.,
            right: 70.,
            bottom: 180.,
            left: 90.,
        };
        for preset in [Preset::Six, Preset::Eight] {
            let grid = Grid::padded(preset, 1920., 1200., padding).unwrap();
            let (cols, rows) = preset.dimensions();
            assert_eq!(
                grid.anchors(PinKind::Device, CardSize::Medium).count(),
                (cols * rows) as usize
            );
            for size in [CardSize::Small, CardSize::Medium, CardSize::Large] {
                for a in grid.anchors(PinKind::Device, size) {
                    let r = grid.rect(PinKind::Device, a);
                    assert!(r.x >= padding.left && r.y >= padding.top);
                    assert!(
                        r.x + r.width <= 1920. - padding.right
                            && r.y + r.height <= 1200. - padding.bottom
                    );
                    assert_eq!(grid.nearest(PinKind::Device, size, r.x, r.y), a);
                }
            }
        }
    }
    #[test]
    fn insufficient_or_invalid_padding_is_rejected() {
        for value in [-1., f64::NAN, 0.5, 1900.] {
            assert!(Grid::padded(
                Preset::Six,
                1920.,
                1080.,
                Padding {
                    left: value,
                    ..Default::default()
                }
            )
            .is_err());
        }
    }
}
