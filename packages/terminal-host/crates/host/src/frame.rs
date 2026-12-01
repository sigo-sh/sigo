//! 屏幕差分协议 v1 的编码（Host → 渲染端，ADR-0017「差分帧格式」）。解码在 `src/frame.ts`。
//!
//! 全部小端。帧头 8 字节：`u8 版本(=1)`、`u8 类型`、`u16 列`、`u16 行`、`u16 保留(=0)`。
//! - 尺寸帧（3）：只有帧头。
//! - 整屏快照（1）/ 增量（2）：帧头之后是
//!   `u8 标志(bit0 带标题)`、`u16 光标列`、`u16 光标行`、`u8 光标(bit0 可见，bit1-2 形状)`、`u32 模式位`、
//!   `[u32 标题字节数 + UTF-8]`、`u16 行数`，再逐行 `u16 行号`、`u16 区段数`，逐区段
//!   `u8 样式位`、`颜色 前景`、`颜色 背景`、`u16 格数`，逐格 `u8 宽度(0 尾格/1/2)`、`u8 字节数`、`UTF-8`。
//!   颜色是 `u8 标记(0 默认/1 调色板/2 真彩色)` 加 0、1、3 字节。每行的格数之和等于列数。
//!   快照带全部行与标题；增量只带脏行，标题变了才带。
//! - 历史帧（4，SIGO-181）：帧头之后 `u8 标志(bit0 重来，bit1 页)`、`u64 最旧序号`、`u64 末尾序号`、
//!   `u64 首行序号`、`u16 行数`，再逐行一个区段列表（同上，没有行号）。序号给每行历史一个只增的编号：
//!   Host 现有历史是 `[最旧, 末尾)`；追加帧带其中最新的一段（首行 + 行数 = 末尾），页帧应渲染端的拉取请求
//!   带更旧的一段；「重来」时渲染端先丢掉缓存的全部历史行（换行重排、订阅开始、恢复订阅）。
//!
//! SIGO-193 追加（只发给要了附加内容的订阅，旧渲染端收不到）：
//! - 链接：快照 / 增量的标志 bit1、历史帧的标志 bit2 表示帧尾带链接区段：`u16 区段数`，逐区段
//!   `u16 行`（屏幕帧是行号，历史帧是相对首行的下标）、`u16 起列`、`u16 格数`、`u16 URI 字节数`、URI（UTF-8）。
//!   帧里每一行的链接以帧尾区段为准（没有区段的行就没有链接）。
//! - 放置帧（5）：`u16 格宽像素`、`u16 格高像素`（Host 换算放置用的格子），`u16 放置数`，逐放置 13 个 4 字节字段
//!   `u32 图片`、`u32 放置`、`i32 列`、`i32 行`、`u32 x 偏移`、`u32 y 偏移`、`u32 宽`、`u32 高`（像素，Host 格子口径）、
//!   `u32 源 x`、`u32 源 y`、`u32 源宽`、`u32 源高`（原图像素）、`i32 z`。整份替换渲染端的放置。
//! - 图片帧（6）：`u32 图片`、`u32 宽`、`u32 高`（帧里像素的尺寸）、`u32 原宽`、`u32 原高`，再 `宽×高×4` 字节 RGBA。
//!   原图太大时 Host 按整数步长抽样缩小，源矩形仍按原图像素给，渲染端按比例换算。
//! - 剪贴板帧（7）：`u8 目标(0 系统剪贴板/1 选区/2 主选区)`，其余是 UTF-8 文字（程序经 OSC 52 写剪贴板）。

use sigo_ghostty_vt::{Cell, Color, Cursor, CursorStyle, Width};

pub const VERSION: u8 = 1;
pub const KIND_SNAPSHOT: u8 = 1;
pub const KIND_DELTA: u8 = 2;
pub const KIND_SIZE: u8 = 3;
pub const KIND_HISTORY: u8 = 4;
pub const KIND_PLACEMENTS: u8 = 5;
pub const KIND_IMAGE: u8 = 6;
pub const KIND_CLIPBOARD: u8 = 7;

/// 屏幕帧标志：帧尾带链接区段（SIGO-193）。
pub const SCREEN_LINKS: u8 = 2;
/// 历史帧标志：帧尾带链接区段（SIGO-193）。
pub const HISTORY_LINKS: u8 = 4;

/// 历史帧标志：渲染端先丢掉缓存的历史。
pub const HISTORY_RESET: u8 = 1;
/// 历史帧标志：应拉取请求回的一页旧行（不改末尾）。
pub const HISTORY_PAGE: u8 = 2;

/// 搜索坐标取决于屏幕网格、当前画面和历史范围，不受附加内容和按需补页影响。
pub fn affects_search_display(frame: &[u8]) -> bool {
    match frame[1] {
        KIND_SNAPSHOT | KIND_DELTA | KIND_SIZE => true,
        KIND_HISTORY => frame[8] & HISTORY_PAGE == 0,
        _ => false,
    }
}

