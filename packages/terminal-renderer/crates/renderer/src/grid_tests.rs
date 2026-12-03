// 网格的脏行与读文字：输入按 @sigo/terminal-vt 打包格子的格式手写（test_screen.rs），经 packed.rs 写进网格。
use super::*;
use crate::test_screen::{DEFAULT, Screen};

#[test]
fn later_reads_mark_only_changed_rows_and_cursor_rows_dirty() {
    let mut grid = Grid::new(1, 1);
    Screen::new(2, 4)
        .cursor((0, 0, 0b011), 0)
        .line(0, &[(0, DEFAULT, DEFAULT, &[(1, "a"), (1, "b")])])
        .line(1, &[(0, DEFAULT, DEFAULT, &[(1, "c"), (1, "d")])])
        .line(2, &[(0, DEFAULT, DEFAULT, &[(1, ""), (1, "")])])
        .line(3, &[(0, DEFAULT, DEFAULT, &[(1, ""), (1, "")])])
        .apply(&mut grid);
    assert!(grid.needs_full());
    grid.clear_dirty();

    Screen::new(2, 4)
        .cursor((1, 3, 0b001), 0)
        .line(2, &[(0, DEFAULT, DEFAULT, &[(1, "x"), (1, "👍🏽")])])
        .apply(&mut grid);
    assert!(!grid.needs_full());
    // 第 2 行有内容变化；光标从第 0 行移到第 3 行，两行都要重画；第 1 行不动。
    assert_eq!(
        (0..4).map(|y| grid.is_dirty(y)).collect::<Vec<_>>(),
        [true, false, true, true]
    );
    assert_eq!(grid.text(grid.row(2)[1].text), TextRef::Cluster("👍🏽"));
    assert_eq!(grid.text(grid.row(1)[0].text), TextRef::Char('c'));
    assert_eq!(grid.cursor().shape, CursorShape::Bar);
}

#[test]
fn screen_text_reads_rows_like_terminal_read() {
    // 与 `hc read` 同写法：每行去尾空白、宽字符尾格不重复、去掉末尾空行。
    let mut grid = Grid::new(1, 1);
    Screen::new(4, 4)
        .cursor((0, 0, 0b011), 0)
        .line(
            0,
            &[(0, DEFAULT, DEFAULT, &[(1, "a"), (1, ""), (1, "b"), (1, "")])],
        )
        .line(
            1,
            &[(
                0,
                DEFAULT,
                DEFAULT,
                &[(2, "中"), (0, ""), (1, "é"), (1, "")],
            )],
        )
        .apply(&mut grid);
    assert_eq!(grid.screen_text(), "a b\n中é");
}
