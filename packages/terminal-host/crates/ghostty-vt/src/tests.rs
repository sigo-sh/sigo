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

fn numbered(from: usize, to: usize) -> Vec<u8> {
    (from..to)
        .map(|n| format!("line-{n}\r\n"))
        .collect::<String>()
        .into_bytes()
}

/// 滚出屏幕的行进历史：标记之后新进历史的行数可数，最新的几行按旧到新读得出。
#[test]
fn counts_and_reads_lines_scrolled_into_history() {
    let mut terminal = Terminal::new(10, 3);
    assert_eq!(terminal.scrollback_rows(), 0);
    terminal.write(&numbered(0, 5));
    // 5 行加末尾空行共 6 行，屏幕 3 行：line-0..line-2 进了历史。
    assert_eq!(terminal.scrollback_rows(), 3);
    terminal.capture(false);
    terminal.mark_history();
    assert_eq!(terminal.history_since_mark(), Some(0));
    terminal.write(&numbered(5, 9));
    terminal.capture(false);
    assert_eq!(terminal.history_since_mark(), Some(4));
    let tail: Vec<String> = terminal
        .history_tail(2)
        .iter()
        .map(|cells| line_text(cells))
        .collect();
    assert_eq!(tail, ["line-5", "line-6"]);
}

/// 按历史序号读任意一段旧行；读完不打乱屏幕的脏行（之后只改一格也只报那一行）。
#[test]
fn reads_any_history_rows_without_disturbing_dirty_tracking() {
    let mut terminal = Terminal::new(10, 3);
    terminal.write(&numbered(0, 20));
    terminal.capture(false);
    let rows: Vec<String> = terminal
        .history_rows(4, 3)
        .iter()
        .map(|cells| line_text(cells))
        .collect();
    assert_eq!(rows, ["line-4", "line-5", "line-6"]);
    assert!(terminal.capture(false).lines.is_empty());
    terminal.write(b"x");
    let next = terminal.capture(false);
    assert!(!next.full);
    assert_eq!(next.lines.len(), 1);
}

/// 清掉历史（CSI 3J）后历史行数归零；标记还在屏幕上，所以新进历史的行数仍可数（为 0）。
#[test]
fn erasing_history_drops_the_rows() {
    let mut terminal = Terminal::new(10, 3);
    terminal.write(&numbered(0, 10));
    terminal.capture(false);
    terminal.mark_history();
    terminal.write(b"\x1b[3J");
    assert_eq!(terminal.scrollback_rows(), 0);
    assert_eq!(terminal.history_since_mark(), Some(0));
}

/// 同步输出（DEC 2026）期间屏幕停在开始前那一帧；结束后一次给出全部变化。
#[test]
fn synchronized_output_holds_the_last_finished_frame() {
    let mut terminal = Terminal::new(10, 2);
    terminal.write(b"old");
    terminal.capture(false);
    terminal.write(b"\x1b[?2026h\x1b[2J\x1b[Hhalf");
    assert!(terminal.held());
    let during = terminal.capture(false);
    assert!(
        during.lines.is_empty(),
        "同步期间不该有变化：{:?}",
        during.lines.len()
    );
    terminal.write(b"-done\x1b[?2026l");
    assert!(!terminal.held());
    let after = terminal.capture(false);
    assert_eq!(line_text(&after.lines[0].1), "half-done");
}

/// 一帧结束紧接着下一帧开始（同一段字节里）：读到的是刚结束的那一帧，而不是下一帧的半成品。
#[test]
fn back_to_back_synchronized_frames_show_the_finished_one() {
    let mut terminal = Terminal::new(10, 2);
    terminal.capture(false);
    terminal.write(b"\x1b[?2026hframe-1\x1b[?2026l\x1b[?2026h\x1b[2J\x1b[Hpar");
    assert!(terminal.held());
    let capture = terminal.capture(false);
    assert_eq!(line_text(&capture.lines[0].1), "frame-1");
}

/// 程序一直不结束同步输出时可以强制放开，之后照常读到最新屏幕。
#[test]
fn a_hold_can_be_released_by_force() {
    let mut terminal = Terminal::new(10, 2);
    terminal.capture(false);
    terminal.write(b"\x1b[?2026hstuck");
    assert!(terminal.hold_started().is_some());
    terminal.release_hold();
    assert!(!terminal.held());
    assert!(!terminal.dec_mode(2026));
    let capture = terminal.capture(false);
    assert_eq!(line_text(&capture.lines[0].1), "stuck");
}

/// 历史按行数上限保留（不受默认字节上限限制）：宽屏上印 1500 行，滚出去的 1380 行都在。
#[test]
fn keeps_history_up_to_the_line_limit() {
    let mut terminal = Terminal::new(200, 120);
    terminal.set_scrollback_lines(10_000);
    terminal.write(&numbered(0, 1500));
    assert_eq!(terminal.scrollback_rows(), 1381);
}

