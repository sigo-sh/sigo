use super::*;

// 期望字节来自 xterm ctlseqs / VT100 规范与 kitty 键盘协议文档（https://sw.kovidgoyal.net/kitty/keyboard-protocol/），
// 与 packages/terminal-view/src/keyboard.test.ts 的期望逐条对应，不由被测代码推导。

fn press(code: &str, mods: u16, text: &str) -> KeyInput {
    KeyInput {
        action: KeyAction::Press,
        code: code.to_owned(),
        mods,
        text: text.to_owned(),
        unshifted: 0,
    }
}

fn encode(terminal: &Terminal, encoder: &mut KeyEncoder, event: &KeyInput) -> String {
    String::from_utf8(encoder.encode(terminal, event)).expect("UTF-8")
}

/// 方向键：普通模式发 CSI，应用光标模式（DECCKM）发 SS3，跟随终端当前模式。
#[test]
fn arrows_follow_the_cursor_key_mode() {
    let mut terminal = Terminal::new(20, 4);
    let mut encoder = KeyEncoder::new();
    assert_eq!(
        encode(&terminal, &mut encoder, &press("ArrowUp", 0, "")),
        "\x1b[A"
    );
    terminal.write(b"\x1b[?1h");
    assert_eq!(
        encode(&terminal, &mut encoder, &press("ArrowUp", 0, "")),
        "\x1bOA"
    );
    assert_eq!(
        encode(&terminal, &mut encoder, &press("ArrowLeft", 0, "")),
        "\x1bOD"
    );
    terminal.write(b"\x1b[?1l");
    assert_eq!(
        encode(&terminal, &mut encoder, &press("ArrowUp", 0, "")),
        "\x1b[A"
    );
}

/// 可打印字符原样送出（Shift 后的大写同样）。
#[test]
fn printable_keys_send_their_text() {
    let terminal = Terminal::new(20, 4);
    let mut encoder = KeyEncoder::new();
    assert_eq!(encode(&terminal, &mut encoder, &press("KeyA", 0, "a")), "a");
    assert_eq!(
        encode(&terminal, &mut encoder, &press("KeyZ", mods::SHIFT, "Z")),
        "Z"
    );
    assert_eq!(
        encode(&terminal, &mut encoder, &press("Digit1", mods::SHIFT, "!")),
        "!"
    );
    assert_eq!(
        encode(&terminal, &mut encoder, &press("KeyX", 0, "中")),
        "中"
    );
}

/// Ctrl+字母 = 字母 & 0x1f。
#[test]
fn ctrl_letters_send_control_characters() {
    let terminal = Terminal::new(20, 4);
    let mut encoder = KeyEncoder::new();
    for (code, text, expected) in [
        ("KeyC", "c", "\x03"),
        ("KeyD", "d", "\x04"),
        ("KeyL", "l", "\x0c"),
    ] {
        assert_eq!(
            encode(&terminal, &mut encoder, &press(code, mods::CTRL, text)),
            expected,
            "{code}"
        );
    }
}

/// Tab、Esc、回车、退格（DEL 0x7f）。
#[test]
fn editing_keys_send_their_control_bytes() {
    let terminal = Terminal::new(20, 4);
    let mut encoder = KeyEncoder::new();
    let sent: Vec<String> = ["Tab", "Escape", "Enter", "Backspace"]
        .iter()
        .map(|code| encode(&terminal, &mut encoder, &press(code, 0, "")))
        .collect();
    assert_eq!(sent, ["\t", "\x1b", "\r", "\x7f"]);
}

/// Alt 组合按 ESC 前缀送出（macOS 上 Option 也当 Alt），Alt+方向键带修饰参数。
#[test]
fn alt_prefixes_escape() {
    let terminal = Terminal::new(20, 4);
    let mut encoder = KeyEncoder::new();
    assert_eq!(
        encode(&terminal, &mut encoder, &press("KeyB", mods::ALT, "b")),
        "\x1bb"
    );
    assert_eq!(
        encode(&terminal, &mut encoder, &press("ArrowLeft", mods::ALT, "")),
        "\x1b[1;3D"
    );
}

