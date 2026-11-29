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

fn line_text(cells: &[Cell]) -> String {
    cells
        .iter()
        .filter(|cell| cell.width != Width::Spacer)
        .map(|cell| {
            if cell.text.is_empty() {
                " "
            } else {
                cell.text.as_str()
            }
        })
        .collect::<String>()
        .trim_end()
        .to_owned()
}

/// 首次读取给整屏；之后只给变了的行，读完不再脏。
#[test]
fn capture_reports_all_rows_first_then_only_dirty_rows() {
    let mut terminal = Terminal::new(10, 3);
    terminal.write(b"one\r\ntwo");
    let first = terminal.capture(false);
    assert!(first.full);
    assert_eq!(first.lines.len(), 3);
    assert_eq!(line_text(&first.lines[1].1), "two");

    assert!(terminal.capture(false).lines.is_empty());
    terminal.write(b"\r\nthree");
    let next = terminal.capture(false);
    assert!(!next.full);
    let ys: Vec<u16> = next.lines.iter().map(|(y, _)| *y).collect();
    assert!(ys.contains(&2), "脏行 {ys:?}");
    assert!(!ys.contains(&0), "脏行 {ys:?}");
    assert_eq!(next.cursor.x, 5);
    assert_eq!(next.cursor.y, 2);
}

/// 颜色保留来源：SGR 31 是调色板 1，真彩色是 RGB，没设是默认；宽字符第二格是尾格。
#[test]
fn capture_keeps_color_sources_styles_and_wide_cells() {
    let mut terminal = Terminal::new(10, 2);
    terminal.write("\x1b[1;31mA\x1b[0;38;2;1;2;3;44mB\x1b[0m中C".as_bytes());
    let cells = &terminal.capture(true).lines[0].1;
    assert_eq!(cells[0].fg, Color::Palette(1));
    assert_eq!(cells[0].attrs & attr::BOLD, attr::BOLD);
    assert_eq!(cells[1].fg, Color::Rgb(1, 2, 3));
    assert_eq!(cells[1].bg, Color::Palette(4));
    assert_eq!(cells[2].text, "中");
    assert_eq!(cells[2].width, Width::Wide);
    assert_eq!(cells[3].width, Width::Spacer);
    assert_eq!(cells[4].text, "C");
    assert_eq!(cells[4].fg, Color::Default);
}

/// 擦除时带的底色（只有底色、没有文字的格子）也读得出来。
#[test]
fn capture_reads_background_only_cells() {
    let mut terminal = Terminal::new(4, 1);
    terminal.write(b"\x1b[42m\x1b[K");
    let cells = &terminal.capture(true).lines[0].1;
    assert_eq!(cells[3].bg, Color::Palette(2));
}

/// 标题、DEC 模式与备用屏随程序设置变化；改尺寸后整屏按新尺寸读。
#[test]
fn reports_title_modes_alternate_screen_and_resize() {
    let mut terminal = Terminal::new(10, 2);
    assert_eq!(terminal.title(), "");
    assert!(!terminal.dec_mode(1));
    terminal.write(b"\x1b]2;hello\x07\x1b[?1h\x1b[?2004h\x1b[?1049h");
    assert_eq!(terminal.title(), "hello");
    assert!(terminal.dec_mode(1));
    assert!(terminal.dec_mode(2004));
    assert!(terminal.alternate_screen());
    terminal.resize(20, 5);
    let capture = terminal.capture(true);
    assert_eq!((capture.cols, capture.rows), (20, 5));
    assert_eq!(capture.lines.len(), 5);
    assert_eq!(capture.lines[0].1.len(), 20);
}
