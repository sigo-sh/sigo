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
//! - 预测回显（SIGO-191）：本地预测、还没被程序回显的字，前景字 + 底部 1px 细线（预测样式），光标改画在
//!   最后一个预测字之后；回看中不画。画在预编辑之下。
//!
//! - 亚行滚动（SIGO-192）：回看时视口可以停在两行之间。`scroll` 是再往上滚的 CSS 像素（不足一行），此时历史多推
//!   顶上一行（视口第 0 行之上那一行），格子与字形整体下移 `scroll`（着色器里平移，滚动条不动）。
//! - 选区可以是矩形（SIGO-192，Ghostty 的 Option 拖选）；搜索匹配用 Ghostty 的默认高亮色，当前项另一种颜色。
//!
//! 图层实例排在格子与光标之后（后画的盖住先画的），见 [`crate::scene::Scene`]。

use crate::color::{Paint, Rgb, Theme};
use crate::grid::{Cell, Color, Grid, TextKey};
use crate::scene::{Instance, Metrics, flags, pack};

/// 选区（视口坐标，闭区间；起点在终点之前）。`rectangle` 时两端是左上与右下两角（SIGO-192）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span {
    pub start_row: u16,
    pub start_col: u16,
    pub end_row: u16,
    pub end_col: u16,
    pub rectangle: bool,
}