/// legacy 模式下松开不产生输出。
#[test]
fn legacy_release_sends_nothing() {
    let terminal = Terminal::new(20, 4);
    let mut encoder = KeyEncoder::new();
    let mut release = press("KeyA", 0, "");
    release.action = KeyAction::Release;
    assert!(encoder.encode(&terminal, &release).is_empty());
}

/// kitty 键盘协议：程序推入 disambiguate（`CSI > 1 u`）后 Esc、Ctrl 组合改发 CSI u，普通字符照旧；
/// 弹出（`CSI < u`）后回到 legacy。
#[test]
fn kitty_disambiguate_follows_the_program() {
    let mut terminal = Terminal::new(20, 4);
    let mut encoder = KeyEncoder::new();
    terminal.write(b"\x1b[>1u");
    assert_eq!(
        encode(&terminal, &mut encoder, &press("Escape", 0, "")),
        "\x1b[27u"
    );
    assert_eq!(
        encode(&terminal, &mut encoder, &press("KeyC", mods::CTRL, "c")),
        "\x1b[99;5u"
    );
    assert_eq!(encode(&terminal, &mut encoder, &press("KeyA", 0, "a")), "a");
    assert_eq!(
        encode(&terminal, &mut encoder, &press("Enter", 0, "")),
        "\r"
    );
    terminal.write(b"\x1b[<u");
    assert_eq!(
        encode(&terminal, &mut encoder, &press("Escape", 0, "")),
        "\x1b"
    );
}

/// kitty 报事件类型（flags 1|2）：松开与连发带事件类型；回车的松开不报。
#[test]
fn kitty_reports_release_and_repeat() {
    let mut terminal = Terminal::new(20, 4);
    let mut encoder = KeyEncoder::new();
    terminal.write(b"\x1b[>3u");
    let mut key = press("KeyA", 0, "");
    key.action = KeyAction::Release;
    assert_eq!(encode(&terminal, &mut encoder, &key), "\x1b[97;1:3u");
    let mut arrow = press("ArrowUp", 0, "");
    arrow.action = KeyAction::Repeat;
    assert_eq!(encode(&terminal, &mut encoder, &arrow), "\x1b[1;1:2A");
    arrow.action = KeyAction::Release;
    assert_eq!(encode(&terminal, &mut encoder, &arrow), "\x1b[1;1:3A");
    let mut enter = press("Enter", 0, "");
    enter.action = KeyAction::Release;
    assert!(encoder.encode(&terminal, &enter).is_empty());
}

/// kitty 全部按转义码（flag 8）：字母也发 CSI u，Shift 记在修饰参数里、码点用不按 Shift 的那个。
#[test]
fn kitty_report_all_encodes_text_keys() {
    let mut terminal = Terminal::new(20, 4);
    let mut encoder = KeyEncoder::new();
    terminal.write(b"\x1b[>9u");
    assert_eq!(
        encode(&terminal, &mut encoder, &press("KeyA", 0, "a")),
        "\x1b[97u"
    );
    assert_eq!(
        encode(&terminal, &mut encoder, &press("KeyA", mods::SHIFT, "A")),
        "\x1b[97;2u"
    );
    assert_eq!(
        encode(&terminal, &mut encoder, &press("Enter", 0, "")),
        "\x1b[13u"
    );
}

fn mouse(action: MouseAction, button: Option<MouseButton>, col: f64, row: f64) -> MouseInput {
    // 格子 8×16 像素，点在格子中间。
    MouseInput {
        action,
        button,
        mods: 0,
        x: col * 8.0 + 4.0,
        y: row * 16.0 + 8.0,
        cell_width: 8.0,
        cell_height: 16.0,
    }
}

fn encode_mouse(terminal: &Terminal, encoder: &mut MouseEncoder, event: &MouseInput) -> String {
    String::from_utf8(encoder.encode(terminal, event)).expect("UTF-8")
}

/// 程序没开鼠标上报时不产生输出。
#[test]
fn mouse_is_silent_without_tracking() {
    let terminal = Terminal::new(20, 4);
    let mut encoder = MouseEncoder::new();
    let click = mouse(MouseAction::Press, Some(MouseButton::Left), 2.0, 1.0);
    assert!(encoder.encode(&terminal, &click).is_empty());
}

