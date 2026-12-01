use super::*;
use crate::Terminal;

// 期望值按 Ghostty 的选区规则手写（selection_codepoints.zig 的默认分词符不含 `/` 与 `.`；三击选整行），
// 不由被测代码推导。坐标一律是整屏坐标（历史在上）。

/// 一格 100 个单位：位置 = 列 × 100 + 格内偏移。
const CELL: u32 = 100;

fn press(x: u16, y: u32, time_ms: u64) -> GestureInput {
    GestureInput {
        action: GestureAction::Press,
        at: ScreenPoint { x, y },
        position: (f64::from(u32::from(x) * CELL + 10), f64::from(10)),
        time_ns: Some(time_ms * 1_000_000),
        rectangle: false,
        output: false,
        geometry: Geometry {
            columns: 40,
            cell_width: CELL,
            screen_height: 4 * CELL,
        },
    }
}

fn drag(x: u16, y: u32, frac: u32, rectangle: bool) -> GestureInput {
    GestureInput {
        action: GestureAction::Drag,
        at: ScreenPoint { x, y },
        position: (f64::from(u32::from(x) * CELL + frac), f64::from(10)),
        rectangle,
        ..press(x, y, 0)
    }
}

fn text_of(terminal: &Terminal, selection: Option<Selected>) -> String {
    let selection = selection.expect("应有选区");
    terminal.selection_text(&selection).expect("应能取出文字")
}

/// 双击路径：Ghostty 的分词符不含 `/` 与 `.`，整条路径是一个词。
#[test]
fn double_click_selects_a_whole_path() {
    let mut terminal = Terminal::new(40, 4);
    terminal.write(b"ls /usr/local/bin.d now");
    let mut gesture = SelectionGesture::new();
    assert_eq!(terminal.gesture(&mut gesture, &press(8, 0, 1000)), None);
    let up = GestureInput {
        action: GestureAction::Release,
        ..press(8, 0, 1000)
    };
    terminal.gesture(&mut gesture, &up);
    let second = terminal.gesture(&mut gesture, &press(8, 0, 1100));
    assert_eq!(gesture.clicks(&terminal), 2);
    assert_eq!(text_of(&terminal, second), "/usr/local/bin.d");
}

/// 三击选整行（去掉行尾空白）。
#[test]
fn triple_click_selects_the_line() {
    let mut terminal = Terminal::new(40, 4);
    terminal.write(b"first line\r\nsecond: line here");
    let mut gesture = SelectionGesture::new();
    let mut last = None;
    for time in [1000, 1100, 1200] {
        last = terminal.gesture(&mut gesture, &press(3, 1, time));
        let up = GestureInput {
            action: GestureAction::Release,
            ..press(3, 1, time)
        };
        terminal.gesture(&mut gesture, &up);
    }
    assert_eq!(text_of(&terminal, last), "second: line here");
}

/// 单击后拖动按格选；过了格子一半才算选上这一格（Ghostty 的半格规则）。
#[test]
fn drag_selects_cells_with_the_half_cell_rule() {
    let mut terminal = Terminal::new(40, 4);
    terminal.write(b"hello world");
    let mut gesture = SelectionGesture::new();
    terminal.gesture(&mut gesture, &press(0, 0, 1000));
    let short = terminal.gesture(&mut gesture, &drag(4, 0, 20, false));
    assert_eq!(text_of(&terminal, short), "hell");
    let past = terminal.gesture(&mut gesture, &drag(4, 0, 80, false));
    assert_eq!(text_of(&terminal, past), "hello");
}

/// 拖动时要求矩形：两端当对角，逐行取同一段列。
#[test]
fn rectangle_drag_selects_a_block() {
    let mut terminal = Terminal::new(40, 4);
    terminal.write(b"abcdef\r\nghijkl\r\nmnopqr");
    let mut gesture = SelectionGesture::new();
    terminal.gesture(&mut gesture, &press(1, 0, 1000));
    let block = terminal
        .gesture(&mut gesture, &drag(3, 2, 80, true))
        .expect("应有选区");
    assert!(block.rectangle);
    assert_eq!(terminal.selection_text(&block).unwrap(), "bcd\nhij\nnop");
}

/// 选区文字把软换行接回去（Ghostty 复制的写法）。
#[test]
fn selection_text_unwraps_soft_wrapped_lines() {
    let mut terminal = Terminal::new(10, 4);
    terminal.write(b"0123456789abcdef");
    let selection = Selected {
        start: ScreenPoint { x: 0, y: 0 },
        end: ScreenPoint { x: 5, y: 1 },
        rectangle: false,
    };
    assert_eq!(
        terminal.selection_text(&selection).unwrap(),
        "0123456789abcdef"
    );
}

