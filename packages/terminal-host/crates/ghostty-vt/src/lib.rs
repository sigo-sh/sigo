//! 终端 Host 用到的 libghostty-vt 调用，包在安全接口后面。
//!
//! FFI 声明与 herdr-core `crates/ghostty-vt`、herdr-app `src/vt.rs`（均 Apache-2.0）同源，只取 Host 当前用到的部分；
//! 键鼠编码由后续票（SIGO-180 起）按需追加。

use std::ptr;

mod effects;
mod history;
mod images;
mod input;
mod links;
mod screen;
mod select;

pub use effects::{ClipboardTarget, ClipboardWrite};
pub use images::{Image, Images, Placement};
pub use input::{
    KeyAction, KeyEncoder, KeyInput, MouseAction, MouseButton, MouseEncoder, MouseInput, mods,
};
pub use screen::{Capture, Cell, Color, Cursor, CursorStyle, Width, attr};
pub use select::{
    Geometry, GestureAction, GestureInput, REPEAT_INTERVAL_NS, ScreenPoint, Search, SearchResult,
    Selected, SelectionGesture,
};

/// 锁定的 Ghostty 提交（`ghostty.json`，与 herdr-core 一致）。
pub const COMMIT: &str = env!("GHOSTTY_COMMIT");
pub const SEARCH_EXTENSION_SHA256: &str = env!("GHOSTTY_SEARCH_EXTENSION_SHA256");

/// 锁定提交的 Ghostty 版本（取自它的 `build.zig.zon`，与 herdr-core 报的 Ghostty 版本同源）。
pub const GHOSTTY_VERSION: &str = env!("GHOSTTY_VERSION");

/// libghostty-vt 的编译优化档。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Optimize {
    Debug,
    ReleaseSafe,
    ReleaseSmall,
    ReleaseFast,
}

impl Optimize {
    /// Zig 的写法（`ReleaseFast` 等）。
    pub fn as_str(self) -> &'static str {
        match self {
            Optimize::Debug => "Debug",
            Optimize::ReleaseSafe => "ReleaseSafe",
            Optimize::ReleaseSmall => "ReleaseSmall",
            Optimize::ReleaseFast => "ReleaseFast",
        }
    }
}

/// 运行时从链接进来的 libghostty-vt 读出的构建信息。
#[derive(Debug, Clone)]
pub struct BuildInfo {
    /// libghostty-vt 自己的版本串（如 `0.1.0-dev`），与 Ghostty 应用版本是两套编号。
    pub version: String,
    pub optimize: Optimize,
}

/// 读链接进来的库自己报告的构建信息（不是编译期常量，证明库确实加载并可调用）。
pub fn build_info() -> BuildInfo {
    let mut version = ffi::GhosttyString {
        ptr: ptr::null(),
        len: 0,
    };
    let mut optimize: i32 = -1;
    // SAFETY: 两个出参都是调用方持有、类型与头文件约定一致的可写位置；版本串指向库内静态存储。
    let version = unsafe {
        ffi::ghostty_build_info(ffi::BUILD_INFO_VERSION_STRING, (&raw mut version).cast());
        ffi::ghostty_build_info(ffi::BUILD_INFO_OPTIMIZE, (&raw mut optimize).cast());
        if version.ptr.is_null() {
            String::new()
        } else {
            String::from_utf8_lossy(std::slice::from_raw_parts(version.ptr, version.len))
                .into_owned()
        }
    };
    let optimize = match optimize {
        0 => Optimize::Debug,
        1 => Optimize::ReleaseSafe,
        2 => Optimize::ReleaseSmall,
        3 => Optimize::ReleaseFast,
        other => panic!("libghostty-vt 报告了未知的优化档 {other}"),
    };
    BuildInfo { version, optimize }
}

