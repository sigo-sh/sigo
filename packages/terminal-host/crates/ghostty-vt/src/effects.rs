//! 程序经 VT 要终端做的事（SIGO-193）：OSC 52 写剪贴板、对查询的应答（含 kitty 图片应答），以及 kitty 图片的
//! PNG 解码。回调在 vt_write 期间同步调用，内容先收集在 [`Effects`] 里，由调用方在写完后取走。
//!
//! 剪贴板读取（OSC 52 `?`）不装回调：库按「拒绝」处理，Host 也不会把应答写回（见 Host 的应答过滤），
//! 程序读不到用户的剪贴板。

use std::cell::RefCell;
use std::ffi::c_void;
use std::sync::Once;

use crate::ffi as base;
use crate::history::Hold;

/// OSC 52 写入的目标（`c` 系统剪贴板、`s` 选区、`p` 主选区）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClipboardTarget {
    Standard,
    Selection,
    Primary,
}

/// 一次剪贴板写入：解码后的文字（只取文本表示）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClipboardWrite {
    pub target: ClipboardTarget,
    pub text: String,
}

/// 单次写入最多收这么多字节（与渲染端的上限一致）；更长的整个丢掉，不截断（截断会写进半截内容）。
pub const MAX_CLIPBOARD_BYTES: usize = 1 << 20;
/// 没取走的应答最多攒这么多；超过就丢最早的（Host 每批出帧都会取，正常到不了）。
const MAX_REPLIES: usize = 1 << 20;

#[derive(Default)]
pub(crate) struct Effects {
    clipboard: RefCell<Vec<ClipboardWrite>>,
    replies: RefCell<Vec<u8>>,
}

/// 装上回调（userdata 已由 Hold::install 设为 Hold），并在进程里装一次 PNG 解码器。
pub(crate) fn install(terminal: base::Terminal) {
    static PNG: Once = Once::new();
    PNG.call_once(|| {
        let decode: ffi::DecodePngFn = decode_png;
        // SAFETY: 进程级选项，值是函数指针本身；只设一次。
        unsafe { ffi::ghostty_sys_set(ffi::SYS_OPT_DECODE_PNG, decode as *const c_void) };
    });
    let write_pty: ffi::WritePtyFn = on_write_pty;
    let clipboard: ffi::ClipboardWriteFn = on_clipboard_write;
    // SAFETY: `terminal` 有效；回调选项的值就是函数指针本身。
    unsafe {
        ffi::ghostty_terminal_set(terminal, ffi::OPT_WRITE_PTY, write_pty as *const c_void);
        ffi::ghostty_terminal_set(
            terminal,
            ffi::OPT_CLIPBOARD_WRITE,
            clipboard as *const c_void,
        );
    }
}

/// # Safety
/// userdata 必须是 Hold::install 装上的 Hold 地址（终端存活期间有效，回调与 Terminal 的其他方法不并发）。
unsafe fn effects<'a>(userdata: *mut c_void) -> Option<&'a Effects> {
    // SAFETY: 由调用方保证。
    (!userdata.is_null()).then(|| unsafe { &(*userdata.cast::<Hold>()).effects })
}

extern "C" fn on_write_pty(_: base::Terminal, userdata: *mut c_void, data: *const u8, len: usize) {
    // SAFETY: userdata 见 `effects`；data/len 是库借出的切片，只在回调期间读。
    let Some(effects) = (unsafe { effects(userdata) }) else {
        return;
    };
    if data.is_null() || len == 0 {
        return;
    }
    // SAFETY: 同上。
    let bytes = unsafe { std::slice::from_raw_parts(data, len) };
    let mut replies = effects.replies.borrow_mut();
    replies.extend_from_slice(bytes);
    if replies.len() > MAX_REPLIES {
        let excess = replies.len() - MAX_REPLIES;
        replies.drain(..excess);
    }
}

extern "C" fn on_clipboard_write(
    _: base::Terminal,
    userdata: *mut c_void,
    write: *const ffi::ClipboardWrite,
) {
    if write.is_null() {
        return;
    }
    // SAFETY: userdata 见 `effects`；write 是库借出的请求，只在回调期间读，按 size 只读已有字段。
    let (Some(effects), write) = (unsafe { effects(userdata) }, unsafe { &*write }) else {
        return;
    };
    let target = match write.location {
        1 => ClipboardTarget::Selection,
        2 => ClipboardTarget::Primary,
        _ => ClipboardTarget::Standard,
    };
    let contents: &[ffi::ClipboardContent] = if write.contents.is_null() {
        &[]
    } else {
        // SAFETY: contents/contents_len 由库给出，回调期间有效。
        unsafe { std::slice::from_raw_parts(write.contents, write.contents_len) }
    };
    // 只要文本表示（OSC 52 只有 text/plain）。清空请求（没有表示）不执行：浏览器没有「清空剪贴板」。
    let text = contents
        .iter()
        // SAFETY: 字符串由库借出，回调期间有效。
        .map(|content| unsafe { (content.mime.bytes(), content.data.bytes()) })
        .find(|(mime, _)| mime.starts_with(b"text/"))
        .map(|(_, data)| data);
    let accepted = text.is_some_and(|data| data.len() <= MAX_CLIPBOARD_BYTES);
    if let Some(data) = text.filter(|_| accepted) {
        effects.clipboard.borrow_mut().push(ClipboardWrite {
            target,
            text: String::from_utf8_lossy(data).into_owned(),
        });
    }
    let reply = ffi::ClipboardWriteReply {
        size: size_of::<ffi::ClipboardWriteReply>(),
        // 真正写不写由渲染端按焦点决定；这里只说「收下了」，OSC 52 本来就没有回执。
        result: if accepted { 0 } else { 1 },
        remember: false,
    };
    if let Some(answer) = write.reply {
        // SAFETY: 按约定在回调期间用同一个请求回答一次。
        unsafe { answer(write, &reply) };
    }
}

