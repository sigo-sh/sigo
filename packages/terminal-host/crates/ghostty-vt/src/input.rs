//! 键鼠编码（SIGO-186）：渲染端发来「按了什么键 / 鼠标做了什么」，按终端当前模式编码成写给程序的字节。
//!
//! 每次编码前从终端读选项（`ghostty_key_encoder_setopt_from_terminal` / `ghostty_mouse_encoder_setopt_from_terminal`），
//! 所以应用光标模式、kitty 键盘协议、modifyOtherKeys、鼠标上报模式与格式都跟随程序此刻的设置。
//! 用法参考 herdr-app `src/vt.rs` 的 `encode_key_with_alt_override` / 鼠标编码（Apache-2.0，见
//! .scratch/sigo-175/notes-core-protocol.md 第 3.3 节）；代码为本仓库自写。

use std::ffi::c_void;
use std::ptr;

use crate::Terminal;

/// 按键动作。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyAction {
    Press,
    Repeat,
    Release,
}

/// 修饰键位（与 libghostty-vt `GhosttyMods` 同值，渲染端按同样的位发来）。
pub mod mods {
    pub const SHIFT: u16 = 1 << 0;
    pub const CTRL: u16 = 1 << 1;
    pub const ALT: u16 = 1 << 2;
    pub const SUPER: u16 = 1 << 3;
    pub const CAPS_LOCK: u16 = 1 << 4;
    pub const NUM_LOCK: u16 = 1 << 5;
    /// 渲染端可用的位；其余（左右侧）不收。
    pub const ALL: u16 = SHIFT | CTRL | ALT | SUPER | CAPS_LOCK | NUM_LOCK;
}

/// 一次按键（语义化）：物理键（W3C `KeyboardEvent.code`）、修饰键、这次按键产生的文字与不按 Shift 时的码点。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyInput {
    pub action: KeyAction,
    /// W3C `KeyboardEvent.code`（如 `KeyA`、`ArrowUp`）；不认识的按 Unidentified。
    pub code: String,
    /// [`mods`] 位。
    pub mods: u16,
    /// 这次按键产生的文字（UTF-8）；功能键为空。
    pub text: String,
    /// 不按 Shift 时这个键的码点（kitty 协议用）；0 = 渲染端不知道，按美式布局补。
    pub unshifted: u32,
}

// W3C `KeyboardEvent.code`，下标 + 1 = `GhosttyKey` 枚举值（顺序与锁定提交的 include/ghostty/vt/key/event.h 一致，
// 0 是 Unidentified）。
const KEY_CODES: [&str; 175] = [
    "Backquote",
    "Backslash",
    "BracketLeft",
    "BracketRight",
    "Comma",
    "Digit0",
    "Digit1",
    "Digit2",
    "Digit3",
    "Digit4",
    "Digit5",
    "Digit6",
    "Digit7",
    "Digit8",
    "Digit9",
    "Equal",
    "IntlBackslash",
    "IntlRo",
    "IntlYen",
    "KeyA",
    "KeyB",
    "KeyC",
    "KeyD",
    "KeyE",
    "KeyF",
    "KeyG",
    "KeyH",
    "KeyI",
    "KeyJ",
    "KeyK",
    "KeyL",
    "KeyM",
    "KeyN",
    "KeyO",
    "KeyP",
    "KeyQ",
    "KeyR",
    "KeyS",
    "KeyT",
    "KeyU",
    "KeyV",
    "KeyW",
    "KeyX",
    "KeyY",
    "KeyZ",
    "Minus",
    "Period",
    "Quote",
    "Semicolon",
    "Slash",
    "AltLeft",
    "AltRight",
    "Backspace",
    "CapsLock",
    "ContextMenu",
    "ControlLeft",
    "ControlRight",
    "Enter",
    "MetaLeft",
    "MetaRight",
    "ShiftLeft",
    "ShiftRight",
    "Space",
    "Tab",
    "Convert",
    "KanaMode",
    "NonConvert",
    "Delete",
    "End",
    "Help",
    "Home",
    "Insert",
    "PageDown",
    "PageUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "ArrowUp",
    "NumLock",
    "Numpad0",
    "Numpad1",
    "Numpad2",
    "Numpad3",
    "Numpad4",
    "Numpad5",
    "Numpad6",
    "Numpad7",
    "Numpad8",
    "Numpad9",
    "NumpadAdd",
    "NumpadBackspace",
    "NumpadClear",
    "NumpadClearEntry",
    "NumpadComma",
    "NumpadDecimal",
    "NumpadDivide",
    "NumpadEnter",
    "NumpadEqual",
    "NumpadMemoryAdd",
    "NumpadMemoryClear",
    "NumpadMemoryRecall",
    "NumpadMemoryStore",
    "NumpadMemorySubtract",
    "NumpadMultiply",
    "NumpadParenLeft",
    "NumpadParenRight",
    "NumpadSubtract",
    "NumpadSeparator",
    "NumpadUp",
    "NumpadDown",
    "NumpadRight",
    "NumpadLeft",
    "NumpadBegin",
    "NumpadHome",
    "NumpadEnd",
    "NumpadInsert",
    "NumpadDelete",
    "NumpadPageUp",
    "NumpadPageDown",
    "Escape",
    "F1",
    "F2",
    "F3",
    "F4",
    "F5",
    "F6",
    "F7",
    "F8",
    "F9",
    "F10",
    "F11",
    "F12",
    "F13",
    "F14",
    "F15",
    "F16",
    "F17",
    "F18",
    "F19",
    "F20",
    "F21",
    "F22",
    "F23",
    "F24",
    "F25",
    "Fn",
    "FnLock",
    "PrintScreen",
    "ScrollLock",
    "Pause",
    "BrowserBack",
    "BrowserFavorites",
    "BrowserForward",
    "BrowserHome",
    "BrowserRefresh",
    "BrowserSearch",
    "BrowserStop",
    "Eject",
    "LaunchApp1",
    "LaunchApp2",
    "LaunchMail",
    "MediaPlayPause",
    "MediaSelect",
    "MediaStop",
    "MediaTrackNext",
    "MediaTrackPrevious",
    "Power",
    "Sleep",
    "AudioVolumeDown",
    "AudioVolumeMute",
    "AudioVolumeUp",
    "WakeUp",
    "Copy",
    "Cut",
    "Paste",
];

