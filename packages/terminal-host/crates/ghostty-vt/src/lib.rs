//! 终端 Host 用到的 libghostty-vt 调用，包在安全接口后面。
//!
//! FFI 声明与 herdr-core `crates/ghostty-vt`（Apache-2.0）同源，只取 Host 当前用到的部分；
//! 屏幕差分（render_state）与键鼠编码由后续票（SIGO-179 起）按需追加。

use std::ptr;

/// 锁定的 Ghostty 提交（`ghostty.json`，与 herdr-core 一致）。
pub const COMMIT: &str = env!("GHOSTTY_COMMIT");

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
pub struct Terminal {
    raw: ffi::Terminal,
}

impl Terminal {
    pub fn new(cols: u16, rows: u16) -> Terminal {
        let mut raw = ptr::null_mut();
        // SAFETY: 空分配器表示用库的默认分配器；`raw` 是可写出参。
        let rc =
            unsafe { ffi::ghostty_terminal_new(ptr::null(), &mut raw, cols.max(1), rows.max(1)) };
        assert_eq!(rc, ffi::SUCCESS, "ghostty_terminal_new 失败：{rc}");
        Terminal { raw }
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
        // SAFETY: `raw` 由 ghostty_terminal_new 创建，只在这里释放一次。
        unsafe { ffi::ghostty_terminal_free(self.raw) }
    }
}

mod ffi {
    use std::ffi::c_void;

    pub type Terminal = *mut c_void;
    pub type Formatter = *mut c_void;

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
    }
}

#[cfg(test)]
mod tests;
