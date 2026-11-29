use super::*;

// 期望值取自锁定提交的 build.zig.zon（`.version = "1.3.2-dev"`）、它编出的 libghostty-vt.0.1.0 与 ghostty.json，
// 不由被测代码推导。

/// 报出锁定的 Ghostty 提交。
#[test]
fn reports_the_pinned_ghostty_commit() {
    assert_eq!(COMMIT, "1e5cdb865807abc990181efb8ebfa9122955cce2");
}

/// 报出锁定提交的 Ghostty 版本。
#[test]
fn reports_the_pinned_ghostty_version() {
    assert_eq!(GHOSTTY_VERSION, "1.3.2-dev");
}

/// 链接进来的库在运行时自报 ReleaseFast 与 libghostty-vt 自己的版本。
#[test]
fn linked_library_reports_release_fast_and_its_own_version() {
    let info = build_info();
    assert_eq!(info.optimize, Optimize::ReleaseFast);
    assert!(
        info.version.starts_with("0.1.0"),
        "实际版本 {}",
        info.version
    );
}

/// 终端解析 VT 字节后读出纯文本（样式序列不出现在文本里）。
#[test]
fn terminal_parses_vt_bytes_into_plain_text() {
    let mut terminal = Terminal::new(20, 4);
    terminal.write(b"hello\r\n\x1b[1mworld\x1b[0m");
    assert_eq!(terminal.plain_text(), "hello\nworld");
}