/// W3C code → `GhosttyKey`；不认识的给 0（Unidentified）。
fn key_of(code: &str) -> u32 {
    KEY_CODES
        .iter()
        .position(|known| *known == code)
        .map_or(0, |index| index as u32 + 1)
}

/// 美式布局下不按 Shift 的码点（与 Ghostty `Key.codepoint()` 同表）：渲染端没给 `unshifted` 时补上，
/// kitty 协议与 Ctrl 组合靠它认出字母键。
fn us_codepoint(code: &str) -> u32 {
    let ascii = match code {
        "Semicolon" => ';',
        "Space" => ' ',
        "Quote" => '\'',
        "Comma" => ',',
        "Backquote" => '`',
        "Period" => '.',
        "Slash" => '/',
        "Minus" => '-',
        "Equal" => '=',
        "BracketLeft" => '[',
        "BracketRight" => ']',
        "Backslash" => '\\',
        "Tab" => '\t',
        _ => {
            let tail = code
                .strip_prefix("Key")
                .or_else(|| code.strip_prefix("Digit"))
                .or_else(|| code.strip_prefix("Numpad"))
                .filter(|tail| tail.len() == 1);
            match tail.and_then(|tail| tail.chars().next()) {
                Some(letter) if letter.is_ascii_uppercase() && code.starts_with("Key") => {
                    letter.to_ascii_lowercase()
                }
                Some(digit) if digit.is_ascii_digit() && !code.starts_with("Key") => digit,
                _ => return 0,
            }
        }
    };
    ascii as u32
}

/// 按键编码器：一份订阅一个，编码时读终端当前模式。
pub struct KeyEncoder {
    encoder: *mut c_void,
    event: *mut c_void,
}

// SAFETY: 编码器与事件对象只是库分配的普通数据，没有线程亲和；方法都要 &mut self，跨线程时由调用方加锁。
unsafe impl Send for KeyEncoder {}

impl Default for KeyEncoder {
    fn default() -> KeyEncoder {
        KeyEncoder::new()
    }
}

