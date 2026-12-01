// 字节按 ADR-0017「差分帧 v1」手写（独立于 Host 编码器），覆盖快照、增量、尺寸帧与坏帧。
use super::*;
use crate::test_frames::{Bytes, DEFAULT};

#[test]
fn snapshot_fills_every_row_with_text_colors_and_cursor() {
    let mut grid = Grid::new(1, 1);
    let mut bytes = Bytes::header(1, 3, 2)
        .screen((1, 1, 0b011), 1 << 11, Some("标题"), 2)
        .line(
            0,
            &[(1, &[1, 9], &[2, 1, 2, 3], &[(1, "a"), (1, "b"), (1, "")])],
        )
        .line(1, &[(0, DEFAULT, DEFAULT, &[(2, "中"), (0, ""), (1, "é")])])
        .0;
    // Host v2 的恢复世代填在旧渲染器已跳过的帧头保留位。
    bytes[6..8].copy_from_slice(&65535u16.to_le_bytes());
    assert_eq!(grid.apply(&bytes), Ok(Applied::Snapshot));
    assert_eq!((grid.cols(), grid.rows()), (3, 2));
    assert_eq!(grid.title(), "标题");
    assert_eq!(grid.modes(), 1 << 11);
    assert_eq!(
        grid.cursor(),
        Cursor {
            x: 1,
            y: 1,
            visible: true,
            shape: CursorShape::Block
        }
    );
    let first = grid.row(0);
    assert_eq!(grid.text(first[0].text), TextRef::Char('a'));
    assert_eq!(first[0].attrs, attrs::BOLD);
    assert_eq!(first[0].fg, Color::Palette(9));
    assert_eq!(first[0].bg, Color::Rgb(1, 2, 3));
    assert_eq!(grid.text(first[2].text), TextRef::Blank);
    let second = grid.row(1);
    assert_eq!((second[0].width, second[1].width), (2, 0));
    assert_eq!(grid.text(second[0].text), TextRef::Char('中'));
    assert!(grid.needs_full());
}

