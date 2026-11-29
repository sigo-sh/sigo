//! 原型用的按键编码（xterm 传统编码）：NSTextInputClient 交来的文字与命令键换成写给 PTY 的字节。
//! 不做 kitty 键盘协议——正式路径的按键编码迁到终端 Host（SIGO-186），这里只够测按键到像素与日常敲命令。

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Key {
    Text(String),
    Enter,
    Backspace,
    Tab,
    Escape,
    Delete,
    Up,
    Down,
    Left,
    Right,
    Home,
    End,
    PageUp,
    PageDown,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Mods {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
}

impl Mods {
    /// xterm 修饰参数：1 + shift + 2·alt + 4·ctrl；没有修饰时为 1。
    fn parameter(self) -> u8 {
        1 + u8::from(self.shift) + 2 * u8::from(self.alt) + 4 * u8::from(self.ctrl)
    }
}

/// Ctrl + 字符的 C0 字节（`@`–`_` 与字母、空格）；没有对应 C0 的返回 None。
fn control_byte(text: &str) -> Option<u8> {
    let mut chars = text.chars();
    let c = chars.next()?;
    if chars.next().is_some() {
        return None;
    }
    match c {
        ' ' | '@' | '2' => Some(0),
        'a'..='z' => Some(c as u8 - b'a' + 1),
        '[' | '\\' | ']' | '^' | '_' => Some(c as u8 - b'@'),
        'A'..='Z' => Some(c as u8 - b'A' + 1),
        '/' => Some(0x1f),
        _ => None,
    }
}

/// 光标键与 Home/End 的终结字符。
fn cursor_final(key: &Key) -> Option<u8> {
    Some(match key {
        Key::Up => b'A',
        Key::Down => b'B',
        Key::Right => b'C',
        Key::Left => b'D',
        Key::Home => b'H',
        Key::End => b'F',
        _ => return None,
    })
}

/// 一次按键写给 PTY 的字节。`app_cursor` 是 DECCKM（应用光标模式，DEC 私有模式 1）。
pub fn encode(key: &Key, mods: Mods, app_cursor: bool) -> Vec<u8> {
    if let Some(end) = cursor_final(key) {
        let parameter = mods.parameter();
        return if parameter > 1 {
            format!("\x1b[1;{parameter}{}", end as char).into_bytes()
        } else if app_cursor {
            vec![0x1b, b'O', end]
        } else {
            vec![0x1b, b'[', end]
        };
    }
    let base: Vec<u8> = match key {
        Key::Text(text) => {
            if mods.ctrl
                && let Some(byte) = control_byte(text)
            {
                vec![byte]
            } else {
                text.as_bytes().to_vec()
            }
        }
        Key::Enter => b"\r".to_vec(),
        Key::Backspace => vec![0x7f],
        Key::Tab if mods.shift => return b"\x1b[Z".to_vec(),
        Key::Tab => b"\t".to_vec(),
        Key::Escape => vec![0x1b],
        Key::Delete => b"\x1b[3~".to_vec(),
        Key::PageUp => b"\x1b[5~".to_vec(),
        Key::PageDown => b"\x1b[6~".to_vec(),
        _ => Vec::new(),
    };
    if mods.alt && !base.is_empty() {
        let mut prefixed = vec![0x1b];
        prefixed.extend(base);
        return prefixed;
    }
    base
}

#[cfg(test)]
#[path = "keys_tests.rs"]
mod tests;