/// 一个 VT 终端：喂字节，读屏幕。
///
/// 终端对查询序列的应答（`WRITE_PTY`）收集起来由调用方取（[`Terminal::take_replies`]）；Host 只把 core 等着
/// viewer 回答的那部分（kitty 图片应答）写回，其余丢弃（core 自己回，SIGO-193）。
pub struct Terminal {
    raw: ffi::Terminal,
    render: screen::RenderState,
    /// 读历史专用的第二份 render_state（视口滚到历史里读，不动 `render` 的脏行），见 `history.rs`。
    history: screen::RenderState,
    /// 同步输出（DEC 2026）的暂停状态；回调经 userdata 指到这里，所以放在堆上。
    hold: Box<history::Hold>,
    /// 历史计数的锚点：上次标记时活动区第一行（见 [`Terminal::mark_history`]）。
    mark: history::Mark,
    /// 格子的像素尺寸（kitty 图片换算用）。
    cell: (u32, u32),
}

// SAFETY: libghostty-vt 的终端与 render_state 没有线程亲和（不用线程局部状态），只要求同一时刻只有一个线程
// 操作；Terminal 的方法都要 &mut self 或只读，跨线程共享时由调用方加锁（Host 的订阅放在 Mutex 里）。
// 回调只在本线程的 vt_write / resize 期间同步调用。
unsafe impl Send for Terminal {}

/// 镜像需要的 DEC 私有模式（输入层据此编码按键与鼠标，见 terminal-view）。
pub const TRACKED_MODES: [u16; 13] = [
    1, 66, 2004, 9, 1000, 1002, 1003, 1005, 1006, 1015, 1004, 25, 1016,
];

impl Terminal {
    pub fn new(cols: u16, rows: u16) -> Terminal {
        let mut raw = ptr::null_mut();
        // SAFETY: 空分配器表示用库的默认分配器；`raw` 是可写出参。
        let rc =
            unsafe { ffi::ghostty_terminal_new(ptr::null(), &mut raw, cols.max(1), rows.max(1)) };
        assert_eq!(rc, ffi::SUCCESS, "ghostty_terminal_new 失败：{rc}");
        let render = screen::RenderState::new();
        let hold = history::Hold::install(raw, render.handle());
        Terminal {
            raw,
            render,
            history: screen::RenderState::new(),
            hold,
            mark: history::Mark::default(),
            cell: (0, 0),
        }
    }

    /// 改网格尺寸（core 发来 RESIZE 时，先改尺寸再喂之后的重画字节）。格子像素沿用上次给的（见
    /// [`Terminal::resize_with_cell`]），没给过为 0。
    pub fn resize(&mut self, cols: u16, rows: u16) {
        let (width, height) = self.cell;
        self.resize_with_cell(cols, rows, width, height);
    }

    /// 改网格尺寸并告诉终端格子的像素尺寸（kitty 图片按它换算占几格，SIGO-193）。
    pub fn resize_with_cell(&mut self, cols: u16, rows: u16, cell_width: u32, cell_height: u32) {
        self.cell = (cell_width, cell_height);
        // SAFETY: `raw` 有效。
        unsafe {
            ffi::ghostty_terminal_resize(
                self.raw,
                cols.max(1),
                rows.max(1),
                cell_width,
                cell_height,
            )
        };
    }

    /// 读一次屏幕（见 [`Capture`]）：`force_full` 时整屏，否则按脏标记只给变了的行。
    /// 同步输出期间（[`Terminal::held`]）读的是开始前最后完成的那一帧。
    pub fn capture(&mut self, force_full: bool) -> Capture {
        let update = !self.held();
        self.render.capture(self.raw, force_full, update)
    }

    /// 程序用 OSC 0/2 设的标题；没设过时为空串。
    pub fn title(&self) -> String {
        let mut title = ffi::GhosttyString {
            ptr: ptr::null(),
            len: 0,
        };
        // SAFETY: `raw` 有效；借出的字符串在下一次改动终端前有效，这里立刻拷出。
        unsafe {
            if ffi::ghostty_terminal_get(
                self.raw,
                ffi::TERMINAL_DATA_TITLE,
                (&raw mut title).cast(),
            ) != ffi::SUCCESS
                || title.ptr.is_null()
            {
                return String::new();
            }
            String::from_utf8_lossy(std::slice::from_raw_parts(title.ptr, title.len)).into_owned()
        }
    }

    /// DEC 私有模式（`?n`）当前是否打开；不认识的模式为 false。
    pub fn dec_mode(&self, mode: u16) -> bool {
        let mut config = ffi::ModeConfig {
            mode: mode & 0x7fff,
            value: false,
        };
        // SAFETY: `raw` 有效；ModeConfig 按头文件冻结布局，mode 由调用方初始化。
        let rc = unsafe {
            ffi::ghostty_terminal_get(self.raw, ffi::TERMINAL_DATA_MODE, (&raw mut config).cast())
        };
        rc == ffi::SUCCESS && config.value
    }

