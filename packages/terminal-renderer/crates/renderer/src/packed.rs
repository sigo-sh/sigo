//! 屏幕 SAB 的输入（ADR-0028，SIGO-285）：解析 worker 按行打包的格子（`@sigo/terminal-vt/screen`，格式见该包
//! `layout.ts`）直接写进 [`Grid`]。每格 4 个 u32：码位、前景、背景、样式；颜色 bit 24–25 是来源
//! （0 默认、1 调色板、2 真彩色）；样式低 8 位与 [`crate::grid::attrs`] 同值，bit 8–9 是宽度（0 窄、1 宽、
//! 2 宽字尾格、3 行尾占位），bit 11 表示行附加区有这一格的附加码位。
//!
//! 行是外部输入（另一个线程写的共享内存）：长度与行号逐一核对，不合规返回 [`RowError`]。

use std::fmt;

use crate::grid::{Cell, Color, Cursor, CursorShape, Grid, UnderlineStyle};

/// 打包行不合规。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RowError(String);

impl fmt::Display for RowError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "屏幕行不合规：{}", self.0)
    }
}

impl std::error::Error for RowError {}

const CELL_WORDS: usize = 4;
const EXTRA_WORDS: usize = 256;
const STYLE_GRAPHEME: u32 = 1 << 11;
const CURSOR_VISIBLE: u32 = 2;

/// 一次读屏的头部（info 槽位里渲染要用的部分）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Screen {
    pub cols: u16,
    pub rows: u16,
    pub cursor_x: u16,
    pub cursor_y: u16,
    /// `CURSOR` 标志位：1 在视口内、2 可见。
    pub cursor_flags: u32,
    /// 0 竖线、1 实心块、2 下划线、3 空心块。
    pub cursor_style: u32,
    pub modes: u32,
}

/// 按头部改网格尺寸（变了就清空等整屏）、光标与模式位。
pub fn set_screen(grid: &mut Grid, screen: &Screen) {
    let (cols, rows) = (screen.cols.max(1), screen.rows.max(1));
    if cols != grid.cols() || rows != grid.rows() {
        grid.reshape(cols, rows);
    }
    let shape = match screen.cursor_style {
        0 => CursorShape::Bar,
        1 => CursorShape::Block,
        2 => CursorShape::Underline,
        _ => CursorShape::BlockHollow,
    };
    grid.place_cursor(
        Cursor {
            x: screen.cursor_x,
            y: screen.cursor_y,
            visible: screen.cursor_flags & CURSOR_VISIBLE != 0,
            shape,
        },
        screen.modes,
    );
}

fn color(word: u32) -> Color {
    match (word >> 24) & 3 {
        1 => Color::Palette((word & 0xff) as u8),
        2 => Color::Rgb((word >> 16) as u8, (word >> 8) as u8, word as u8),
        _ => Color::Default,
    }
}

/// 行附加区里第 `x` 格的附加码位（kind 1 记录）。
fn extra_codepoints(extras: &[u32], x: usize) -> &[u32] {
    let used = (extras.first().copied().unwrap_or(0) & 0x3fff_ffff) as usize;
    let end = (1 + used).min(extras.len()).min(EXTRA_WORDS);
    let mut at = 1;
    while at + 2 <= end {
        let kind = extras[at] >> 24;
        let len = (extras[at] & 0xff_ffff) as usize;
        let span = extras[at + 1] & 0xffff;
        let payload = at + 2;
        let words = if kind == 2 { len.div_ceil(4) } else { len };
        if kind == 1 && span as usize == x {
            return extras.get(payload..(payload + len).min(end)).unwrap_or(&[]);
        }
        if kind != 1 && kind != 2 {
            break;
        }
        at = payload + words;
    }
    &[]
}

/// 写一行打包格子（`cells` 恰好 cols × 4 个 u32，`extras` 是这一行的附加区）。
pub fn apply_packed_row(
    grid: &mut Grid,
    y: u16,
    cells: &[u32],
    extras: &[u32],
) -> Result<(), RowError> {
    let cols = usize::from(grid.cols());
    if y >= grid.rows() {
        return Err(RowError(format!("行号 {y} 超出 {} 行", grid.rows())));
    }
    if cells.len() != cols * CELL_WORDS {
        return Err(RowError(format!(
            "第 {y} 行有 {} 个字，应为 {}",
            cells.len(),
            cols * CELL_WORDS
        )));
    }
    let mut row = Vec::with_capacity(cols);
    let mut text = String::new();
    for (x, &[codepoint, fg, bg, style]) in cells.as_chunks::<CELL_WORDS>().0.iter().enumerate() {
        let width = match (style >> 8) & 3 {
            1 => 2,
            2 => 0,
            _ => 1,
        };
        text.clear();
        if let Some(first) = char::from_u32(codepoint).filter(|_| codepoint != 0) {
            text.push(first);
            if style & STYLE_GRAPHEME != 0 {
                text.extend(
                    extra_codepoints(extras, x)
                        .iter()
                        .filter_map(|&extra| char::from_u32(extra)),
                );
            }
        }
        row.push(Cell {
            text: grid.intern_text(&text),
            width,
            attrs: (style & 0xff) as u8,
            underline: UnderlineStyle::from_code((style >> 13) & 7),
            fg: color(fg),
            bg: color(bg),
        });
    }
    grid.put_row(y, &row);
    Ok(())
}

#[cfg(test)]
#[path = "packed_tests.rs"]
mod tests;
