//! 交互图层（SIGO-185）：选区高亮、悬停链接下划线、滚动条、光标闪烁、输入法预编辑与回看历史。
//!
//! 这些状态归主线程的终端视图（指针层、输入层、滚动位置），每次变化由视图整份推过来；渲染器只负责画。
//! 画法照现有 CanvasRenderer（ghostty-web 0.4.0）与 terminal-view 的预编辑覆盖层：
//!
//! - 选区：选中格的底换成选区底色、字换成选区字色（与格子本身的颜色无关）。
//! - 链接：悬停链接所在列画基线下 2px 的 1px 线，颜色 #4A90E2。
//! - 滚动条：先用窗格底色擦一条竖带，再叠半透明灰的轨道与滑块（回看中滑块更亮）。
//! - 光标：回看历史时不画；闪烁的暗相不画。
//! - 预编辑：从光标格起逐字素盖住后面的格子，前景字 + 底部 2px 下划线，输入法选中的分节反色。
//! - 回看历史：视口顶部 `history_rows` 行是主线程镜像里的历史行（已解析成 RGB），屏幕行整体下移。
//!
//! 图层实例排在格子与光标之后（后画的盖住先画的），见 [`crate::scene::Scene`]。

use crate::atlas::{Atlas, GlyphStyle, Rasterizer};
use crate::color::{Paint, Rgb, Theme};
use crate::grid::{Cell, Color, Grid, TextKey, TextRef};
use crate::scene::{Instance, Metrics, flags, pack};

/// 选区（视口坐标，闭区间；起点在终点之前）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span {
    pub start_row: u16,
    pub start_col: u16,
    pub end_row: u16,
    pub end_col: u16,
}

impl Span {
    /// 与 CanvasRenderer.isInSelection 相同：首行从起列到行尾，末行从行首到止列，中间整行。
    pub fn contains(&self, col: u16, row: u16) -> bool {
        if row < self.start_row || row > self.end_row {
            return false;
        }
        if self.start_row == self.end_row {
            return col >= self.start_col && col <= self.end_col;
        }
        if row == self.start_row {
            return col >= self.start_col;
        }
        if row == self.end_row {
            return col <= self.end_col;
        }
        true
    }
}

/// 悬停的链接：视口里一行上的一段列（闭区间）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LinkSpan {
    pub row: u16,
    pub start_col: u16,
    pub end_col: u16,
}

/// 滚动条几何（CSS 像素，与 terminal-view `scrollbarGeometry` 同源）与不透明度。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Scrollbar {
    pub left: f32,
    pub track_top: f32,
    pub track_height: f32,
    pub thumb_top: f32,
    pub thumb_height: f32,
    pub opacity: f32,
    /// 正在回看（滑块画得更亮）。
    pub scrolled: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SelectionColors {
    pub background: Rgb,
    pub foreground: Rgb,
}

impl Default for SelectionColors {
    /// ghostty-web CanvasRenderer 的默认选区色。
    fn default() -> Self {
        Self {
            background: Rgb(0xd4, 0xd4, 0xd4),
            foreground: Rgb(0x1e, 0x1e, 0x1e),
        }
    }
}

/// 预编辑串里的一个字素：视口格坐标、占几格、是否是输入法选中的分节。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PreeditCell {
    pub col: u16,
    pub row: u16,
    pub width: u8,
    pub selected: bool,
    pub text: TextKey,
}

/// 图层载荷不合规（来自主线程，按外部输入校验）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OverlayError(pub String);

impl std::fmt::Display for OverlayError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

fn error(message: impl Into<String>) -> OverlayError {
    OverlayError(message.into())
}