    /// 当前网格（列，行）。
    pub fn size(&self) -> (u16, u16) {
        let mut cols: u16 = 0;
        let mut rows: u16 = 0;
        // SAFETY: `raw` 有效；COLS / ROWS 的出参是 uint16_t。
        unsafe {
            ffi::ghostty_terminal_get(self.raw, ffi::TERMINAL_DATA_COLS, (&raw mut cols).cast());
            ffi::ghostty_terminal_get(self.raw, ffi::TERMINAL_DATA_ROWS, (&raw mut rows).cast());
        }
        (cols, rows)
    }

    /// 是否在备用屏（全屏程序）。
    pub fn alternate_screen(&self) -> bool {
        let mut screen: i32 = 0;
        // SAFETY: `raw` 有效；出参是 int 枚举。
        unsafe {
            ffi::ghostty_terminal_get(
                self.raw,
                ffi::TERMINAL_DATA_ACTIVE_SCREEN,
                (&raw mut screen).cast(),
            );
        }
        screen == 1
    }

    /// 活动屏的 kitty 键盘标志。读取失败时，调用方不能当成传统模式。
    pub fn kitty_keyboard_flags(&self) -> Option<u8> {
        let mut flags: u8 = 0;
        // SAFETY: `raw` 有效；锁定头文件的 GhosttyKittyKeyFlags 为 uint8_t。
        let rc = unsafe {
            ffi::ghostty_terminal_get(
                self.raw,
                ffi::TERMINAL_DATA_KITTY_KEYBOARD_FLAGS,
                (&raw mut flags).cast(),
            )
        };
        (rc == ffi::SUCCESS).then_some(flags)
    }

    /// 喂一段 VT 字节（可以在任意位置截断，解析状态跨调用保留）。
    pub fn write(&mut self, bytes: &[u8]) {
        // SAFETY: `raw` 在 Drop 之前一直有效；切片指针与长度一致。
        unsafe { ffi::ghostty_terminal_vt_write(self.raw, bytes.as_ptr(), bytes.len()) }
    }

    /// 当前屏幕与历史的纯文本：软换行合并，行尾空白去掉。
    pub fn plain_text(&self) -> String {
        let opts = ffi::FormatterOptions {
            size: size_of::<ffi::FormatterOptions>(),
            emit: ffi::FORMAT_PLAIN,
            unwrap: true,
            trim: true,
            extra: ffi::TerminalExtra {
                size: size_of::<ffi::TerminalExtra>(),
                screen: ffi::ScreenExtra {
                    size: size_of::<ffi::ScreenExtra>(),
                    ..Default::default()
                },
                ..Default::default()
            },
            selection: ptr::null(),
        };
        let mut formatter = ptr::null_mut();
        // SAFETY: `raw` 有效；选项结构体按头文件布局并带正确的 size。
        if unsafe {
            ffi::ghostty_formatter_terminal_new(ptr::null(), &mut formatter, self.raw, opts)
        } != ffi::SUCCESS
        {
            return String::new();
        }
        let mut out = ptr::null_mut();
        let mut len = 0;
        // SAFETY: `formatter` 刚创建成功；输出缓冲由库分配，用同一（默认）分配器释放。
        unsafe {
            let rc =
                ffi::ghostty_formatter_format_alloc(formatter, ptr::null(), &mut out, &mut len);
            ffi::ghostty_formatter_free(formatter);
            if rc != ffi::SUCCESS || out.is_null() {
                return String::new();
            }
            let text = String::from_utf8_lossy(std::slice::from_raw_parts(out, len)).into_owned();
            ffi::ghostty_free(ptr::null(), out, len);
            text
        }
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        self.mark.free();
        // SAFETY: `raw` 由 ghostty_terminal_new 创建，只在这里释放一次。
        unsafe { ffi::ghostty_terminal_free(self.raw) }
    }
}

mod ffi {
    use std::ffi::c_void;

