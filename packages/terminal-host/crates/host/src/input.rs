//! 渲染端发来的语义化键鼠事件（SIGO-186）：napi 对象 → ghostty-vt 的编码输入。
//!
//! 端口上已按 `src/contract.ts` 的 schema 校验过；这里仍当外部输入，不认识的动作、键名、鼠标键给 None。

use napi_derive::napi;
use sigo_ghostty_vt::{KeyAction, KeyInput, MouseAction, MouseButton, MouseInput, mods};

/// 一次按键：`action` = press | repeat | release；`code` 是 W3C `KeyboardEvent.code`；
/// `mods` 按位：shift 1、ctrl 2、alt 4、super 8、capsLock 16、numLock 32。
#[napi(object)]
pub struct KeyEvent {
    pub action: String,
    pub code: String,
    pub mods: u32,
    /// 这次按键产生的文字；功能键省略。
    pub text: Option<String>,
    /// 不按 Shift 时这个键的码点；省略时 Host 按美式布局补。
    pub unshifted: Option<u32>,
    pub legacy_edit: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum LegacyEdit {
    WordLeft,
    WordRight,
    DeleteWord,
    LineStart,
    LineEnd,
    DeleteLine,
}

impl LegacyEdit {
    pub fn parse(event: &KeyEvent) -> Option<Self> {
        Some(match event.legacy_edit.as_deref()? {
            "word-left" => Self::WordLeft,
            "word-right" => Self::WordRight,
            "delete-word" => Self::DeleteWord,
            "line-start" => Self::LineStart,
            "line-end" => Self::LineEnd,
            "delete-line" => Self::DeleteLine,
            _ => return None,
        })
    }

    pub fn bytes(self) -> &'static [u8] {
        match self {
            Self::WordLeft => b"\x1bb",
            Self::WordRight => b"\x1bf",
            Self::DeleteWord => b"\x17",
            Self::LineStart => b"\x01",
            Self::LineEnd => b"\x05",
            Self::DeleteLine => b"\x15",
        }
    }
}

/// 一次鼠标事件：`action` = press | release | motion；`button` = left | middle | right | wheelUp | wheelDown，
/// 不按键的移动省略；位置是相对网格左上角的 CSS 像素，连同当时的格子尺寸。
#[napi(object)]
pub struct MouseEvent {
    pub action: String,
    pub button: Option<String>,
    pub mods: u32,
    pub x: f64,
    pub y: f64,
    pub cell_width: f64,
    pub cell_height: f64,
}

/// 单次按键文字的上限（字符）：按键只会产生一两个字素，长文本走 `input`（粘贴、输入法提交）。
const MAX_KEY_TEXT: usize = 64;

pub fn key(event: &KeyEvent) -> Option<KeyInput> {
    let action = match event.action.as_str() {
        "press" => KeyAction::Press,
        "repeat" => KeyAction::Repeat,
        "release" => KeyAction::Release,
        _ => return None,
    };
    let text = event.text.clone().unwrap_or_default();
    if event.code.len() > 64 || text.chars().count() > MAX_KEY_TEXT {
        return None;
    }
    let unshifted = event
        .unshifted
        .filter(|codepoint| char::from_u32(*codepoint).is_some())
        .unwrap_or(0);
    Some(KeyInput {
        action,
        code: event.code.clone(),
        mods: u16::try_from(event.mods).ok()? & mods::ALL,
        text,
        unshifted,
    })
}

pub fn mouse(event: &MouseEvent) -> Option<MouseInput> {
    let action = match event.action.as_str() {
        "press" => MouseAction::Press,
        "release" => MouseAction::Release,
        "motion" => MouseAction::Motion,
        _ => return None,
    };
    let button = match event.button.as_deref() {
        None => None,
        Some("left") => Some(MouseButton::Left),
        Some("middle") => Some(MouseButton::Middle),
        Some("right") => Some(MouseButton::Right),
        Some("wheelUp") => Some(MouseButton::WheelUp),
        Some("wheelDown") => Some(MouseButton::WheelDown),
        Some(_) => return None,
    };
    if action != MouseAction::Motion && button.is_none() {
        return None;
    }
    let finite = [event.x, event.y, event.cell_width, event.cell_height]
        .iter()
        .all(|value| value.is_finite());
    if !finite || event.cell_width <= 0.0 || event.cell_height <= 0.0 {
        return None;
    }
    Some(MouseInput {
        action,
        button,
        mods: u16::try_from(event.mods).ok()? & mods::ALL,
        x: event.x,
        y: event.y,
        cell_width: event.cell_width,
        cell_height: event.cell_height,
    })
}