impl KeyEncoder {
    pub fn new() -> KeyEncoder {
        let mut encoder = ptr::null_mut();
        let mut event = ptr::null_mut();
        // SAFETY: 空分配器表示默认分配器；两个出参都是可写位置。
        unsafe {
            assert_eq!(
                ffi::ghostty_key_encoder_new(ptr::null(), &mut encoder),
                crate::ffi::SUCCESS
            );
            assert_eq!(
                ffi::ghostty_key_event_new(ptr::null(), &mut event),
                crate::ffi::SUCCESS
            );
        }
        KeyEncoder { encoder, event }
    }

    /// 按 `terminal` 此刻的模式编码一次按键；不产生输出（如 legacy 模式下的松开）时返回空。
    pub fn encode(&mut self, terminal: &Terminal, input: &KeyInput) -> Vec<u8> {
        let action = match input.action {
            KeyAction::Release => 0,
            KeyAction::Press => 1,
            KeyAction::Repeat => 2,
        };
        let unshifted = if input.unshifted != 0 {
            input.unshifted
        } else {
            us_codepoint(&input.code)
        };
        // Option 当 Alt：浏览器给的 Option 组合文字（如 ≈）不传进来，Alt 一律按 ESC 前缀
        // （与改造前 ghostty-web 编码器、xterm 的 metaSendsEscape 一致）。
        let option_as_alt: i32 = 1;
        // SAFETY: 编码器、事件与终端句柄都有效；utf8 指针与长度来自同一个 String，库在 encode 期间只读借用；
        // 选项值类型按头文件（GhosttyOptionAsAlt 是 int 枚举）。
        unsafe {
            ffi::ghostty_key_encoder_setopt_from_terminal(self.encoder, terminal.raw);
            ffi::ghostty_key_encoder_setopt(
                self.encoder,
                ffi::KEY_ENCODER_OPT_MACOS_OPTION_AS_ALT,
                (&raw const option_as_alt).cast(),
            );
            ffi::ghostty_key_event_set_action(self.event, action);
            ffi::ghostty_key_event_set_key(self.event, key_of(&input.code) as i32);
            ffi::ghostty_key_event_set_mods(self.event, input.mods & mods::ALL);
            ffi::ghostty_key_event_set_consumed_mods(self.event, 0);
            ffi::ghostty_key_event_set_composing(self.event, false);
            ffi::ghostty_key_event_set_utf8(self.event, input.text.as_ptr(), input.text.len());
            ffi::ghostty_key_event_set_unshifted_codepoint(self.event, unshifted);
            let bytes = encode_with(|buf, len, written| {
                ffi::ghostty_key_encoder_encode(self.encoder, self.event, buf, len, written)
            });
            // 事件只借用了 utf8，编码完清掉，免得留着悬空指针。
            ffi::ghostty_key_event_set_utf8(self.event, ptr::null(), 0);
            bytes
        }
    }
}

impl Drop for KeyEncoder {
    fn drop(&mut self) {
        // SAFETY: 两个对象由 new 创建，只在这里释放一次。
        unsafe {
            ffi::ghostty_key_event_free(self.event);
            ffi::ghostty_key_encoder_free(self.encoder);
        }
    }
}

/// 鼠标动作。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MouseAction {
    Press,
    Release,
    Motion,
}

/// 鼠标键；滚轮上下是第 4、5 键。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MouseButton {
    Left,
    Middle,
    Right,
    WheelUp,
    WheelDown,
}

/// 一次鼠标事件（语义化）：位置是相对网格左上角的 CSS 像素，连同渲染端当时的格子尺寸。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MouseInput {
    pub action: MouseAction,
    /// 没按任何键的移动为 `None`。
    pub button: Option<MouseButton>,
    pub mods: u16,
    pub x: f64,
    pub y: f64,
    pub cell_width: f64,
    pub cell_height: f64,
}

/// 鼠标编码器：一份订阅一个，编码时读终端当前的上报模式与格式。
pub struct MouseEncoder {
    encoder: *mut c_void,
    event: *mut c_void,
}

// SAFETY: 同 KeyEncoder。
unsafe impl Send for MouseEncoder {}

impl Default for MouseEncoder {
    fn default() -> MouseEncoder {
        MouseEncoder::new()
    }
}

impl MouseEncoder {
    pub fn new() -> MouseEncoder {
        let mut encoder = ptr::null_mut();
        let mut event = ptr::null_mut();
        // SAFETY: 空分配器表示默认分配器；两个出参都是可写位置。
        unsafe {
            assert_eq!(
                ffi::ghostty_mouse_encoder_new(ptr::null(), &mut encoder),
                crate::ffi::SUCCESS
            );
            assert_eq!(
                ffi::ghostty_mouse_event_new(ptr::null(), &mut event),
                crate::ffi::SUCCESS
            );
        }
        MouseEncoder { encoder, event }
    }

