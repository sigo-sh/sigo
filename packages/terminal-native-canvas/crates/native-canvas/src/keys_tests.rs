use super::*;

fn plain() -> Mods {
    Mods::default()
}

#[test]
fn text_is_sent_as_utf8() {
    assert_eq!(encode(&Key::Text("x".into()), plain(), false), b"x");
    assert_eq!(
        encode(&Key::Text("你好".into()), plain(), false),
        [0xe4, 0xbd, 0xa0, 0xe5, 0xa5, 0xbd]
    );
}

#[test]
fn editing_keys_match_xterm() {
    assert_eq!(encode(&Key::Enter, plain(), false), b"\r");
    assert_eq!(encode(&Key::Backspace, plain(), false), [0x7f]);
    assert_eq!(encode(&Key::Tab, plain(), false), b"\t");
    assert_eq!(encode(&Key::Escape, plain(), false), [0x1b]);
    assert_eq!(encode(&Key::Delete, plain(), false), b"\x1b[3~");
    let shift = Mods {
        shift: true,
        ..plain()
    };
    assert_eq!(encode(&Key::Tab, shift, false), b"\x1b[Z");
}

#[test]
fn arrows_follow_application_cursor_mode() {
    assert_eq!(encode(&Key::Up, plain(), false), b"\x1b[A");
    assert_eq!(encode(&Key::Left, plain(), false), b"\x1b[D");
    assert_eq!(encode(&Key::Up, plain(), true), b"\x1bOA");
    assert_eq!(encode(&Key::Home, plain(), true), b"\x1bOH");
    assert_eq!(encode(&Key::End, plain(), false), b"\x1b[F");
}

#[test]
fn control_letters_become_c0_bytes() {
    let ctrl = Mods {
        ctrl: true,
        ..plain()
    };
    assert_eq!(encode(&Key::Text("c".into()), ctrl, false), [0x03]);
    assert_eq!(encode(&Key::Text("A".into()), ctrl, false), [0x01]);
    assert_eq!(encode(&Key::Text("[".into()), ctrl, false), [0x1b]);
    assert_eq!(encode(&Key::Text(" ".into()), ctrl, false), [0x00]);
}

#[test]
fn option_prefixes_escape() {
    let alt = Mods {
        alt: true,
        ..plain()
    };
    assert_eq!(encode(&Key::Text("x".into()), alt, false), b"\x1bx");
    assert_eq!(encode(&Key::Backspace, alt, false), [0x1b, 0x7f]);
}

#[test]
fn modified_arrows_use_csi_parameters() {
    let ctrl = Mods {
        ctrl: true,
        ..plain()
    };
    assert_eq!(encode(&Key::Right, ctrl, true), b"\x1b[1;5C");
}