/// 链接下划线色（CanvasRenderer 写死的 #4A90E2）。
const LINK_COLOR: Rgb = Rgb(0x4a, 0x90, 0xe2);
/// 滚动条：竖条宽 8px；擦底带比竖条左宽 2px、共 14px；轨道与滑块是 rgb(128,128,128) 按透明度叠上。
const BAR_WIDTH: f32 = 8.0;
const STRIP_LEFT: f32 = 2.0;
const STRIP_WIDTH: f32 = BAR_WIDTH + 6.0;
const BAR_GRAY: f32 = 128.0;
const TRACK_ALPHA: f32 = 0.1;
const THUMB_ALPHA: f32 = 0.3;
const THUMB_ALPHA_SCROLLED: f32 = 0.5;
/// 预编辑下划线：画在格底的 2px（覆盖层的 `inset 0 -2px 0`）。
const PREEDIT_UNDERLINE: f32 = 2.0;

/// 固定的图层实例：链接 1 条、滚动条 3 块（擦底、轨道、滑块）。预编辑每个字素另占 2 个（字格、下划线）。
pub const FIXED_LAYER_INSTANCES: usize = 4;

/// `under` 上叠一层 alpha 的灰，取整到 8 位（Canvas 逐层合成）。
fn over_gray(under: Rgb, alpha: f32) -> Rgb {
    let mix = |value: u8| (f32::from(value) * (1.0 - alpha) + BAR_GRAY * alpha).round() as u8;
    Rgb(mix(under.0), mix(under.1), mix(under.2))
}

fn solid(rect: [f32; 4], color: Rgb, dpr: f32) -> Instance {
    let color = pack(color, 255);
    Instance {
        rect: rect.map(|value| value * dpr),
        glyph: [0, 0],
        fg: color,
        bg: color,
        flags: flags::SOLID,
    }
}

/// 逐格读 `[u32; 3]` 等定长记录，并按每格声明的字数从文字里切出字素。
struct Records<'a> {
    words: &'a [u32],
    chars: std::str::Chars<'a>,
}

impl<'a> Records<'a> {
    fn new(words: &'a [u32], text: &'a str, stride: usize) -> Result<Self, OverlayError> {
        if !words.len().is_multiple_of(stride) {
            return Err(error(format!(
                "记录长度 {} 不是 {stride} 的倍数",
                words.len()
            )));
        }
        Ok(Self {
            words,
            chars: text.chars(),
        })
    }

    fn take_text(&mut self, count: u32) -> Result<String, OverlayError> {
        let mut out = String::new();
        for _ in 0..count {
            out.push(
                self.chars
                    .next()
                    .ok_or_else(|| error("文字比声明的字数短"))?,
            );
        }
        Ok(out)
    }

    fn finish(mut self) -> Result<(), OverlayError> {
        if self.chars.next().is_some() {
            return Err(error("文字比声明的字数长"));
        }
        Ok(())
    }
}

fn width_of(value: u32) -> Result<u8, OverlayError> {
    match value {
        0..=2 => Ok(value as u8),
        _ => Err(error(format!("未知格子宽度 {value}"))),
    }
}

#[derive(Clone, Debug)]
pub struct Overlay {
    pub selection: Option<Span>,
    pub link: Option<LinkSpan>,
    pub scrollbar: Option<Scrollbar>,
    pub selection_colors: SelectionColors,
    /// 光标闪烁的亮相（不闪时恒为 true）。
    pub cursor_on: bool,
    history_rows: u16,
    history_cols: u16,
    history: Vec<Cell>,
    preedit: Vec<PreeditCell>,
}

impl Default for Overlay {
    fn default() -> Self {
        Self {
            selection: None,
            link: None,
            scrollbar: None,
            selection_colors: SelectionColors::default(),
            cursor_on: true,
            history_rows: 0,
            history_cols: 0,
            history: Vec::new(),
            preedit: Vec::new(),
        }
    }
}

impl Overlay {
    /// 视口顶部画几行历史（0 = 在底部，不回看）。
    pub fn history_rows(&self) -> u16 {
        self.history_rows
    }

    pub fn preedit(&self) -> &[PreeditCell] {
        &self.preedit
    }

