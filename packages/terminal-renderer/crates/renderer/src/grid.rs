//! 渲染端的屏幕网格：屏幕 SAB 的行经 [`crate::packed`] 写进来（ADR-0028），记脏行。

use std::collections::HashMap;

/// 格子颜色，保留来源（主题在渲染时解析）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Color {
    Default,
    Palette(u8),
    Rgb(u8, u8, u8),
}

/// 光标形状（屏幕里带的程序要求的形状；当前渲染按外观设置画，见 [`crate::scene::CursorLook`]）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CursorShape {
    Bar,
    Block,
    Underline,
    BlockHollow,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cursor {
    pub x: u16,
    pub y: u16,
    pub visible: bool,
    pub shape: CursorShape,
}

/// 一格的文字：单码点直接存码点；多码点字素簇存进驻留表，键带最高位。0 是空白格。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct TextKey(pub u32);

impl TextKey {
    pub const BLANK: TextKey = TextKey(0);
    const CLUSTER: u32 = 0x8000_0000;
}

/// 样式位（与 @sigo/terminal-vt 打包格子的低 8 位同值）。
pub mod attrs {
    pub const BOLD: u8 = 1;
    pub const ITALIC: u8 = 2;
    pub const UNDERLINE: u8 = 4;
    pub const STRIKETHROUGH: u8 = 8;
    pub const INVERSE: u8 = 16;
    pub const INVISIBLE: u8 = 32;
    pub const FAINT: u8 = 128;
}

/// 下划线样式（与 ghostty 的 `SgrUnderline` 同值，打包行 bit 13–15）。没有样式而有 [`attrs::UNDERLINE`] 时
/// 按单线画。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum UnderlineStyle {
    #[default]
    None,
    Single,
    Double,
    Curly,
    Dotted,
    Dashed,
}

