use super::*;

// 选区与搜索的坐标是历史序号（与历史帧同一套）。期望值按写进去的行手算：20 行输出在 3 行的屏幕上，
// 最后一行是空的光标行，所以 line 0..17 进了历史（序号 0..17），屏幕是 line 18、line 19 与空行（序号 18..20）。

fn filled() -> Differ {
    let mut differ = Differ::new(20, 3);
    for line in 0..20 {
        differ.write(format!("line {line:02}\r\n").as_bytes());
    }
    differ.frames(false);
    differ
}

fn press(row: u64, col: u16, time_ms: f64) -> SelectInput {
    SelectInput {
        action: GestureAction::Press,
        at: SeqPoint { row, col },
        x: f64::from(col) + 0.1,
        y: 0.1,
        rows: 3,
        time_ms: Some(time_ms),
        rectangle: false,
        output: false,
    }
}

fn release(input: SelectInput) -> SelectInput {
    SelectInput {
        action: GestureAction::Release,
        ..input
    }
}

/// 双击历史里的一个词：选区与复制文字都按序号回来。
#[test]
fn double_click_in_history_reports_sequence_rows_and_text() {
    let mut differ = filled();
    differ.select(&press(3, 6, 1000.0));
    differ.select(&release(press(3, 6, 1000.0)));
    let word = differ.select(&press(3, 6, 1100.0));
    assert_eq!(word.clicks, 2);
    assert_eq!(
        word.selection,
        Some(SeqSelection {
            start: SeqPoint { row: 3, col: 5 },
            end: SeqPoint { row: 3, col: 6 },
            rectangle: false,
        })
    );
    let done = differ.select(&release(press(3, 6, 1100.0)));
    assert_eq!(done.text.as_deref(), Some("03"));
}

/// 屏幕上的行按「历史末尾 + 行号」编号。
#[test]
fn screen_rows_continue_after_the_history() {
    let mut differ = filled();
    let mut last = None;
    for time in [1000.0, 1100.0, 1200.0] {
        last = differ.select(&press(19, 0, time)).selection;
        differ.select(&release(press(19, 0, time)));
    }
    let line = last.expect("三击应选中整行");
    assert_eq!((line.start.row, line.end.row), (19, 19));
    assert_eq!(differ.selection_text(&line).as_deref(), Some("line 19"));
}

/// 还没出帧的新历史也算进编号：先写后选，序号与之后历史帧的编号一致。
#[test]
fn numbering_includes_history_not_yet_framed() {
    let mut differ = filled();
    differ.write(b"line 20\r\nline 21\r\n");
    let mut last = None;
    for time in [1000.0, 1100.0, 1200.0] {
        last = differ.select(&press(21, 0, time)).selection;
        differ.select(&release(press(21, 0, time)));
    }
    assert_eq!(
        differ.selection_text(&last.expect("应有选区")).as_deref(),
        Some("line 21")
    );
}

/// 搜索覆盖历史，结果按序号、最新在前。
#[test]
fn search_reports_sequence_rows_newest_first() {
    let mut differ = filled();
    let result = differ.search("line 1", false, 3).unwrap();
    assert_eq!(result.total, 10);
    let rows: Vec<u64> = result.matches.iter().map(|m| m.start.row).collect();
    assert_eq!(rows, vec![19, 18, 17]);
    assert_eq!(result.matches[0].end, SeqPoint { row: 19, col: 5 });
    assert_eq!(differ.search("", false, 3), Some(SeqSearch::default()));
}