    /// 换回看历史：`rows` 行、每行 `grid.cols()` 格，每格 3 个字 `[前景 0xRRGGBB, 底色 0xRRGGBB,
    /// 样式位 | 宽度 << 8 | 字数 << 16]`，文字按格依次拼在 `text` 里。颜色已由主线程镜像按主题解析；
    /// 底色 0 与屏幕格的默认底同义（露出窗格表面）。不合规时保持原样并报错。
    pub fn set_history(
        &mut self,
        grid: &mut Grid,
        rows: u16,
        words: &[u32],
        text: &str,
    ) -> Result<(), OverlayError> {
        let cols = grid.cols();
        let expected = usize::from(rows) * usize::from(cols) * 3;
        if words.len() != expected {
            return Err(error(format!(
                "历史 {rows} 行 × {cols} 列应有 {expected} 个字，收到 {}",
                words.len()
            )));
        }
        let mut records = Records::new(words, text, 3)?;
        let mut cells = Vec::with_capacity(usize::from(rows) * usize::from(cols));
        for &[fg, bg, meta] in records.words.as_chunks::<3>().0 {
            let text = records.take_text(meta >> 16)?;
            cells.push(Cell {
                text: grid.intern_text(&text),
                width: width_of((meta >> 8) & 0xff)?,
                attrs: (meta & 0xff) as u8,
                fg: rgb(fg),
                bg: rgb(bg),
            });
        }
        records.finish()?;
        self.history = cells;
        self.history_rows = rows.min(grid.rows());
        self.history_cols = cols;
        Ok(())
    }

    /// 换预编辑串：每个字素 3 个字 `[列, 行, 宽度 | 选中 << 8 | 字数 << 16]`（视口格坐标，布局由主线程按
    /// 预编辑覆盖层的规则排好），文字依次拼在 `text` 里。空数组 = 不在组合中。
    pub fn set_preedit(
        &mut self,
        grid: &mut Grid,
        words: &[u32],
        text: &str,
    ) -> Result<(), OverlayError> {
        let mut records = Records::new(words, text, 3)?;
        let mut cells = Vec::with_capacity(words.len() / 3);
        for &[col, row, meta] in records.words.as_chunks::<3>().0 {
            let text = records.take_text(meta >> 16)?;
            let width = width_of(meta & 0xff)?.max(1);
            cells.push(PreeditCell {
                col: u16::try_from(col).map_err(|_| error("预编辑列号越界"))?,
                row: u16::try_from(row).map_err(|_| error("预编辑行号越界"))?,
                width,
                selected: (meta >> 8) & 1 == 1,
                text: grid.intern_text(&text),
            });
        }
        records.finish()?;
        self.preedit = cells;
        Ok(())
    }

    /// 视口第 `y` 行的格子：顶部 `history_rows` 行取历史，其余取屏幕第 `y - history_rows` 行。
    /// 历史是按别的列数推来的（改尺寸与图层更新之间）时返回 `None`（画空行），等下一份图层。
    pub fn row<'a>(&'a self, grid: &'a Grid, y: u16) -> Option<&'a [Cell]> {
        if y >= self.history_rows {
            return Some(grid.row(y - self.history_rows));
        }
        if self.history_cols != grid.cols() {
            return None;
        }
        let cols = usize::from(grid.cols());
        let start = usize::from(y) * cols;
        self.history.get(start..start + cols)
    }

    /// 回看中不画光标（与 CanvasRenderer 一致，光标只在视口贴底时画），闪烁暗相也不画。
    pub fn cursor_shown(&self) -> bool {
        self.history_rows == 0 && self.cursor_on
    }

    /// 选中的格子换成选区色；其余原样。
    pub fn restyle(&self, paint: Paint, col: u16, row: u16) -> Paint {
        match self.selection {
            Some(span) if span.contains(col, row) => Paint {
                background: self.selection_colors.background,
                text: self.selection_colors.foreground,
                coverage: paint.coverage,
            },
            _ => paint,
        }
    }

    /// 图层实例需要的槽数。
    pub fn layer_len(&self) -> usize {
        FIXED_LAYER_INSTANCES + self.preedit.len() * 2
    }