    pub type Terminal = *mut c_void;
    pub type Formatter = *mut c_void;
    pub type RenderState = *mut c_void;
    pub type RowIterator = *mut c_void;
    pub type RowCells = *mut c_void;

    pub const TERMINAL_DATA_COLS: i32 = 1;
    pub const TERMINAL_DATA_ROWS: i32 = 2;
    pub const TERMINAL_DATA_ACTIVE_SCREEN: i32 = 6;
    pub const TERMINAL_DATA_KITTY_KEYBOARD_FLAGS: i32 = 8;
    pub const TERMINAL_DATA_TITLE: i32 = 12;
    pub const TERMINAL_DATA_MODE: i32 = 37;

    pub const DIRTY_FALSE: i32 = 0;
    pub const DIRTY_FULL: i32 = 2;
    pub const RS_COLS: i32 = 1;
    pub const RS_ROWS: i32 = 2;
    pub const RS_DIRTY: i32 = 3;
    pub const RS_ROW_ITERATOR: i32 = 4;
    pub const RS_CURSOR: i32 = 18;
    pub const ROW_DIRTY: i32 = 1;
    pub const ROW_CELLS: i32 = 3;
    pub const ROW_VIEWPORT_Y: i32 = 6;
    pub const RS_OPTION_OVERSCAN: i32 = 1;