    /// 按 `terminal` 此刻的上报模式编码一次鼠标事件；程序没开上报或这类事件不报时返回空。
    ///
    /// 像素换算：libghostty-vt 的格子尺寸是整数像素，渲染端的格子是小数 CSS 像素。格子尺寸取整（至少 1），
    /// 位置按「第几格 + 格内比例」换到取整后的格子上，格子坐标与渲染端完全一致；SGR-Pixels 报的像素是取整后的近似值。
    pub fn encode(&mut self, terminal: &Terminal, input: &MouseInput) -> Vec<u8> {
        let (cols, rows) = terminal.size();
        let cell_width = round_cell(input.cell_width);
        let cell_height = round_cell(input.cell_height);
        let size = ffi::MouseEncoderSize {
            size: size_of::<ffi::MouseEncoderSize>(),
            screen_width: cell_width.saturating_mul(u32::from(cols)),
            screen_height: cell_height.saturating_mul(u32::from(rows)),
            cell_width,
            cell_height,
            padding_top: 0,
            padding_bottom: 0,
            padding_right: 0,
            padding_left: 0,
        };
        let position = ffi::MousePosition {
            x: scale(input.x, input.cell_width, cell_width),
            y: scale(input.y, input.cell_height, cell_height),
        };
        let action = match input.action {
            MouseAction::Press => 0,
            MouseAction::Release => 1,
            MouseAction::Motion => 2,
        };
        let pressed = input.button.is_some() && input.action != MouseAction::Release;
        // SAFETY: 句柄都有效；选项值按头文件类型（size 结构体带 size 字段、bool）传只读指针，库按值拷走。
        unsafe {
            ffi::ghostty_mouse_encoder_setopt_from_terminal(self.encoder, terminal.raw);
            ffi::ghostty_mouse_encoder_setopt(
                self.encoder,
                ffi::MOUSE_ENCODER_OPT_SIZE,
                (&raw const size).cast(),
            );
            ffi::ghostty_mouse_encoder_setopt(
                self.encoder,
                ffi::MOUSE_ENCODER_OPT_ANY_BUTTON_PRESSED,
                (&raw const pressed).cast(),
            );
            ffi::ghostty_mouse_event_set_action(self.event, action);
            match input.button {
                Some(button) => ffi::ghostty_mouse_event_set_button(
                    self.event,
                    match button {
                        MouseButton::Left => 1,
                        MouseButton::Right => 2,
                        MouseButton::Middle => 3,
                        MouseButton::WheelUp => 4,
                        MouseButton::WheelDown => 5,
                    },
                ),
                None => ffi::ghostty_mouse_event_clear_button(self.event),
            }
            ffi::ghostty_mouse_event_set_mods(self.event, input.mods & mods::ALL);
            ffi::ghostty_mouse_event_set_position(self.event, position);
            encode_with(|buf, len, written| {
                ffi::ghostty_mouse_encoder_encode(self.encoder, self.event, buf, len, written)
            })
        }
    }
}

impl Drop for MouseEncoder {
    fn drop(&mut self) {
        // SAFETY: 两个对象由 new 创建，只在这里释放一次。
        unsafe {
            ffi::ghostty_mouse_event_free(self.event);
            ffi::ghostty_mouse_encoder_free(self.encoder);
        }
    }
}

fn round_cell(size: f64) -> u32 {
    if size.is_finite() && size >= 1.0 {
        size.round().min(f64::from(u16::MAX)) as u32
    } else {
        1
    }
}

/// 把渲染端的像素位置换到取整后的格子上：格子号不变，格内比例不变。
fn scale(position: f64, cell: f64, rounded: u32) -> f32 {
    if !position.is_finite() || !cell.is_finite() || cell <= 0.0 {
        return 0.0;
    }
    (position / cell * f64::from(rounded)) as f32
}

