//! 从 render_state 读屏幕：逐行取格子、光标与模式，供 Host 产出屏幕差分（SIGO-179）。
//!
//! 读法参照 herdr-app `src/vt.rs` 的 `Vt::frame` / `read_cell`（Apache-2.0）：`ghostty_render_state_update`
//! 之后按全局脏标记决定整屏还是只读脏行，读完 `ghostty_render_state_clean`。颜色保留来源（默认 / 调色板序号 /
//! 真彩色），由镜像按自己的主题解析，换主题不必重建 Host 状态。

use std::ffi::c_void;
use std::ptr;

use crate::ffi;

/// 格子颜色的来源。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Color {
    /// 终端默认色（镜像用主题的前景 / 背景）。
    Default,
    /// 调色板序号（0–255）。
    Palette(u8),
    Rgb(u8, u8, u8),
}

/// 格子宽度：宽字符占两格，第二格是不画的尾格。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Width {
    /// 宽字符的尾格，或行尾放不下宽字符时的占位格。
    Spacer,
    Narrow,
    Wide,
}

/// 样式位，与 ghostty-web `CellFlags` 同值（BOLD=1 … FAINT=128）。
pub mod attr {
    pub const BOLD: u8 = 1;
    pub const ITALIC: u8 = 2;
    pub const UNDERLINE: u8 = 4;
    pub const STRIKETHROUGH: u8 = 8;
    pub const INVERSE: u8 = 16;
    pub const INVISIBLE: u8 = 32;
    pub const BLINK: u8 = 64;
    pub const FAINT: u8 = 128;
}

/// 一个格子。`text` 为空表示空白格。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cell {
    pub text: String,
    pub width: Width,
    pub attrs: u8,
    pub fg: Color,
    pub bg: Color,
    /// OSC 8 超链接的目标（SIGO-193）；不在链接里为 None。
    pub link: Option<String>,
}

/// 光标形状（DECSCUSR）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CursorStyle {
    Bar,
    Block,
    Underline,
    BlockHollow,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cursor {
    pub x: u16,
    pub y: u16,
    /// 程序没隐藏光标（DECTCEM）且光标在视口里。
    pub visible: bool,
    pub style: CursorStyle,
}

/// 一次读取：`full` 时 `rows` 是全部行，否则只有脏行。
#[derive(Debug, Clone)]
pub struct Capture {
    pub cols: u16,
    pub rows: u16,
    pub full: bool,
    pub lines: Vec<(u16, Vec<Cell>)>,
    pub cursor: Cursor,
}

/// render_state 及其行、格迭代器；随 Terminal 一起创建与释放。
pub(crate) struct RenderState {
    state: ffi::RenderState,
    rows: ffi::RowIterator,
    cells: ffi::RowCells,
}

impl RenderState {
    pub(crate) fn new() -> RenderState {
        let mut state = ptr::null_mut();
        let mut rows = ptr::null_mut();
        let mut cells = ptr::null_mut();
        // SAFETY: 空分配器表示用库的默认分配器；三个出参都是可写的句柄位置。
        unsafe {
            assert_eq!(
                ffi::ghostty_render_state_new(ptr::null(), &mut state),
                ffi::SUCCESS
            );
            assert_eq!(
                ffi::ghostty_render_state_row_iterator_new(ptr::null(), &mut rows),
                ffi::SUCCESS
            );
            assert_eq!(
                ffi::ghostty_render_state_row_cells_new(ptr::null(), &mut cells),
                ffi::SUCCESS
            );
        }
        RenderState { state, rows, cells }
    }

    /// render_state 句柄（同步输出开始时在回调里更新它，见 `hold.rs`）。
    pub(crate) fn handle(&self) -> ffi::RenderState {
        self.state
    }

    /// 只从终端更新、不读：吸收终端的脏标记（脏行留在本 render_state 里，直到下次读完清脏）。
    pub(crate) fn update(&mut self, terminal: ffi::Terminal) {
        // SAFETY: 两个句柄都有效；update 只读终端、写本 render_state。
        unsafe {
            ffi::ghostty_render_state_update(self.state, terminal);
        }
    }