/// 一份历史帧的内容（见模块说明）。
pub struct History<'a> {
    pub cols: u16,
    pub rows: u16,
    pub flags: u8,
    pub oldest: u64,
    pub end: u64,
    pub first: u64,
    pub lines: &'a [Vec<Cell>],
    /// 帧尾带链接区段（SIGO-193）。
    pub links: bool,
}

/// 一份快照或增量的内容。
pub struct Screen<'a> {
    pub kind: u8,
    pub cols: u16,
    pub rows: u16,
    pub cursor: Cursor,
    pub modes: u32,
    pub title: Option<&'a str>,
    pub lines: &'a [(u16, Vec<Cell>)],
    /// 帧尾带链接区段（SIGO-193）。
    pub links: bool,
}

fn header(out: &mut Vec<u8>, kind: u8, cols: u16, rows: u16) {
    out.push(VERSION);
    out.push(kind);
    out.extend_from_slice(&cols.to_le_bytes());
    out.extend_from_slice(&rows.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
}

/// 给原生订阅生成的屏幕帧标记恢复世代；旧渲染器仍跳过帧头的这两个字节。
pub fn set_resume_id(frame: &mut [u8], resume_id: u16) {
    if matches!(frame[1], KIND_SNAPSHOT | KIND_DELTA) {
        frame[6..8].copy_from_slice(&resume_id.to_le_bytes());
    }
}

pub fn encode_size(cols: u16, rows: u16) -> Vec<u8> {
    let mut out = Vec::with_capacity(8);
    header(&mut out, KIND_SIZE, cols, rows);
    out
}

fn color(out: &mut Vec<u8>, color: Color) {
    match color {
        Color::Default => out.push(0),
        Color::Palette(index) => out.extend_from_slice(&[1, index]),
        Color::Rgb(r, g, b) => out.extend_from_slice(&[2, r, g, b]),
    }
}

fn cursor_byte(cursor: &Cursor) -> u8 {
    let style = match cursor.style {
        CursorStyle::Bar => 0,
        CursorStyle::Block => 1,
        CursorStyle::Underline => 2,
        CursorStyle::BlockHollow => 3,
    };
    u8::from(cursor.visible) | (style << 1)
}

/// 一格的文字：超过 255 字节的字素簇（极少见）只留第一个码点。
fn cell_text(cell: &Cell) -> &str {
    if cell.text.len() <= usize::from(u8::MAX) {
        return &cell.text;
    }
    let end = cell.text.chars().next().map_or(0, char::len_utf8);
    &cell.text[..end]
}

fn line(out: &mut Vec<u8>, cells: &[Cell]) {
    let runs_at = out.len();
    out.extend_from_slice(&0u16.to_le_bytes());
    let mut runs: u16 = 0;
    let mut start = 0;
    while start < cells.len() {
        let first = &cells[start];
        let end = cells[start..]
            .iter()
            .position(|cell| {
                cell.attrs != first.attrs || cell.fg != first.fg || cell.bg != first.bg
            })
            .map_or(cells.len(), |offset| start + offset);
        out.push(first.attrs);
        color(out, first.fg);
        color(out, first.bg);
        let count = u16::try_from(end - start).unwrap_or(u16::MAX);
        out.extend_from_slice(&count.to_le_bytes());
        for cell in &cells[start..end] {
            out.push(match cell.width {
                Width::Spacer => 0,
                Width::Narrow => 1,
                Width::Wide => 2,
            });
            let text = cell_text(cell);
            out.push(text.len() as u8);
            out.extend_from_slice(text.as_bytes());
        }
        runs += 1;
        start = end;
    }
    out[runs_at..runs_at + 2].copy_from_slice(&runs.to_le_bytes());
}

pub fn encode_screen(screen: &Screen<'_>) -> Vec<u8> {
    let mut out = Vec::with_capacity(32 + screen.lines.len() * usize::from(screen.cols) * 3);
    header(&mut out, screen.kind, screen.cols, screen.rows);
    out.push(u8::from(screen.title.is_some()) | if screen.links { SCREEN_LINKS } else { 0 });
    out.extend_from_slice(&screen.cursor.x.to_le_bytes());
    out.extend_from_slice(&screen.cursor.y.to_le_bytes());
    out.push(cursor_byte(&screen.cursor));
    out.extend_from_slice(&screen.modes.to_le_bytes());
    if let Some(title) = screen.title {
        out.extend_from_slice(&(title.len() as u32).to_le_bytes());
        out.extend_from_slice(title.as_bytes());
    }
    out.extend_from_slice(&(screen.lines.len() as u16).to_le_bytes());
    for (y, cells) in screen.lines {
        out.extend_from_slice(&y.to_le_bytes());
        line(&mut out, cells);
    }
    if screen.links {
        link_spans(
            &mut out,
            screen.lines.iter().map(|(y, cells)| (*y, cells.as_slice())),
        );
    }
    out
}

/// 帧尾的链接区段：每行里目标相同的连续格子算一段（宽字符的尾格随前一格）。
fn link_spans<'a>(out: &mut Vec<u8>, lines: impl Iterator<Item = (u16, &'a [Cell])>) {
    let count_at = out.len();
    out.extend_from_slice(&0u16.to_le_bytes());
    let mut count: u16 = 0;
    for (y, cells) in lines {
        let mut x = 0;
        while x < cells.len() && count < u16::MAX {
            let Some(uri) = cells[x]
                .link
                .as_deref()
                .filter(|uri| uri.len() <= usize::from(u16::MAX))
            else {
                x += 1;
                continue;
            };
            let start = x;
            while x < cells.len() && cells[x].link.as_deref() == Some(uri) {
                x += 1;
            }
            out.extend_from_slice(&y.to_le_bytes());
            out.extend_from_slice(&(start as u16).to_le_bytes());
            out.extend_from_slice(&((x - start) as u16).to_le_bytes());
            out.extend_from_slice(&(uri.len() as u16).to_le_bytes());
            out.extend_from_slice(uri.as_bytes());
            count += 1;
        }
    }
    out[count_at..count_at + 2].copy_from_slice(&count.to_le_bytes());
}