/// 链接所在的格子与它的目标，按列给出 `(起列, 终列不含, 目标)`。
fn link_spans(cells: &[Cell]) -> Vec<(usize, usize, String)> {
    let mut spans: Vec<(usize, usize, String)> = Vec::new();
    for (x, cell) in cells.iter().enumerate() {
        let Some(uri) = &cell.link else { continue };
        match spans.last_mut() {
            Some((_, end, last)) if *end == x && last == uri => *end = x + 1,
            _ => spans.push((x, x + 1, uri.clone())),
        }
    }
    spans
}

/// OSC 8 超链接（SIGO-193）：屏幕行的格子带上链接目标，链接外的格子没有。
#[test]
fn capture_carries_osc8_link_targets() {
    let mut terminal = Terminal::new(20, 3);
    terminal.write(b"go \x1b]8;;https://example.com/a\x1b\\here\x1b]8;;\x1b\\ now");
    let capture = terminal.capture(true);
    let (_, cells) = &capture.lines[0];
    assert_eq!(
        link_spans(cells),
        vec![(3, 7, "https://example.com/a".to_owned())]
    );
}

/// 滚进历史的行也带链接目标（追加读最新几行、拉取读任意一段两条路都要）。
#[test]
fn history_rows_carry_osc8_link_targets() {
    let mut terminal = Terminal::new(20, 2);
    terminal.set_scrollback_lines(100);
    terminal.write(b"\x1b]8;;https://example.com/old\x1b\\old\x1b]8;;\x1b\\\r\nb\r\nc\r\nd");
    terminal.capture(true);
    let tail = terminal.history_tail(2);
    assert_eq!(
        link_spans(&tail[0]),
        vec![(0, 3, "https://example.com/old".to_owned())]
    );
    let rows = terminal.history_rows(0, 1);
    assert_eq!(
        link_spans(&rows[0]),
        vec![(0, 3, "https://example.com/old".to_owned())]
    );
}

/// OSC 52 写剪贴板（SIGO-193）：解码后的文字按目标交出来，取一次就清空。
#[test]
fn osc52_writes_are_collected_once() {
    let mut terminal = Terminal::new(20, 3);
    terminal.write(b"\x1b]52;c;aGVsbG8gd29ybGQ=\x07");
    assert_eq!(
        terminal.take_clipboard(),
        vec![ClipboardWrite {
            target: ClipboardTarget::Standard,
            text: "hello world".to_owned()
        }]
    );
    assert!(terminal.take_clipboard().is_empty());
}

/// OSC 52 读剪贴板一律不应答（Host 拿不到用户的剪贴板，也不该替用户交出去）。
#[test]
fn osc52_reads_get_no_answer() {
    let mut terminal = Terminal::new(20, 3);
    terminal.write(b"\x1b]52;c;?\x07");
    assert!(terminal.take_clipboard().is_empty());
    assert_eq!(String::from_utf8_lossy(&terminal.take_replies()), "");
}

/// kitty 图片（SIGO-193）：打开图片存储后，查询得到 OK 应答，放置的图片可以读出位置与像素。
#[test]
fn kitty_images_are_answered_and_readable() {
    let mut terminal = Terminal::new(20, 5);
    terminal.resize_with_cell(20, 5, 10, 20);
    terminal.enable_images(64 << 20);
    terminal.write(b"\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\");
    assert_eq!(
        String::from_utf8_lossy(&terminal.take_replies()),
        "\x1b_Gi=31;OK\x1b\\"
    );
    // 一个 2×1 的 RGBA 图片放在第 1 行第 2 列。
    terminal.write(b"\r\n  \x1b_Gi=7,a=T,f=32,s=2,v=1,q=2;/wAA/wD/AP8=\x1b\\");
    let images = terminal.images();
    assert_eq!(images.placements.len(), 1);
    let placement = &images.placements[0];
    assert_eq!((placement.image, placement.col, placement.row), (7, 2, 1));
    assert_eq!((placement.width, placement.height), (2, 1));
    let image = terminal.image(7).expect("图片还在");
    assert_eq!((image.width, image.height), (2, 1));
    assert_eq!(image.rgba, vec![255, 0, 0, 255, 0, 255, 0, 255]);
    assert!(image.generation > 0);
}

/// PNG 载荷由 Host 解码成 RGBA。
#[test]
fn kitty_png_images_are_decoded() {
    let mut terminal = Terminal::new(20, 5);
    terminal.resize_with_cell(20, 5, 10, 20);
    terminal.enable_images(64 << 20);
    terminal.write(b"\x1b_Gi=9,a=T,f=100,q=2;iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAE0lEQVR4nGP4z8DwHwyBNAg0AABJSQl4KKDbdwAAAABJRU5ErkJggg==\x1b\\");
    let image = terminal.image(9).expect("PNG 解码成功");
    assert_eq!((image.width, image.height), (2, 2));
    assert_eq!(
        image.rgba,
        vec![
            255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 128
        ]
    );
}
