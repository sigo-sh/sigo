//! 屏幕 SAB 的输入（ADR-0028，SIGO-285）：解析 worker 按行打包的格子（`@sigo/terminal-vt/screen`，格式见该包
//! `layout.ts`）直接写进 [`Grid`]。每格 4 个 u32：码位、前景、背景、样式；颜色 bit 24–25 是来源
//! （0 默认、1 调色板、2 真彩色）；样式低 8 位与 [`crate::grid::attrs`] 同值，bit 8–9 是宽度（0 窄、1 宽、
//! 2 宽字尾格、3 行尾占位），bit 11 表示行附加区有这一格的附加码位。
//!
//! 行是外部输入（另一个线程写的共享内存）：长度与行号逐一核对，不合规返回 [`RowError`]。

use std::fmt;

use crate::grid::{Cell, Color, Cursor, CursorShape, Grid, TextKey, UnderlineStyle};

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

/// 将一行打包格子原地写进 `grid` 的第 `y` 行（单码点零分配，仅多码点字素簇借用 `scratch`）。
fn write_packed_row(grid: &mut Grid, y: u16, cells: &[u32], extras: &[u32], scratch: &mut String) {
    for (x, &[codepoint, fg, bg, style]) in cells.as_chunks::<CELL_WORDS>().0.iter().enumerate() {
        let width = match (style >> 8) & 3 {
            1 => 2,
            2 => 0,
            _ => 1,
        };
        let text = if codepoint == 0 {
            TextKey::BLANK
        } else if let Some(first) = char::from_u32(codepoint) {
            if style & STYLE_GRAPHEME == 0 {
                TextKey(u32::from(first))
            } else {
                let extra = extra_codepoints(extras, x);
                if extra.is_empty() {
                    TextKey(u32::from(first))
                } else {
                    scratch.clear();
                    scratch.push(first);
                    scratch.extend(extra.iter().filter_map(|&cp| char::from_u32(cp)));
                    grid.intern_text(scratch)
                }
            }
        } else {
            TextKey::BLANK
        };
        grid.set_cell(
            y,
            x,
            Cell {
                text,
                width,
                attrs: (style & 0xff) as u8,
                underline: UnderlineStyle::from_code((style >> 13) & 7),
                fg: color(fg),
                bg: color(bg),
            },
        );
    }
    grid.mark_row_dirty(y);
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
    let mut scratch = String::new();
    write_packed_row(grid, y, cells, extras, &mut scratch);
    Ok(())
}

/// 批量写多行打包格子：
/// - `rows`：行号列表（长度为 N）；
/// - `cells`：N 行紧密拼接的打包格子（共 `N * cols * 4` 个 u32）；
/// - `extras`：所有带附加区行的紧凑拼接；
/// - `extra_spans`：空切片表示全部行无附加区；否则长度为 `N * 2`，每行一对 `[offset, len]`。
///
/// 先整批校验长度与边界，全部合法后原地写入，不合规时保持网格不变并返回错误。
pub fn apply_packed_rows(
    grid: &mut Grid,
    rows: &[u16],
    cells: &[u32],
    extras: &[u32],
    extra_spans: &[u32],
) -> Result<(), RowError> {
    let cols = usize::from(grid.cols());
    let row_words = cols * CELL_WORDS;
    let expected_cells = rows.len().saturating_mul(row_words);
    if cells.len() != expected_cells {
        return Err(RowError(format!(
            "批量 {} 行有 {} 个字，应为 {expected_cells}",
            rows.len(),
            cells.len()
        )));
    }
    if !extra_spans.is_empty() && extra_spans.len() != rows.len() * 2 {
        return Err(RowError(format!(
            "附加区索引长度 {} 与 {} 行不符",
            extra_spans.len(),
            rows.len()
        )));
    }
    let total_rows = grid.rows();
    for (index, &y) in rows.iter().enumerate() {
        if y >= total_rows {
            return Err(RowError(format!("行号 {y} 超出 {total_rows} 行")));
        }
        if !extra_spans.is_empty() {
            let offset = extra_spans[index * 2] as usize;
            let len = extra_spans[index * 2 + 1] as usize;
            let end = offset
                .checked_add(len)
                .ok_or_else(|| RowError(format!("第 {y} 行附加区索引溢出")))?;
            if end > extras.len() {
                return Err(RowError(format!(
                    "第 {y} 行附加区区间 {offset}..{end} 超出 {}",
                    extras.len()
                )));
            }
        }
    }
    let mut scratch = String::new();
    for (index, &y) in rows.iter().enumerate() {
        let cell_slice = &cells[index * row_words..(index + 1) * row_words];
        let extra_slice = if extra_spans.is_empty() {
            &[][..]
        } else {
            let offset = extra_spans[index * 2] as usize;
            let len = extra_spans[index * 2 + 1] as usize;
            &extras[offset..offset + len]
        };
        write_packed_row(grid, y, cell_slice, extra_slice, &mut scratch);
    }
    Ok(())
}

#[cfg(test)]
#[path = "packed_tests.rs"]
mod tests;