/// 放置帧（5）：`cell` 是 Host 换算放置用的格子像素。
pub fn encode_placements(
    cols: u16,
    rows: u16,
    cell: (u32, u32),
    placements: &[sigo_ghostty_vt::Placement],
) -> Vec<u8> {
    let mut out = Vec::with_capacity(14 + placements.len() * 52);
    header(&mut out, KIND_PLACEMENTS, cols, rows);
    let clamp = |value: u32| u16::try_from(value).unwrap_or(u16::MAX);
    out.extend_from_slice(&clamp(cell.0).to_le_bytes());
    out.extend_from_slice(&clamp(cell.1).to_le_bytes());
    let count = u16::try_from(placements.len()).unwrap_or(u16::MAX);
    out.extend_from_slice(&count.to_le_bytes());
    for p in placements.iter().take(usize::from(count)) {
        for value in [p.image, p.placement] {
            out.extend_from_slice(&value.to_le_bytes());
        }
        for value in [p.col, p.row] {
            out.extend_from_slice(&value.to_le_bytes());
        }
        for value in [
            p.x_offset,
            p.y_offset,
            p.width,
            p.height,
            p.source_x,
            p.source_y,
            p.source_width,
            p.source_height,
        ] {
            out.extend_from_slice(&value.to_le_bytes());
        }
        out.extend_from_slice(&p.z.to_le_bytes());
    }
    out
}

/// 图片帧（6）：`rgba` 是 `width`×`height` 的像素，`original` 是原图尺寸（缩小过时不同）。
pub fn encode_image(
    cols: u16,
    rows: u16,
    id: u32,
    (width, height): (u32, u32),
    original: (u32, u32),
    rgba: &[u8],
) -> Vec<u8> {
    let mut out = Vec::with_capacity(28 + rgba.len());
    header(&mut out, KIND_IMAGE, cols, rows);
    for value in [id, width, height, original.0, original.1] {
        out.extend_from_slice(&value.to_le_bytes());
    }
    out.extend_from_slice(rgba);
    out
}

/// 剪贴板帧（7）。
pub fn encode_clipboard(cols: u16, rows: u16, target: u8, text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(9 + text.len());
    header(&mut out, KIND_CLIPBOARD, cols, rows);
    out.push(target);
    out.extend_from_slice(text.as_bytes());
    out
}

pub fn encode_history(history: &History<'_>) -> Vec<u8> {
    let mut out =
        Vec::with_capacity(36 + history.lines.len() * usize::from(history.cols.max(1)) * 3);
    header(&mut out, KIND_HISTORY, history.cols, history.rows);
    out.push(history.flags | if history.links { HISTORY_LINKS } else { 0 });
    out.extend_from_slice(&history.oldest.to_le_bytes());
    out.extend_from_slice(&history.end.to_le_bytes());
    out.extend_from_slice(&history.first.to_le_bytes());
    let count = u16::try_from(history.lines.len()).unwrap_or(u16::MAX);
    out.extend_from_slice(&count.to_le_bytes());
    for cells in history.lines.iter().take(usize::from(count)) {
        line(&mut out, cells);
    }
    if history.links {
        link_spans(
            &mut out,
            history
                .lines
                .iter()
                .take(usize::from(count))
                .enumerate()
                .map(|(index, cells)| (index as u16, cells.as_slice())),
        );
    }
    out
}