/// 先用栈上缓冲编码，放不下再按库报的长度重来一次。
///
/// # Safety
/// `encode` 必须是对应的 `ghostty_*_encoder_encode` 调用，按头文件约定写缓冲与长度。
unsafe fn encode_with(mut encode: impl FnMut(*mut u8, usize, *mut usize) -> i32) -> Vec<u8> {
    let mut buf = [0u8; 128];
    let mut written = 0usize;
    let rc = encode(buf.as_mut_ptr(), buf.len(), &mut written);
    if rc == crate::ffi::SUCCESS {
        return buf[..written.min(buf.len())].to_vec();
    }
    if rc != ffi::OUT_OF_SPACE || written == 0 {
        return Vec::new();
    }
    let mut big = vec![0u8; written];
    let mut again = 0usize;
    if encode(big.as_mut_ptr(), big.len(), &mut again) != crate::ffi::SUCCESS {
        return Vec::new();
    }
    big.truncate(again);
    big
}

mod ffi {
    use std::ffi::c_void;

    pub const OUT_OF_SPACE: i32 = -3;
    pub const KEY_ENCODER_OPT_MACOS_OPTION_AS_ALT: i32 = 6;
    pub const MOUSE_ENCODER_OPT_SIZE: i32 = 2;
    pub const MOUSE_ENCODER_OPT_ANY_BUTTON_PRESSED: i32 = 3;

    #[repr(C)]
    pub struct MouseEncoderSize {
        pub size: usize,
        pub screen_width: u32,
        pub screen_height: u32,
        pub cell_width: u32,
        pub cell_height: u32,
        pub padding_top: u32,
        pub padding_bottom: u32,
        pub padding_right: u32,
        pub padding_left: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct MousePosition {
        pub x: f32,
        pub y: f32,
    }

    unsafe extern "C" {
        pub fn ghostty_key_encoder_new(alloc: *const c_void, out: *mut *mut c_void) -> i32;
        pub fn ghostty_key_encoder_free(encoder: *mut c_void);
        pub fn ghostty_key_encoder_setopt(encoder: *mut c_void, option: i32, value: *const c_void);
        pub fn ghostty_key_encoder_setopt_from_terminal(encoder: *mut c_void, t: *mut c_void);
        pub fn ghostty_key_encoder_encode(
            encoder: *mut c_void,
            event: *mut c_void,
            out: *mut u8,
            len: usize,
            written: *mut usize,
        ) -> i32;
        pub fn ghostty_key_event_new(alloc: *const c_void, out: *mut *mut c_void) -> i32;
        pub fn ghostty_key_event_free(event: *mut c_void);
        pub fn ghostty_key_event_set_action(event: *mut c_void, action: i32);
        pub fn ghostty_key_event_set_key(event: *mut c_void, key: i32);
        pub fn ghostty_key_event_set_mods(event: *mut c_void, mods: u16);
        pub fn ghostty_key_event_set_consumed_mods(event: *mut c_void, mods: u16);
        pub fn ghostty_key_event_set_composing(event: *mut c_void, composing: bool);
        pub fn ghostty_key_event_set_utf8(event: *mut c_void, utf8: *const u8, len: usize);
        pub fn ghostty_key_event_set_unshifted_codepoint(event: *mut c_void, codepoint: u32);

        pub fn ghostty_mouse_encoder_new(alloc: *const c_void, out: *mut *mut c_void) -> i32;
        pub fn ghostty_mouse_encoder_free(encoder: *mut c_void);
        pub fn ghostty_mouse_encoder_setopt(
            encoder: *mut c_void,
            option: i32,
            value: *const c_void,
        );
        pub fn ghostty_mouse_encoder_setopt_from_terminal(encoder: *mut c_void, t: *mut c_void);
        pub fn ghostty_mouse_encoder_encode(
            encoder: *mut c_void,
            event: *mut c_void,
            out: *mut u8,
            len: usize,
            written: *mut usize,
        ) -> i32;
        pub fn ghostty_mouse_event_new(alloc: *const c_void, out: *mut *mut c_void) -> i32;
        pub fn ghostty_mouse_event_free(event: *mut c_void);
        pub fn ghostty_mouse_event_set_action(event: *mut c_void, action: i32);
        pub fn ghostty_mouse_event_set_button(event: *mut c_void, button: i32);
        pub fn ghostty_mouse_event_clear_button(event: *mut c_void);
        pub fn ghostty_mouse_event_set_mods(event: *mut c_void, mods: u16);
        pub fn ghostty_mouse_event_set_position(event: *mut c_void, position: MousePosition);
    }
}

#[cfg(test)]
#[path = "input_tests.rs"]
mod tests;