    /// 写图层实例到 `slots`（长度 ≥ [`Self::layer_len`]，多出的清空）。
    pub fn build(
        &self,
        slots: &mut [Instance],
        grid: &Grid,
        theme: &Theme,
        metrics: Metrics,
        atlas: &mut Atlas,
        rasterizer: &mut dyn Rasterizer,
    ) {
        slots.fill(Instance::default());
        let Metrics {
            cell_width,
            cell_height,
            baseline,
            dpr,
        } = metrics;
        if let Some(link) = self.link
            && link.end_col >= link.start_col
        {
            slots[0] = solid(
                [
                    f32::from(link.start_col) * cell_width,
                    f32::from(link.row) * cell_height + baseline + 1.5,
                    f32::from(link.end_col - link.start_col + 1) * cell_width,
                    1.0,
                ],
                LINK_COLOR,
                dpr,
            );
        }
        if let Some(bar) = self.scrollbar
            && bar.opacity > 0.0
        {
            let height = f32::from(grid.rows()) * cell_height;
            let track = over_gray(theme.background, TRACK_ALPHA * bar.opacity);
            let thumb_alpha = if bar.scrolled {
                THUMB_ALPHA_SCROLLED
            } else {
                THUMB_ALPHA
            };
            slots[1] = solid(
                [bar.left - STRIP_LEFT, 0.0, STRIP_WIDTH, height],
                theme.background,
                dpr,
            );
            slots[2] = solid(
                [bar.left, bar.track_top, BAR_WIDTH, bar.track_height],
                track,
                dpr,
            );
            slots[3] = solid(
                [bar.left, bar.thumb_top, BAR_WIDTH, bar.thumb_height],
                over_gray(track, thumb_alpha * bar.opacity),
                dpr,
            );
        }
        let rows = grid.rows();
        let cols = grid.cols();
        let pairs = slots[FIXED_LAYER_INSTANCES..].as_chunks_mut::<2>().0;
        for (cell, pair) in self.preedit.iter().zip(pairs) {
            if cell.row >= rows || cell.col >= cols {
                continue;
            }
            let (text, background) = if cell.selected {
                (theme.background, theme.foreground)
            } else {
                (theme.foreground, theme.background)
            };
            let x = f32::from(cell.col) * cell_width;
            let y = f32::from(cell.row) * cell_height;
            let width = cell_width * f32::from(cell.width);
            let mut glyph = [0, 0];
            let mut instance_flags = 0;
            let mut buffer = [0u8; 4];
            let content = match grid.text(cell.text) {
                TextRef::Blank | TextRef::Char(' ') => None,
                TextRef::Char(c) => Some(&*c.encode_utf8(&mut buffer)),
                TextRef::Cluster(text) => Some(text),
            };
            // 图集满了就只画底和下划线（下一帧场景会清空图集重建）。
            if let Some(content) = content
                && let Ok(Some(found)) =
                    atlas.glyph(cell.text, content, GlyphStyle(0), cell.width, rasterizer)
            {
                instance_flags = flags::GLYPH;
                glyph = [
                    u32::from(found.x) | u32::from(found.y) << 16,
                    u32::from(found.width) | u32::from(found.height) << 16,
                ];
            }
            pair[0] = Instance {
                rect: [x * dpr, y * dpr, width * dpr, cell_height * dpr],
                glyph,
                fg: pack(text, 255),
                bg: pack(background, 255),
                // 字格不带 SOLID：底色 + 字形覆盖度在着色器里混。没有字形时 flags 为 0 也照样画底。
                flags: instance_flags,
            };
            pair[1] = solid(
                [
                    x,
                    y + cell_height - PREEDIT_UNDERLINE,
                    width,
                    PREEDIT_UNDERLINE,
                ],
                text,
                dpr,
            );
        }
    }
}

fn rgb(value: u32) -> Color {
    let Rgb(r, g, b) = Rgb::from_u32(value);
    Color::Rgb(r, g, b)
}

#[cfg(test)]
#[path = "overlay_tests.rs"]
mod tests;