impl Span {
    /// 与 CanvasRenderer.isInSelection 相同：首行从起列到行尾，末行从行首到止列，中间整行。
    /// 矩形选区每行取同一段列。
    pub fn contains(&self, col: u16, row: u16) -> bool {
        if row < self.start_row || row > self.end_row {
            return false;
        }
        if self.rectangle {
            let (left, right) = if self.start_col <= self.end_col {
                (self.start_col, self.end_col)
            } else {
                (self.end_col, self.start_col)
            };
            return col >= left && col <= right;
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

/// 一个预测回显的字：屏幕格坐标、占几格。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PredictedCell {
    pub col: u16,
    pub row: u16,
    pub width: u8,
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
/// 预测回显的细线：格底 1px（比预编辑的 2px 细，两者能分清）。
const PREDICTION_UNDERLINE: f32 = 1.0;

/// 搜索匹配的高亮（Ghostty 默认的 `search-background` / `search-foreground`）与当前项
/// （`search-selected-background` / `search-selected-foreground`）。
const MATCH_COLORS: SelectionColors = SelectionColors {
    background: Rgb(0xff, 0xe0, 0x82),
    foreground: Rgb(0, 0, 0),
};
const ACTIVE_MATCH_COLORS: SelectionColors = SelectionColors {
    background: Rgb(0xf2, 0xa5, 0x7e),
    foreground: Rgb(0, 0, 0),
};
/// 一次最多画的搜索匹配（搜索一次最多回 1000 个，视口里的只是其中一部分）。
const MAX_MATCHES: usize = 4096;

/// 固定的图层实例：链接 1 条、滚动条 3 块（擦底、轨道、滑块）。预测回显与预编辑每个字另占 2 个（字格、下划线）。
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
        fg: color,
        bg: color,
        flags: flags::SOLID,
        pad: 0,
    }
}

/// 不随内容平移的实色块（滚动条）。
fn pinned(rect: [f32; 4], color: Rgb, dpr: f32) -> Instance {
    Instance {
        flags: flags::SOLID | flags::PINNED,
        ..solid(rect, color, dpr)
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
    prediction: Vec<PredictedCell>,
    predicted_cursor: Option<(u16, u16)>,
    /// 亚行滚动（CSS 像素，不足一行；SIGO-192）。
    scroll: f32,
    /// 搜索匹配（视口坐标）与当前项下标（SIGO-192）。
    matches: Vec<Span>,
    active_match: Option<usize>,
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
            prediction: Vec::new(),
            predicted_cursor: None,
            scroll: 0.0,
            matches: Vec::new(),
            active_match: None,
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
                ..Cell::BLANK
            });
        }
        records.finish()?;
        self.history = cells;
        // 亚行滚动时多一行（视口之上那一行）。
        self.history_rows = rows.min(grid.rows().saturating_add(1));
        self.history_cols = cols;
        if self.history_rows == 0 {
            self.scroll = 0.0;
        }
        Ok(())
    }

    /// 亚行滚动（SIGO-192）：视口再往上滚 `pixels` CSS 像素（夹到 [0, 一行)）。没有历史（顶上那一行）时不滚。
    /// 先 [`Self::set_history`] 再调。
    pub fn set_scroll(&mut self, pixels: f32, cell_height: f32) {
        self.scroll = if self.history_rows == 0 || !pixels.is_finite() || pixels <= 0.0 {
            0.0
        } else {
            pixels.min(cell_height * 0.999)
        };
    }

    /// 当前的亚行滚动（CSS 像素）：格子与字形整体下移这么多。
    pub fn scroll(&self) -> f32 {
        self.scroll
    }

    /// 正停在两行之间（亚行滚动中，历史第一行是视口之上那一行）。
    pub fn between_rows(&self) -> bool {
        self.above() == 1
    }

    /// 历史第一行是视口之上那一行（亚行滚动中）。
    fn above(&self) -> u16 {
        u16::from(self.scroll > 0.0 && self.history_rows > 0)
    }

    /// 视口之上那一行的格子（亚行滚动中才有）；列数对不上时为 None（画空行）。
    pub fn above_row<'a>(&'a self, grid: &Grid) -> Option<&'a [Cell]> {
        if self.above() == 0 || self.history_cols != grid.cols() {
            return None;
        }
        self.history.get(..usize::from(grid.cols()))
    }

    /// 换搜索匹配（SIGO-192）：每个 4 个字 `[起行, 起列, 止行, 止列]`（视口坐标，闭区间），`active` 是当前项下标。
    /// 不合规时保持原样并报错。
    pub fn set_matches(
        &mut self,
        words: &[u32],
        active: Option<usize>,
    ) -> Result<(), OverlayError> {
        if !words.len().is_multiple_of(4) {
            return Err(error(format!("匹配长度 {} 不是 4 的倍数", words.len())));
        }
        let clamp = |value: u32| u16::try_from(value).unwrap_or(u16::MAX);
        self.matches = words
            .as_chunks::<4>()
            .0
            .iter()
            .take(MAX_MATCHES)
            .map(|&[start_row, start_col, end_row, end_col]| Span {
                start_row: clamp(start_row),
                start_col: clamp(start_col),
                end_row: clamp(end_row),
                end_col: clamp(end_col),
                rectangle: false,
            })
            .collect();
        self.active_match = active.filter(|index| *index < self.matches.len());
        Ok(())
    }

    /// 历史内容与选区、匹配都相同（只差亚行滚动、链接、滚动条等每帧重写的部分）：格子不必重建。
    pub fn same_cells(&self, other: &Overlay) -> bool {
        self.history_rows == other.history_rows
            && self.history_cols == other.history_cols
            && self.above() == other.above()
            && self.history == other.history
            && self.selection == other.selection
            && self.matches == other.matches
            && self.active_match == other.active_match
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

    /// 换预测回显（SIGO-191）：每个字 3 个字 `[列, 行, 宽度 | 字数 << 16]`（屏幕格坐标），文字依次拼在
    /// `text` 里；`cursor` 是预测光标（列, 行）。空数组 = 没有预测。不合规时保持原样并报错。
    pub fn set_prediction(
        &mut self,
        grid: &mut Grid,
        words: &[u32],
        text: &str,
        cursor: Option<(u16, u16)>,
    ) -> Result<(), OverlayError> {
        let mut records = Records::new(words, text, 3)?;
        let mut cells = Vec::with_capacity(words.len() / 3);
        for &[col, row, meta] in records.words.as_chunks::<3>().0 {
            let text = records.take_text(meta >> 16)?;
            cells.push(PredictedCell {
                col: u16::try_from(col).map_err(|_| error("预测列号越界"))?,
                row: u16::try_from(row).map_err(|_| error("预测行号越界"))?,
                width: width_of(meta & 0xff)?.max(1),
                text: grid.intern_text(&text),
            });
        }
        records.finish()?;
        self.prediction = cells;
        self.predicted_cursor = cursor;
        Ok(())
    }

    /// 要画的预测字（贴底时、落在网格内的）。
    pub fn prediction<'s>(&'s self, grid: &Grid) -> impl Iterator<Item = &'s PredictedCell> + 's {
        let (rows, cols) = (grid.rows(), grid.cols());
        let shown = self.history_rows == 0;
        self.prediction
            .iter()
            .filter(move |cell| shown && cell.row < rows && cell.col < cols)
    }

    /// 光标画在哪：有预测时在预测光标处（落在网格内才算），否则在网格光标处。
    pub fn cursor_position(&self, grid: &Grid) -> (u16, u16) {
        let cursor = grid.cursor();
        match self.predicted_cursor {
            Some((x, y))
                if self.prediction(grid).next().is_some() && x < grid.cols() && y < grid.rows() =>
            {
                (x, y)
            }
            _ => (cursor.x, cursor.y),
        }
    }

    /// 视口第 `y` 行的格子：顶部 `history_rows` 行取历史，其余取屏幕第 `y - history_rows` 行。
    /// 历史是按别的列数推来的（改尺寸与图层更新之间）时返回 `None`（画空行），等下一份图层。
    pub fn row<'a>(&'a self, grid: &'a Grid, y: u16) -> Option<&'a [Cell]> {
        let above = self.above();
        let visible = self.history_rows - above;
        if y >= visible {
            return Some(grid.row(y - visible));
        }
        if self.history_cols != grid.cols() {
            return None;
        }
        let cols = usize::from(grid.cols());
        let start = usize::from(y + above) * cols;
        self.history.get(start..start + cols)
    }

    /// 视口上画的文字（回看时顶部是历史行），写法同 [`Grid::screen_text`]：验收读「画上了什么」（SIGO-187）。
    /// 贴底时叠上预测回显的字（它们也画在画面上）。
    pub fn viewport_text(&self, grid: &Grid) -> String {
        let mut rows: Vec<Vec<Cell>> = (0..grid.rows())
            .map(|y| self.row(grid, y).unwrap_or(&[]).to_vec())
            .collect();
        for cell in self.prediction(grid) {
            if let Some(slot) = rows
                .get_mut(usize::from(cell.row))
                .and_then(|row| row.get_mut(usize::from(cell.col)))
            {
                *slot = Cell {
                    text: cell.text,
                    width: cell.width,
                    ..Cell::BLANK
                };
            }
        }
        grid.text_of(rows.iter().map(Vec::as_slice))
    }

    /// 回看中不画光标（与 CanvasRenderer 一致，光标只在视口贴底时画），闪烁暗相也不画。
    pub fn cursor_shown(&self) -> bool {
        self.history_rows == 0 && self.cursor_on
    }

    /// 是否存在选区或搜索匹配（两者都为空时热路径可跳过逐格改色检查）。
    #[inline]
    pub fn has_restyle(&self) -> bool {
        self.selection.is_some() || !self.matches.is_empty()
    }

    /// 是否存在预测回显或预编辑字形。
    #[inline]
    pub fn has_overlay_glyphs(&self) -> bool {
        !self.prediction.is_empty() || !self.preedit.is_empty()
    }

    /// 选中的格子换成选区色；搜索匹配换成匹配色（当前项另一种）；其余原样。选区盖过匹配。
    pub fn restyle(&self, paint: Paint, col: u16, row: u16) -> Paint {
        let colors = match self.selection {
            Some(span) if span.contains(col, row) => Some(self.selection_colors),
            _ => self
                .matches
                .iter()
                .position(|span| span.contains(col, row))
                .map(|index| {
                    if Some(index) == self.active_match {
                        ACTIVE_MATCH_COLORS
                    } else {
                        MATCH_COLORS
                    }
                }),
        };
        match colors {
            Some(colors) => Paint {
                background: colors.background,
                text: colors.foreground,
                coverage: paint.coverage,
            },
            None => paint,
        }
    }

    /// 图层实例需要的槽数。
    pub fn layer_len(&self) -> usize {
        FIXED_LAYER_INSTANCES + (self.prediction.len() + self.preedit.len()) * 2
    }

    /// 预编辑格的字色（选中的分节反色）。
    fn preedit_colors(cell: &PreeditCell, theme: &Theme) -> (Rgb, Rgb) {
        if cell.selected {
            (theme.background, theme.foreground)
        } else {
            (theme.foreground, theme.background)
        }
    }

    /// 要画字的预编辑格与字色（落在网格内的）。字形由场景经字体栈画在图层之上（SIGO-184）。
    pub fn preedit_glyphs<'s>(
        &'s self,
        grid: &Grid,
        theme: &'s Theme,
    ) -> impl Iterator<Item = (&'s PreeditCell, Rgb)> + 's {
        let (rows, cols) = (grid.rows(), grid.cols());
        self.preedit
            .iter()
            .filter(move |cell| cell.row < rows && cell.col < cols)
            .map(move |cell| (cell, Self::preedit_colors(cell, theme).0))
    }

    /// 写图层实例到 `slots`（长度 ≥ [`Self::layer_len`]，多出的清空）。预编辑的字形另见 [`Self::preedit_glyphs`]。
    pub fn build(&self, slots: &mut [Instance], grid: &Grid, theme: &Theme, metrics: Metrics) {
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
            // 滚动条不随亚行滚动平移（PINNED）。
            slots[1] = pinned(
                [bar.left - STRIP_LEFT, 0.0, STRIP_WIDTH, height],
                theme.background,
                dpr,
            );
            slots[2] = pinned(
                [bar.left, bar.track_top, BAR_WIDTH, bar.track_height],
                track,
                dpr,
            );
            slots[3] = pinned(
                [bar.left, bar.thumb_top, BAR_WIDTH, bar.thumb_height],
                over_gray(track, thumb_alpha * bar.opacity),
                dpr,
            );
        }
        let rows = grid.rows();
        let cols = grid.cols();
        let (predicted, rest) =
            slots[FIXED_LAYER_INSTANCES..].split_at_mut(self.prediction.len() * 2);
        // 预测回显：字格底盖住格子与原光标，底部细线是预测样式；字形见 [`Self::prediction`]。
        for (cell, pair) in self
            .prediction(grid)
            .zip(predicted.as_chunks_mut::<2>().0.iter_mut())
        {
            let x = f32::from(cell.col) * cell_width;
            let y = f32::from(cell.row) * cell_height;
            let width = cell_width * f32::from(cell.width);
            pair[0] = solid([x, y, width, cell_height], theme.background, dpr);
            pair[1] = solid(
                [
                    x,
                    y + cell_height - PREDICTION_UNDERLINE,
                    width,
                    PREDICTION_UNDERLINE,
                ],
                theme.foreground,
                dpr,
            );
        }
        let pairs = rest.as_chunks_mut::<2>().0;
        for (cell, pair) in self.preedit.iter().zip(pairs) {
            if cell.row >= rows || cell.col >= cols {
                continue;
            }
            let (text, background) = Self::preedit_colors(cell, theme);
            let x = f32::from(cell.col) * cell_width;
            let y = f32::from(cell.row) * cell_height;
            let width = cell_width * f32::from(cell.width);
            // 字格的底：盖住下面的格子与光标；字形画在图层之后（字形实例）。
            pair[0] = solid([x, y, width, cell_height], background, dpr);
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