/// SGR（1006）：按下与松开，坐标从 1 起；右键 + Ctrl、滚轮上下（与 terminal-view mouse.test.ts 同期望）。
#[test]
fn mouse_sgr_reports_buttons_mods_and_wheel() {
    let mut terminal = Terminal::new(20, 4);
    terminal.write(b"\x1b[?1000h\x1b[?1006h");
    let mut encoder = MouseEncoder::new();
    let left = Some(MouseButton::Left);
    assert_eq!(
        encode_mouse(
            &terminal,
            &mut encoder,
            &mouse(MouseAction::Press, left, 2.0, 1.0)
        ),
        "\x1b[<0;3;2M"
    );
    assert_eq!(
        encode_mouse(
            &terminal,
            &mut encoder,
            &mouse(MouseAction::Release, left, 2.0, 1.0)
        ),
        "\x1b[<0;3;2m"
    );
    let mut right = mouse(MouseAction::Press, Some(MouseButton::Right), 0.0, 0.0);
    right.mods = mods::CTRL;
    assert_eq!(
        encode_mouse(&terminal, &mut encoder, &right),
        "\x1b[<18;1;1M"
    );
    let up = mouse(MouseAction::Press, Some(MouseButton::WheelUp), 4.0, 2.0);
    let down = mouse(MouseAction::Press, Some(MouseButton::WheelDown), 4.0, 2.0);
    assert_eq!(encode_mouse(&terminal, &mut encoder, &up), "\x1b[<64;5;3M");
    assert_eq!(
        encode_mouse(&terminal, &mut encoder, &down),
        "\x1b[<65;5;3M"
    );
}

/// 默认 X10 字节编码：松开不分键（按钮 3）。
#[test]
fn mouse_x10_bytes() {
    let mut terminal = Terminal::new(20, 4);
    terminal.write(b"\x1b[?1000h");
    let mut encoder = MouseEncoder::new();
    let left = Some(MouseButton::Left);
    assert_eq!(
        encode_mouse(
            &terminal,
            &mut encoder,
            &mouse(MouseAction::Press, left, 2.0, 1.0)
        ),
        "\x1b[M #\""
    );
    assert_eq!(
        encode_mouse(
            &terminal,
            &mut encoder,
            &mouse(MouseAction::Release, left, 2.0, 1.0)
        ),
        "\x1b[M##\""
    );
}

/// 移动：1000 不报，1002 报按住时的移动，1003 不按键也报。
#[test]
fn mouse_motion_follows_the_tracking_mode() {
    let mut terminal = Terminal::new(20, 4);
    let mut encoder = MouseEncoder::new();
    terminal.write(b"\x1b[?1000h\x1b[?1006h");
    let held = mouse(MouseAction::Motion, Some(MouseButton::Left), 3.0, 0.0);
    assert!(encoder.encode(&terminal, &held).is_empty());
    terminal.write(b"\x1b[?1002h");
    assert_eq!(
        encode_mouse(&terminal, &mut encoder, &held),
        "\x1b[<32;4;1M"
    );
    let free = mouse(MouseAction::Motion, None, 5.0, 2.0);
    assert!(encoder.encode(&terminal, &free).is_empty());
    terminal.write(b"\x1b[?1003h");
    assert_eq!(
        encode_mouse(&terminal, &mut encoder, &free),
        "\x1b[<35;6;3M"
    );
}

/// 小数格宽：格子坐标按渲染端的格子算（8.4 像素宽时 x=79 在第 10 格，取整到 8 也不会算错）。
#[test]
fn mouse_keeps_cell_coordinates_with_fractional_cells() {
    let mut terminal = Terminal::new(20, 4);
    terminal.write(b"\x1b[?1000h\x1b[?1006h");
    let mut encoder = MouseEncoder::new();
    let click = MouseInput {
        action: MouseAction::Press,
        button: Some(MouseButton::Left),
        mods: 0,
        x: 79.0,
        y: 17.0,
        cell_width: 8.4,
        cell_height: 16.6,
    };
    assert_eq!(
        encode_mouse(&terminal, &mut encoder, &click),
        "\x1b[<0;10;2M"
    );
}