impl UnderlineStyle {
    pub fn from_code(code: u32) -> Self {
        match code {
            1 => Self::Single,
            2 => Self::Double,
            3 => Self::Curly,
            4 => Self::Dotted,
            5 => Self::Dashed,
            _ => Self::None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cell {
    pub text: TextKey,
    /// 0 是宽字符尾格（不画），1 窄，2 宽。
    pub width: u8,
    pub attrs: u8,
    /// 下划线样式；[`UnderlineStyle::None`] 而 attrs 有下划线位时按单线画。
    pub underline: UnderlineStyle,
    pub fg: Color,
    pub bg: Color,
}

impl Cell {
    pub const BLANK: Cell = Cell {
        text: TextKey::BLANK,
        width: 1,
        attrs: 0,
        underline: UnderlineStyle::None,
        fg: Color::Default,
        bg: Color::Default,
    };
}

pub struct Grid {
    cols: u16,
    rows: u16,
    cells: Vec<Cell>,
    dirty: Vec<bool>,
    full: bool,
    cursor: Cursor,
    modes: u32,
    clusters: Vec<Box<str>>,
    cluster_keys: HashMap<Box<str>, u32>,
}

impl Default for Grid {
    fn default() -> Self {
        Self::new(1, 1)
    }
}

impl Grid {
    pub fn new(cols: u16, rows: u16) -> Self {
        let count = usize::from(cols) * usize::from(rows);
        Self {
            cols,
            rows,
            cells: vec![Cell::BLANK; count],
            dirty: vec![true; usize::from(rows)],
            full: true,
            cursor: Cursor {
                x: 0,
                y: 0,
                visible: true,
                shape: CursorShape::Block,
            },
            modes: 0,
            clusters: Vec::new(),
            cluster_keys: HashMap::new(),
        }
    }

    pub fn cols(&self) -> u16 {
        self.cols
    }

    pub fn rows(&self) -> u16 {
        self.rows
    }

    pub fn cursor(&self) -> Cursor {
        self.cursor
    }

    pub fn modes(&self) -> u32 {
        self.modes
    }

    pub fn row(&self, y: u16) -> &[Cell] {
        let cols = usize::from(self.cols);
        let start = usize::from(y) * cols;
        &self.cells[start..start + cols]
    }

    /// 一格的文字（空白格是空串）。
    pub fn text(&self, key: TextKey) -> TextRef<'_> {
        if key == TextKey::BLANK {
            TextRef::Blank
        } else if key.0 & TextKey::CLUSTER != 0 {
            let index = (key.0 & !TextKey::CLUSTER) as usize;
            TextRef::Cluster(self.clusters.get(index).map_or("", |text| text))
        } else {
            char::from_u32(key.0).map_or(TextRef::Blank, TextRef::Char)
        }
    }

    /// 屏幕文字（与 `hc read` 同写法：每行去尾空白、宽字符尾格跳过、去掉末尾空行）。
    /// 渲染器画的就是这份网格：验收与开发埋点据此读「画上了什么」（SIGO-187）。
    pub fn screen_text(&self) -> String {
        self.text_of((0..self.rows).map(|y| self.row(y)))
    }

    /// 按 [`Grid::screen_text`] 的写法把若干行格子（文字键属于这个网格）拼成文字。
    pub fn text_of<'a>(&self, rows: impl IntoIterator<Item = &'a [Cell]>) -> String {
        let mut lines: Vec<String> = rows
            .into_iter()
            .map(|row| {
                let mut line = String::new();
                for cell in row {
                    if cell.width == 0 {
                        continue;
                    }
                    match self.text(cell.text) {
                        TextRef::Blank => line.push(' '),
                        TextRef::Char(c) => line.push(c),
                        TextRef::Cluster(text) => line.push_str(text),
                    }
                }
                line.truncate(line.trim_end().len());
                line
            })
            .collect();
        while lines.last().is_some_and(String::is_empty) {
            lines.pop();
        }
        lines.join("\n")
    }

    pub fn needs_full(&self) -> bool {
        self.full
    }

    pub fn is_dirty(&self, y: u16) -> bool {
        self.full || self.dirty.get(usize::from(y)).copied().unwrap_or(false)
    }

    /// 标记整屏要重画（换主题、换字体、换光标外观之后）。
    pub fn invalidate(&mut self) {
        self.full = true;
    }

    pub fn clear_dirty(&mut self) {
        self.full = false;
        self.dirty.fill(false);
    }

    /// 换网格尺寸（SAB 输入，SIGO-285）：清空并等整屏。
    pub(crate) fn reshape(&mut self, cols: u16, rows: u16) {
        self.cols = cols;
        self.rows = rows;
        self.cells = vec![Cell::BLANK; usize::from(cols) * usize::from(rows)];
        self.dirty = vec![true; usize::from(rows)];
        self.full = true;
    }

    /// 放光标与模式位（SAB 输入）：光标离开与到达的行都要重画。
    pub(crate) fn place_cursor(&mut self, cursor: Cursor, modes: u32) {
        let previous = self.cursor.y;
        if self.cursor != cursor {
            for y in [previous, cursor.y] {
                if let Some(row) = self.dirty.get_mut(usize::from(y)) {
                    *row = true;
                }
            }
        }
        self.cursor = cursor;
        self.modes = modes;
    }

    /// 整行替换（SAB 输入）；调用方保证 `y` 在范围内、`cells` 恰好 cols 格。
    #[allow(dead_code)]
    pub(crate) fn put_row(&mut self, y: u16, cells: &[Cell]) {
        let cols = usize::from(self.cols);
        let start = usize::from(y) * cols;
        self.cells[start..start + cols].copy_from_slice(cells);
        self.dirty[usize::from(y)] = true;
    }

    /// 原地写一格到第 `y` 行第 `x` 列（调用方保证行列在范围内）；用于打包行零分配写入。
    #[inline]
    pub(crate) fn set_cell(&mut self, y: u16, x: usize, cell: Cell) {
        let index = usize::from(y) * usize::from(self.cols) + x;
        self.cells[index] = cell;
    }

    /// 标记第 `y` 行为脏（调用方保证行号在范围内）。
    #[inline]
    pub(crate) fn mark_row_dirty(&mut self, y: u16) {
        self.dirty[usize::from(y)] = true;
    }

    /// 驻留一段字素簇，得到与屏幕格子同一套键（交互图层的历史行、预编辑串用，SIGO-185）。
    pub fn intern_text(&mut self, text: &str) -> TextKey {
        self.intern(text)
    }

    fn intern(&mut self, text: &str) -> TextKey {
        let mut chars = text.chars();
        match (chars.next(), chars.next()) {
            (None, _) => TextKey::BLANK,
            (Some(only), None) => TextKey(u32::from(only)),
            _ => {
                if let Some(&index) = self.cluster_keys.get(text) {
                    return TextKey(index | TextKey::CLUSTER);
                }
                let index = u32::try_from(self.clusters.len()).unwrap_or(0);
                self.clusters.push(text.into());
                self.cluster_keys.insert(text.into(), index);
                TextKey(index | TextKey::CLUSTER)
            }
        }
    }
}

/// 一格文字的借用视图。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TextRef<'a> {
    Blank,
    Char(char),
    Cluster(&'a str),
}

#[cfg(test)]
#[path = "grid_tests.rs"]
mod tests;