extern "C" fn decode_png(
    _: *mut c_void,
    allocator: *const c_void,
    data: *const u8,
    len: usize,
    out: *mut ffi::SysImage,
) -> bool {
    if data.is_null() || out.is_null() {
        return false;
    }
    // SAFETY: data/len 是库借出的 PNG 字节，回调期间有效。
    let bytes = unsafe { std::slice::from_raw_parts(data, len) };
    let Some((width, height, rgba)) = decode_rgba(bytes) else {
        return false;
    };
    // SAFETY: 像素缓冲必须用库给的分配器分配（库按 data_len 释放）；分配失败返回空指针。
    unsafe {
        let buffer = base::ghostty_alloc(allocator, rgba.len());
        if buffer.is_null() {
            return false;
        }
        std::ptr::copy_nonoverlapping(rgba.as_ptr(), buffer, rgba.len());
        *out = ffi::SysImage {
            width,
            height,
            data: buffer,
            data_len: rgba.len(),
        };
    }
    true
}

/// PNG → 8 位 RGBA。调色板、灰度、16 位都展开；解不了的返回 None（程序收到错误应答）。
fn decode_rgba(bytes: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().ok()?;
    let mut buffer = vec![0; reader.output_buffer_size()];
    let frame = reader.next_frame(&mut buffer).ok()?;
    buffer.truncate(frame.buffer_size());
    let pixels = (frame.width as usize).checked_mul(frame.height as usize)?;
    let rgba = match frame.color_type {
        png::ColorType::Rgba => buffer,
        png::ColorType::Rgb => buffer
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect(),
        png::ColorType::GrayscaleAlpha => buffer
            .as_chunks::<2>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[0], p[0], p[1]])
            .collect(),
        png::ColorType::Grayscale => buffer.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::Indexed => return None,
    };
    (rgba.len() == pixels * 4).then_some((frame.width, frame.height, rgba))
}

impl crate::Terminal {
    /// 取走自上次以来程序写剪贴板的请求（OSC 52）。
    pub fn take_clipboard(&mut self) -> Vec<ClipboardWrite> {
        std::mem::take(&mut *self.hold.effects.clipboard.borrow_mut())
    }

    /// 取走自上次以来终端产生的应答字节（查询应答、kitty 图片应答……）。
    pub fn take_replies(&mut self) -> Vec<u8> {
        std::mem::take(&mut *self.hold.effects.replies.borrow_mut())
    }
}

mod ffi {
    use std::ffi::c_void;

    use crate::ffi::Terminal;

    pub const OPT_WRITE_PTY: i32 = 1;
    pub const OPT_CLIPBOARD_WRITE: i32 = 26;
    pub const SYS_OPT_DECODE_PNG: i32 = 1;

    pub type WritePtyFn = extern "C" fn(Terminal, *mut c_void, *const u8, usize);
    pub type ClipboardWriteFn = extern "C" fn(Terminal, *mut c_void, *const ClipboardWrite);
    pub type DecodePngFn =
        extern "C" fn(*mut c_void, *const c_void, *const u8, usize, *mut SysImage) -> bool;
    pub type ClipboardWriteReplyFn =
        unsafe extern "C" fn(*const ClipboardWrite, *const ClipboardWriteReply);

    #[repr(C)]
    pub struct Str {
        pub ptr: *const u8,
        pub len: usize,
    }

    impl Str {
        /// # Safety
        /// 指针与长度必须是库借出、仍有效的字符串。
        pub unsafe fn bytes(&self) -> &[u8] {
            if self.ptr.is_null() {
                return &[];
            }
            // SAFETY: 由调用方保证。
            unsafe { std::slice::from_raw_parts(self.ptr, self.len) }
        }
    }

    #[repr(C)]
    pub struct ClipboardContent {
        pub mime: Str,
        pub data: Str,
    }

    #[repr(C)]
    pub struct ClipboardWriteReply {
        pub size: usize,
        pub result: i32,
        pub remember: bool,
    }

    #[repr(C)]
    pub struct ClipboardWrite {
        pub size: usize,
        pub location: i32,
        pub contents: *const ClipboardContent,
        pub contents_len: usize,
        pub name: Str,
        pub granted: bool,
        pub can_remember: bool,
        pub ctx: *const c_void,
        pub reply: Option<ClipboardWriteReplyFn>,
    }

    #[repr(C)]
    pub struct SysImage {
        pub width: u32,
        pub height: u32,
        pub data: *mut u8,
        pub data_len: usize,
    }

    unsafe extern "C" {
        pub fn ghostty_terminal_set(t: Terminal, option: i32, value: *const c_void) -> i32;
        pub fn ghostty_sys_set(option: i32, value: *const c_void) -> i32;
    }
}