    /// 从终端更新一次并读出；`force_full` 时不论脏标记都读整屏。读完清脏。
    /// `update` 为 false 时不从终端更新，读的是上次更新留下的那一帧（同步输出期间）。
    pub(crate) fn capture(
        &mut self,
        terminal: ffi::Terminal,
        force_full: bool,
        update: bool,
    ) -> Capture {
        // SAFETY: 句柄都由 new 创建、在 Drop 前有效；各出参类型按 render.h 约定（u16 / int 枚举 /
        // 句柄指针 / 带 size 的结构体）。行与格迭代器只在本次 update 之后、clean 之前使用。
        unsafe {
            if update {
                ffi::ghostty_render_state_update(self.state, terminal);
            }
            let mut cols: u16 = 0;
            let mut rows: u16 = 0;
            ffi::ghostty_render_state_get(self.state, ffi::RS_COLS, (&raw mut cols).cast());
            ffi::ghostty_render_state_get(self.state, ffi::RS_ROWS, (&raw mut rows).cast());
            let mut dirty: i32 = ffi::DIRTY_FULL;
            ffi::ghostty_render_state_get(self.state, ffi::RS_DIRTY, (&raw mut dirty).cast());
            let full = force_full || dirty == ffi::DIRTY_FULL;

            let mut lines = Vec::new();
            if full || dirty != ffi::DIRTY_FALSE {
                ffi::ghostty_render_state_get(
                    self.state,
                    ffi::RS_ROW_ITERATOR,
                    (&raw mut self.rows).cast(),
                );
                let mut y: u16 = 0;
                while ffi::ghostty_render_state_row_iterator_next(self.rows) {
                    let mut row_dirty = true;
                    if !full {
                        ffi::ghostty_render_state_row_get(
                            self.rows,
                            ffi::ROW_DIRTY,
                            (&raw mut row_dirty).cast(),
                        );
                    }
                    if row_dirty {
                        let mut cells = self.read_row();
                        crate::links::resolve(terminal, i32::from(y), &mut cells);
                        lines.push((y, cells));
                    }
                    y += 1;
                }
            }

            let mut cursor = ffi::RenderStateCursor {
                size: size_of::<ffi::RenderStateCursor>(),
                ..Default::default()
            };
            ffi::ghostty_render_state_get(self.state, ffi::RS_CURSOR, (&raw mut cursor).cast());
            ffi::ghostty_render_state_clean(self.state);
            Capture {
                cols,
                rows,
                full,
                lines,
                cursor: Cursor {
                    // 光标落在宽字符尾格时画在宽字符上（与 herdr-app 一致）。
                    x: if cursor.wide_tail {
                        cursor.viewport_x.saturating_sub(1)
                    } else {
                        cursor.viewport_x
                    },
                    y: cursor.viewport_y,
                    visible: cursor.visible && cursor.viewport_has_value,
                    style: match cursor.visual_style {
                        0 => CursorStyle::Bar,
                        2 => CursorStyle::Underline,
                        3 => CursorStyle::BlockHollow,
                        _ => CursorStyle::Block,
                    },
                },
            }
        }
    }

    /// 按 overscan 请求更新一次，读出全部行（含视口外的 overscan 行），每行带相对视口顶的行号
    /// （视口上方为负）。读完清脏。只给历史读取用的那份 render_state 调用。
    pub(crate) fn capture_rows(
        &mut self,
        terminal: ffi::Terminal,
        above: u16,
        below: u16,
    ) -> Vec<(i32, Vec<Cell>)> {
        let overscan = ffi::Overscan { above, below };
        let mut lines = Vec::new();
        // SAFETY: 句柄有效；overscan 结构体按 render.h 布局（两个 u16）；行号出参是 int32。
        // 行与格迭代器只在本次 update 之后、clean 之前使用。
        unsafe {
            ffi::ghostty_render_state_set(
                self.state,
                ffi::RS_OPTION_OVERSCAN,
                (&raw const overscan).cast(),
            );
            ffi::ghostty_render_state_update(self.state, terminal);
            ffi::ghostty_render_state_get(
                self.state,
                ffi::RS_ROW_ITERATOR,
                (&raw mut self.rows).cast(),
            );
            while ffi::ghostty_render_state_row_iterator_next(self.rows) {
                let mut y: i32 = 0;
                ffi::ghostty_render_state_row_get(
                    self.rows,
                    ffi::ROW_VIEWPORT_Y,
                    (&raw mut y).cast(),
                );
                let mut cells = self.read_row();
                crate::links::resolve(terminal, y, &mut cells);
                lines.push((y, cells));
            }
            ffi::ghostty_render_state_clean(self.state);
        }
        lines
    }