    #[repr(C)]
    pub struct Overscan {
        pub above: u16,
        pub below: u16,
    }
    pub const CELL_RAW: i32 = 1;
    pub const CELL_STYLE: i32 = 2;
    pub const CELL_GRAPHEMES_LEN: i32 = 3;
    pub const CELL_GRAPHEMES_BUF: i32 = 4;
    pub const CELL_DATA_CONTENT_TAG: i32 = 2;
    pub const CELL_DATA_WIDE: i32 = 3;
    pub const CELL_DATA_HAS_HYPERLINK: i32 = 7;
    pub const CELL_DATA_COLOR_PALETTE: i32 = 10;
    pub const CELL_DATA_COLOR_RGB: i32 = 11;
    pub const CONTENT_BG_PALETTE: i32 = 2;
    pub const CONTENT_BG_RGB: i32 = 3;
    pub const STYLE_COLOR_PALETTE: i32 = 1;
    pub const STYLE_COLOR_RGB: i32 = 2;

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    pub struct Rgb {
        pub r: u8,
        pub g: u8,
        pub b: u8,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub union StyleColorValue {
        pub palette: u8,
        pub rgb: Rgb,
        pub padding: u64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct StyleColor {
        pub tag: i32,
        pub value: StyleColorValue,
    }

    impl Default for StyleColor {
        fn default() -> StyleColor {
            StyleColor {
                tag: 0,
                value: StyleColorValue { padding: 0 },
            }
        }
    }

    impl StyleColor {
        pub fn color(&self) -> super::Color {
            // SAFETY: 按 tag 读联合体里对应的成员（style.h 约定）。
            unsafe {
                match self.tag {
                    STYLE_COLOR_PALETTE => super::Color::Palette(self.value.palette),
                    STYLE_COLOR_RGB => {
                        let rgb = self.value.rgb;
                        super::Color::Rgb(rgb.r, rgb.g, rgb.b)
                    }
                    _ => super::Color::Default,
                }
            }
        }
    }

    #[repr(C)]
    #[derive(Default)]
    pub struct Style {
        pub size: usize,
        pub fg_color: StyleColor,
        pub bg_color: StyleColor,
        pub underline_color: StyleColor,
        pub bold: bool,
        pub italic: bool,
        pub faint: bool,
        pub blink: bool,
        pub inverse: bool,
        pub invisible: bool,
        pub strikethrough: bool,
        pub overline: bool,
        pub underline: i32,
    }

    #[repr(C)]
    #[derive(Default)]
    pub struct RenderStateCursor {
        pub size: usize,
        pub viewport_has_value: bool,
        pub viewport_x: u16,
        pub viewport_y: u16,
        pub wide_tail: bool,
        pub visible: bool,
        pub blinking: bool,
        pub password_input: bool,
        pub visual_style: i32,
    }

    #[repr(C)]
    pub struct ModeConfig {
        pub mode: u16,
        pub value: bool,
    }

    pub const SUCCESS: i32 = 0;
    pub const BUILD_INFO_OPTIMIZE: i32 = 4;
    pub const BUILD_INFO_VERSION_STRING: i32 = 5;
    pub const FORMAT_PLAIN: i32 = 0;

    #[repr(C)]
    pub struct GhosttyString {
        pub ptr: *const u8,
        pub len: usize,
    }

    #[repr(C)]
    #[derive(Default)]
    pub struct ScreenExtra {
        pub size: usize,
        pub cursor: bool,
        pub style: bool,
        pub hyperlink: bool,
        pub protection: bool,
        pub kitty_keyboard: bool,
        pub charsets: bool,
    }

    #[repr(C)]
    #[derive(Default)]
    pub struct TerminalExtra {
        pub size: usize,
        pub palette: bool,
        pub modes: bool,
        pub scrolling_region: bool,
        pub tabstops: bool,
        pub pwd: bool,
        pub keyboard: bool,
        pub screen: ScreenExtra,
    }

    #[repr(C)]
    pub struct FormatterOptions {
        pub size: usize,
        pub emit: i32,
        pub unwrap: bool,
        pub trim: bool,
        pub extra: TerminalExtra,
        pub selection: *const c_void,
    }

    unsafe extern "C" {
        pub fn ghostty_build_info(data: i32, out: *mut c_void) -> i32;
        pub fn ghostty_terminal_new(
            alloc: *const c_void,
            out: *mut Terminal,
            cols: u16,
            rows: u16,
        ) -> i32;
        pub fn ghostty_terminal_free(t: Terminal);
        pub fn ghostty_terminal_vt_write(t: Terminal, data: *const u8, len: usize);
        pub fn ghostty_terminal_resize(
            t: Terminal,
            cols: u16,
            rows: u16,
            cell_width_px: u32,
            cell_height_px: u32,
        ) -> i32;
        pub fn ghostty_terminal_get(t: Terminal, data: i32, out: *mut c_void) -> i32;
        pub fn ghostty_render_state_new(alloc: *const c_void, out: *mut RenderState) -> i32;
        pub fn ghostty_render_state_free(state: RenderState);
        pub fn ghostty_render_state_update(state: RenderState, t: Terminal) -> i32;
        pub fn ghostty_render_state_clean(state: RenderState) -> i32;
        pub fn ghostty_render_state_get(state: RenderState, data: i32, out: *mut c_void) -> i32;
        pub fn ghostty_render_state_set(
            state: RenderState,
            option: i32,
            value: *const c_void,
        ) -> i32;
        pub fn ghostty_render_state_row_iterator_new(
            alloc: *const c_void,
            out: *mut RowIterator,
        ) -> i32;
        pub fn ghostty_render_state_row_iterator_free(iterator: RowIterator);
        pub fn ghostty_render_state_row_iterator_next(iterator: RowIterator) -> bool;
        pub fn ghostty_render_state_row_get(
            iterator: RowIterator,
            data: i32,
            out: *mut c_void,
        ) -> i32;
        pub fn ghostty_render_state_row_cells_new(alloc: *const c_void, out: *mut RowCells) -> i32;
        pub fn ghostty_render_state_row_cells_free(cells: RowCells);
        pub fn ghostty_render_state_row_cells_next(cells: RowCells) -> bool;
        pub fn ghostty_render_state_row_cells_get(
            cells: RowCells,
            data: i32,
            out: *mut c_void,
        ) -> i32;
        pub fn ghostty_cell_get(cell: u64, data: i32, out: *mut c_void) -> i32;
        pub fn ghostty_formatter_terminal_new(
            alloc: *const c_void,
            out: *mut Formatter,
            t: Terminal,
            opts: FormatterOptions,
        ) -> i32;
        pub fn ghostty_formatter_format_alloc(
            f: Formatter,
            alloc: *const c_void,
            out: *mut *mut u8,
            len: *mut usize,
        ) -> i32;
        pub fn ghostty_formatter_free(f: Formatter);
        pub fn ghostty_free(alloc: *const c_void, ptr: *mut u8, len: usize);
        pub fn ghostty_alloc(alloc: *const c_void, len: usize) -> *mut u8;
    }
}

#[cfg(test)]
mod tests;