/// 搜索覆盖历史，ASCII 不分大小写；结果是整屏坐标，最新的在前。
#[test]
fn search_finds_matches_in_history_case_insensitively() {
    let mut terminal = Terminal::new(20, 3);
    terminal.set_scrollback_lines(1000);
    for line in 0..10 {
        terminal.write(format!("line {line}\r\n").as_bytes());
    }
    terminal.write(b"ERROR here\r\nerror again");
    let mut search = Search::new(&terminal);
    let result = search.run(&mut terminal, "error", 100);
    assert_eq!(result.total, 2);
    // 第 0..9 行是 line 0..9，第 10 行 ERROR here，第 11 行 error again。
    assert_eq!(
        result.matches,
        vec![
            Selected {
                start: ScreenPoint { x: 0, y: 11 },
                end: ScreenPoint { x: 4, y: 11 },
                rectangle: false,
            },
            Selected {
                start: ScreenPoint { x: 0, y: 10 },
                end: ScreenPoint { x: 4, y: 10 },
                rectangle: false,
            },
        ]
    );
    let history = search.run(&mut terminal, "line 3", 100);
    assert_eq!(history.total, 1);
    assert_eq!(history.matches[0].start.y, 3);
}

/// 结果超过上限时只给最新的那些，总数照实报。
#[test]
fn search_caps_the_returned_matches() {
    let mut terminal = Terminal::new(20, 3);
    terminal.set_scrollback_lines(1000);
    for _ in 0..30 {
        terminal.write(b"hit\r\n");
    }
    let mut search = Search::new(&terminal);
    let result = search.run(&mut terminal, "hit", 5);
    assert_eq!(result.total, 30);
    assert_eq!(result.matches.len(), 5);
}

#[test]
fn search_sort_preserves_input_order_at_equal_starts() {
    let short = Selected {
        start: ScreenPoint { x: 3, y: 2 },
        end: ScreenPoint { x: 3, y: 2 },
        rectangle: false,
    };
    let overlapping = Selected {
        end: ScreenPoint { x: 4, y: 2 },
        ..short
    };
    let newer = Selected {
        start: ScreenPoint { x: 0, y: 3 },
        end: ScreenPoint { x: 0, y: 3 },
        ..short
    };
    let mut matches = [overlapping, short, newer, overlapping];
    sort_search_matches(&mut matches);
    assert_eq!(matches, [newer, overlapping, short, overlapping]);
}

#[test]
fn search_page_coordinates_agree_with_ghostty_after_pruning() {
    let mut terminal = Terminal::new(143, 39);
    terminal.set_scrollback_lines(600);
    let line = format!("{}中Ab-needle\r\n", "x".repeat(141));
    terminal.write(line.repeat(240).as_bytes());
    let mut search = Search::new(&terminal);

    let check = |terminal: &mut Terminal, search: &mut Search| {
        let result = search.run_sorted(terminal, "中Ab-needle", true).unwrap();
        let refs = search.read_matches().unwrap();
        assert!(refs.len() > 100);
        let mut expected: Vec<_> = refs
            .iter()
            .map(|selection| terminal.selected(selection).unwrap())
            .collect();
        sort_search_matches(&mut expected);
        assert_eq!(result.matches, expected);
        assert_eq!(result.total, expected.len());
        assert!(result.matches.iter().all(|item| {
            item.start.x == 141 && item.end.x == 8 && item.end.y == item.start.y + 1
        }));

        let first_node = refs[0].start.node;
        let other_node = refs
            .iter()
            .find(|selection| selection.end.node != first_node)
            .expect("应保留多页历史");
        let cross_page = ffi::Selection {
            start: other_node.end,
            end: refs[0].start,
            ..refs[0]
        };
        let reversed = ffi::Selection {
            start: cross_page.end,
            end: cross_page.start,
            ..cross_page
        };
        let expected = terminal.selected(&cross_page).unwrap();
        assert_eq!(
            search_selections(terminal, &[cross_page, reversed]).unwrap(),
            [expected, expected],
        );
    };
    check(&mut terminal, &mut search);

    terminal.write(line.repeat(1200).as_bytes());
    assert!(terminal.scrollback_rows() + 39 < 2 * (240 + 1200));
    check(&mut terminal, &mut search);
}

/// 空串清掉搜索。
#[test]
fn empty_needle_clears_the_search() {
    let mut terminal = Terminal::new(20, 3);
    terminal.write(b"hit");
    let mut search = Search::new(&terminal);
    assert_eq!(search.run(&mut terminal, "hit", 5).total, 1);
    assert_eq!(search.run(&mut terminal, "", 5).total, 0);
}