#[test]
fn delta_marks_only_changed_rows_and_cursor_rows_dirty() {
    let mut grid = Grid::new(1, 1);
    let snapshot = Bytes::header(1, 2, 4)
        .screen((0, 0, 0b011), 0, None, 4)
        .line(0, &[(0, DEFAULT, DEFAULT, &[(1, "a"), (1, "b")])])
        .line(1, &[(0, DEFAULT, DEFAULT, &[(1, "c"), (1, "d")])])
        .line(2, &[(0, DEFAULT, DEFAULT, &[(1, ""), (1, "")])])
        .line(3, &[(0, DEFAULT, DEFAULT, &[(1, ""), (1, "")])])
        .0;
    grid.apply(&snapshot).unwrap();
    grid.clear_dirty();

    let delta = Bytes::header(2, 2, 4)
        .screen((1, 3, 0b001), 0, None, 1)
        .line(2, &[(0, DEFAULT, DEFAULT, &[(1, "x"), (1, "👍🏽")])])
        .0;
    assert_eq!(grid.apply(&delta), Ok(Applied::Delta));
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
fn size_frame_clears_the_grid_until_the_next_snapshot() {
    let mut grid = Grid::new(2, 1);
    let snapshot = Bytes::header(1, 2, 1)
        .screen((0, 0, 1), 0, None, 1)
        .line(0, &[(0, DEFAULT, DEFAULT, &[(1, "a"), (1, "b")])])
        .0;
    grid.apply(&snapshot).unwrap();
    assert_eq!(grid.apply(&Bytes::header(3, 4, 3).0), Ok(Applied::Size));
    assert_eq!((grid.cols(), grid.rows()), (4, 3));
    assert!(grid.row(0).iter().all(|cell| *cell == Cell::BLANK));
    assert!(grid.needs_full());
}

#[test]
fn rejects_frames_that_break_the_format() {
    let mut grid = Grid::new(1, 1);
    let wrong_version = {
        let mut bytes = Bytes::header(3, 2, 2).0;
        bytes[0] = 2;
        bytes
    };
    let unknown_kind = Bytes::header(9, 2, 2).0;
    let empty_grid = Bytes::header(3, 0, 2).0;
    let short_row = Bytes::header(1, 2, 1)
        .screen((0, 0, 1), 0, None, 1)
        .line(0, &[(0, DEFAULT, DEFAULT, &[(1, "a")])])
        .0;
    let row_out_of_range = Bytes::header(2, 1, 1)
        .screen((0, 0, 1), 0, None, 1)
        .line(5, &[(0, DEFAULT, DEFAULT, &[(1, "a")])])
        .0;
    let truncated = {
        let mut bytes = Bytes::header(1, 1, 1)
            .screen((0, 0, 1), 0, None, 1)
            .line(0, &[(0, DEFAULT, DEFAULT, &[(1, "a")])])
            .0;
        bytes.pop();
        bytes
    };
    let trailing = {
        let mut bytes = Bytes::header(3, 1, 1).0;
        bytes.push(0);
        bytes
    };
    let bad_utf8 = Bytes::header(1, 1, 1)
        .screen((0, 0, 1), 0, None, 1)
        .line(0, &[(0, DEFAULT, DEFAULT, &[(1, "a")])])
        .0
        .into_iter()
        .enumerate()
        .map(|(index, byte)| {
            if byte == b'a' && index > 20 {
                0xff
            } else {
                byte
            }
        })
        .collect::<Vec<_>>();
    let bad_color = Bytes::header(1, 1, 1)
        .screen((0, 0, 1), 0, None, 1)
        .line(0, &[(0, &[7], DEFAULT, &[(1, "a")])])
        .0;
    for (name, bytes) in [
        ("版本", wrong_version),
        ("类型", unknown_kind),
        ("空网格", empty_grid),
        ("格数不足", short_row),
        ("行号越界", row_out_of_range),
        ("提前结束", truncated),
        ("多余字节", trailing),
        ("UTF-8", bad_utf8),
        ("颜色标记", bad_color),
    ] {
        assert!(grid.apply(&bytes).is_err(), "{name} 应被拒绝");
    }
}

#[test]
fn screen_text_reads_rows_like_terminal_read() {
    // 与 `hc read` / ScreenMirror.text() 同写法：每行去尾空白、宽字符尾格不重复、去掉末尾空行。
    let mut grid = Grid::new(1, 1);
    let bytes = Bytes::header(1, 4, 4)
        .screen((0, 0, 0b011), 0, None, 4)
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
        .line(
            2,
            &[(0, DEFAULT, DEFAULT, &[(1, ""), (1, ""), (1, ""), (1, "")])],
        )
        .line(
            3,
            &[(0, DEFAULT, DEFAULT, &[(1, ""), (1, ""), (1, ""), (1, "")])],
        )
        .0;
    grid.apply(&bytes).unwrap();
    assert_eq!(grid.screen_text(), "a b\n中é");
}

/// 帧尾带 OSC 8 链接区段的快照（SIGO-193，标志 bit1）：渲染器不画链接（悬停下划线走交互图层），
/// 跳过区段照常应用；区段截断时按坏帧报错。
#[test]
fn snapshot_with_link_spans_applies_and_skips_them() {
    let mut grid = Grid::new(1, 1);
    let mut bytes = Bytes::header(1, 2, 1)
        .screen((0, 0, 0b011), 0, None, 1)
        .line(0, &[(0, DEFAULT, DEFAULT, &[(1, "a"), (1, "b")])])
        .0;
    bytes[8] |= 2;
    let uri = b"https://example.com";
    bytes.extend_from_slice(&1u16.to_le_bytes());
    for value in [0u16, 0, 2, uri.len() as u16] {
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    bytes.extend_from_slice(uri);
    assert_eq!(grid.apply(&bytes), Ok(Applied::Snapshot));
    assert_eq!(grid.text(grid.row(0)[1].text), TextRef::Char('b'));
    let mut truncated = Grid::new(1, 1);
    assert!(truncated.apply(&bytes[..bytes.len() - 3]).is_err());
}
