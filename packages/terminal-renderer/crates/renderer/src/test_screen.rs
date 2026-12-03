// 测试用屏幕构造器：按 @sigo/terminal-vt 打包格子的格式（见 packed.rs）手写一次读屏，经 [`crate::packed`]
// 写进网格（与 Worker 读屏幕 SAB 同一条路）。写法沿用区段：同一样式、颜色的一串格子。

use crate::grid::Grid;
use crate::packed::{Screen as Header, apply_packed_row, set_screen};

const EXTRA_WORDS: usize = 256;
const STYLE_GRAPHEME: u32 = 1 << 11;

/// 默认色。
pub const DEFAULT: &[u8] = &[0];

/// 一个区段：样式位、前景色、背景色（`[0]` 默认、`[1, n]` 调色板、`[2, r, g, b]` 真彩色）、各格（宽度 0 尾格 /
/// 1 窄 / 2 宽、文字）。
pub type Run<'a> = (u8, &'a [u8], &'a [u8], &'a [(u8, &'a str)]);

pub struct Screen {
    header: Header,
    lines: Vec<(u16, Vec<u32>, Vec<u32>)>,
}

fn color(bytes: &[u8]) -> u32 {
    match *bytes {
        [1, index] => (1 << 24) | u32::from(index),
        [2, r, g, b] => (2 << 24) | (u32::from(r) << 16) | (u32::from(g) << 8) | u32::from(b),
        _ => 0,
    }
}

impl Screen {
    /// `cols × rows` 的一次读屏；尺寸与网格相同时只写给出的行（等同增量）。
    pub fn new(cols: u16, rows: u16) -> Self {
        Self {
            header: Header {
                cols,
                rows,
                cursor_x: 0,
                cursor_y: 0,
                cursor_flags: 0,
                cursor_style: 1,
                modes: 0,
            },
            lines: Vec::new(),
        }
    }

    /// 光标 `(x, y, 位)`：bit0 可见，bit1–2 形状（0 竖线、1 实心块、2 下划线、3 空心块）；模式位。
    pub fn cursor(mut self, cursor: (u16, u16, u8), modes: u32) -> Self {
        self.header.cursor_x = cursor.0;
        self.header.cursor_y = cursor.1;
        self.header.cursor_flags = if cursor.2 & 1 == 1 { 3 } else { 1 };
        self.header.cursor_style = u32::from((cursor.2 >> 1) & 3);
        self.header.modes = modes;
        self
    }

    pub fn line(mut self, y: u16, runs: &[Run<'_>]) -> Self {
        let mut cells = Vec::new();
        let mut extras = vec![0u32; EXTRA_WORDS];
        let mut used = 0usize;
        let mut x = 0u32;
        for (attrs, fg, bg, run) in runs {
            for (width, text) in *run {
                let mut chars = text.chars().map(u32::from);
                let first = chars.next().unwrap_or(0);
                let rest: Vec<u32> = chars.collect();
                let width_bits = match width {
                    2 => 1,
                    0 => 2,
                    _ => 0,
                };
                let mut style = u32::from(*attrs) | (width_bits << 8);
                if !rest.is_empty() {
                    style |= STYLE_GRAPHEME;
                    extras[1 + used] = (1 << 24) | rest.len() as u32;
                    extras[2 + used] = x;
                    extras[3 + used..3 + used + rest.len()].copy_from_slice(&rest);
                    used += 2 + rest.len();
                }
                cells.extend_from_slice(&[first, color(fg), color(bg), style]);
                x += 1;
            }
        }
        extras[0] = used as u32;
        self.lines.push((y, cells, extras));
        self
    }

    /// 写进网格：先头部（尺寸变了清空），再逐行。
    pub fn apply(&self, grid: &mut Grid) {
        set_screen(grid, &self.header);
        for (y, cells, extras) in &self.lines {
            apply_packed_row(grid, *y, cells, extras).expect("测试行合规");
        }
    }
}