    /// 读当前行的全部格子。
    ///
    /// # Safety
    /// 只能在 capture 里、行迭代器停在一行上时调用。
    unsafe fn read_row(&mut self) -> Vec<Cell> {
        let mut cells = Vec::new();
        // SAFETY: 由调用方保证行迭代器有效；格迭代器句柄指针按 ROW_DATA_CELLS 约定传入。
        unsafe {
            ffi::ghostty_render_state_row_get(
                self.rows,
                ffi::ROW_CELLS,
                (&raw mut self.cells).cast(),
            );
            while ffi::ghostty_render_state_row_cells_next(self.cells) {
                cells.push(self.read_cell());
            }
        }
        cells
    }

    /// # Safety
    /// 只能在 read_row 里、格迭代器停在一格上时调用。
    unsafe fn read_cell(&mut self) -> Cell {
        let c = self.cells;
        // SAFETY: 由调用方保证格迭代器有效；各出参类型按 render.h / screen.h / style.h 约定。
        unsafe {
            let mut raw: u64 = 0;
            ffi::ghostty_render_state_row_cells_get(c, ffi::CELL_RAW, (&raw mut raw).cast());
            let mut wide: i32 = 0;
            ffi::ghostty_cell_get(raw, ffi::CELL_DATA_WIDE, (&raw mut wide).cast());
            let width = match wide {
                1 => Width::Wide,
                2 | 3 => Width::Spacer,
                _ => Width::Narrow,
            };

            let mut style = ffi::Style {
                size: size_of::<ffi::Style>(),
                ..Default::default()
            };
            ffi::ghostty_render_state_row_cells_get(c, ffi::CELL_STYLE, (&raw mut style).cast());
            let mut attrs = 0;
            for (on, bit) in [
                (style.bold, attr::BOLD),
                (style.italic, attr::ITALIC),
                (style.underline != 0, attr::UNDERLINE),
                (style.strikethrough, attr::STRIKETHROUGH),
                (style.inverse, attr::INVERSE),
                (style.invisible, attr::INVISIBLE),
                (style.blink, attr::BLINK),
                (style.faint, attr::FAINT),
            ] {
                if on {
                    attrs |= bit;
                }
            }

            // 只有背景色、没有文字的格子（擦除时带底色）把颜色记在格子内容里而不在样式里。
            let mut tag: i32 = 0;
            ffi::ghostty_cell_get(raw, ffi::CELL_DATA_CONTENT_TAG, (&raw mut tag).cast());
            let bg = match tag {
                ffi::CONTENT_BG_PALETTE => {
                    let mut index: u8 = 0;
                    ffi::ghostty_cell_get(
                        raw,
                        ffi::CELL_DATA_COLOR_PALETTE,
                        (&raw mut index).cast(),
                    );
                    Color::Palette(index)
                }
                ffi::CONTENT_BG_RGB => {
                    let mut rgb = ffi::Rgb::default();
                    ffi::ghostty_cell_get(raw, ffi::CELL_DATA_COLOR_RGB, (&raw mut rgb).cast());
                    Color::Rgb(rgb.r, rgb.g, rgb.b)
                }
                _ => style.bg_color.color(),
            };

            let mut text = String::new();
            if width != Width::Spacer {
                let mut len: u32 = 0;
                ffi::ghostty_render_state_row_cells_get(
                    c,
                    ffi::CELL_GRAPHEMES_LEN,
                    (&raw mut len).cast(),
                );
                if len > 0 {
                    let mut codepoints = vec![0u32; len as usize];
                    ffi::ghostty_render_state_row_cells_get(
                        c,
                        ffi::CELL_GRAPHEMES_BUF,
                        codepoints.as_mut_ptr().cast::<c_void>(),
                    );
                    text = codepoints.into_iter().filter_map(char::from_u32).collect();
                }
            }

            // 链接目标不在 render_state 里：先记「有链接」，读完一行后按格子坐标向终端取（见 links.rs）。
            let mut has_link = false;
            ffi::ghostty_cell_get(
                raw,
                ffi::CELL_DATA_HAS_HYPERLINK,
                (&raw mut has_link).cast(),
            );

            Cell {
                text,
                width,
                attrs,
                fg: style.fg_color.color(),
                bg,
                link: has_link.then(String::new),
            }
        }
    }
}

impl Drop for RenderState {
    fn drop(&mut self) {
        // SAFETY: 三个句柄都由 new 创建，只在这里各释放一次。
        unsafe {
            ffi::ghostty_render_state_row_cells_free(self.cells);
            ffi::ghostty_render_state_row_iterator_free(self.rows);
            ffi::ghostty_render_state_free(self.state);
        }
    }
}
