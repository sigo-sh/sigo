// 屏幕 SAB 的打包行（SIGO-283 `@sigo/terminal-vt/screen` 的格式）按 layout.ts 的约定手写字面量，独立于解析 worker。
use super::*;
use crate::grid::{
    Cell, Color, Cursor, CursorShape, Grid, TextKey, TextRef, UnderlineStyle, attrs,
};

const PALETTE: u32 = 1 << 24;
const RGB: u32 = 2 << 24;
const WIDE: u32 = 1 << 8;
const SPACER_TAIL: u32 = 2 << 8;
const SPACER_HEAD: u32 = 3 << 8;
const GRAPHEME: u32 = 2048;

fn cell(codepoint: u32, fg: u32, bg: u32, style: u32) -> [u32; 4] {
    [codepoint, fg, bg, style]
}

fn row(cells: &[[u32; 4]]) -> Vec<u32> {
    cells.iter().flatten().copied().collect()
}

fn no_extras() -> Vec<u32> {
    vec![0; 256]
}

#[test]
fn screen_resizes_grid_and_sets_cursor() {
    let mut grid = Grid::new(1, 1);
    grid.clear_dirty();
    set_screen(
        &mut grid,
        &Screen {
            cols: 3,
            rows: 2,
            cursor_x: 1,
            cursor_y: 1,
            cursor_flags: 2,
            cursor_style: 1,
            modes: 7,
        },
    );
    assert_eq!((grid.cols(), grid.rows()), (3, 2));
    assert!(grid.needs_full());
    assert_eq!(grid.modes(), 7);
    assert_eq!(
        grid.cursor(),
        Cursor {
            x: 1,
            y: 1,
            visible: true,
            shape: CursorShape::Block
        }
    );
    // 光标不在视口（flags 没有 visible 位）时不画。
    set_screen(
        &mut grid,
        &Screen {
            cols: 3,
            rows: 2,
            cursor_x: 0,
            cursor_y: 0,
            cursor_flags: 1,
            cursor_style: 0,
            modes: 0,
        },
    );
    assert!(!grid.cursor().visible);
    assert_eq!(grid.cursor().shape, CursorShape::Bar);
}

#[test]
fn packed_row_carries_text_colors_styles_and_widths() {
    let mut grid = Grid::new(1, 1);
    set_screen(
        &mut grid,
        &Screen {
            cols: 5,
            rows: 1,
            cursor_x: 0,
            cursor_y: 0,
            cursor_flags: 2,
            cursor_style: 1,
            modes: 0,
        },
    );
    grid.clear_dirty();
    let cells = row(&[
        cell('a' as u32, PALETTE | 9, RGB | 0x010203, 1 | 16),
        cell('中' as u32, 0, 0, WIDE),
        cell(0, 0, 0, SPACER_TAIL),
        cell(0, 0, 0, 0),
        cell(0, 0, 0, SPACER_HEAD),
    ]);
    apply_packed_row(&mut grid, 0, &cells, &no_extras()).unwrap();
    assert!(grid.is_dirty(0));
    let first = grid.row(0);
    assert_eq!(grid.text(first[0].text), TextRef::Char('a'));
    assert_eq!(first[0].attrs, attrs::BOLD | attrs::INVERSE);
    assert_eq!(first[0].fg, Color::Palette(9));
    assert_eq!(first[0].bg, Color::Rgb(1, 2, 3));
    assert_eq!(
        (first[1].width, grid.text(first[1].text)),
        (2, TextRef::Char('中'))
    );
    assert_eq!(first[2].width, 0);
    assert_eq!(first[3], Cell::BLANK);
    assert_eq!((first[4].width, first[4].text), (1, TextKey::BLANK));
    assert_eq!(grid.screen_text(), "a中");
}

#[test]
fn packed_row_joins_grapheme_extras() {
    let mut grid = Grid::new(1, 1);
    set_screen(
        &mut grid,
        &Screen {
            cols: 3,
            rows: 1,
            cursor_x: 0,
            cursor_y: 0,
            cursor_flags: 0,
            cursor_style: 1,
            modes: 0,
        },
    );
    let cells = row(&[
        cell(0x1F44D, 0, 0, WIDE | GRAPHEME),
        cell(0, 0, 0, SPACER_TAIL),
        cell('x' as u32, 0, 0, 0),
    ]);
    let mut extras = no_extras();
    // 一条字素记录：kind 1、长度 1，覆盖 x=0，附加码位 U+1F3FD。
    extras[0] = 3;
    extras[1] = (1 << 24) | 1;
    extras[2] = 0;
    extras[3] = 0x1F3FD;
    apply_packed_row(&mut grid, 0, &cells, &extras).unwrap();
    assert_eq!(grid.screen_text(), "👍🏽x");
}

#[test]
fn packed_row_rejects_wrong_length_and_out_of_range_row() {
    let mut grid = Grid::new(1, 1);
    set_screen(
        &mut grid,
        &Screen {
            cols: 2,
            rows: 1,
            cursor_x: 0,
            cursor_y: 0,
            cursor_flags: 0,
            cursor_style: 1,
            modes: 0,
        },
    );
    let short = row(&[cell('a' as u32, 0, 0, 0)]);
    assert!(apply_packed_row(&mut grid, 0, &short, &no_extras()).is_err());
    let full = row(&[cell('a' as u32, 0, 0, 0), cell('b' as u32, 0, 0, 0)]);
    assert!(apply_packed_row(&mut grid, 1, &full, &no_extras()).is_err());
}

#[test]
fn packed_row_carries_underline_style() {
    // 样式 bit 13–15 是下划线样式（ghostty：1 单线、2 双线、3 波浪、4 点线、5 虚线），任意样式时 bit 2 置位。
    let mut grid = Grid::new(1, 1);
    set_screen(
        &mut grid,
        &Screen {
            cols: 3,
            rows: 1,
            cursor_x: 0,
            cursor_y: 0,
            cursor_flags: 0,
            cursor_style: 0,
            modes: 0,
        },
    );
    let cells = row(&[
        cell('a' as u32, 0, 0, 4 | (3 << 13)),
        cell('b' as u32, 0, 0, 4 | (2 << 13)),
        cell('c' as u32, 0, 0, 0),
    ]);
    apply_packed_row(&mut grid, 0, &cells, &no_extras()).unwrap();
    let first = grid.row(0);
    assert_eq!(first[0].underline, UnderlineStyle::Curly);
    assert_eq!(first[1].underline, UnderlineStyle::Double);
    assert_eq!(first[2].underline, UnderlineStyle::None);
}

#[test]
fn packed_rows_batch_applies_selected_rows_with_optional_extras() {
    let mut grid = Grid::new(1, 1);
    set_screen(
        &mut grid,
        &Screen {
            cols: 3,
            rows: 3,
            cursor_x: 0,
            cursor_y: 0,
            cursor_flags: 0,
            cursor_style: 1,
            modes: 0,
        },
    );
    grid.clear_dirty();
    // 批量只写第 0 行和第 2 行，第 1 行保持干净空白。
    let mut cells = Vec::new();
    cells.extend(row(&[
        cell('A' as u32, PALETTE | 2, 0, 0),
        cell('B' as u32, 0, 0, 0),
        cell(0, 0, 0, 0),
    ]));
    cells.extend(row(&[
        cell(0x1F44D, 0, 0, WIDE | GRAPHEME),
        cell(0, 0, 0, SPACER_TAIL),
        cell('!' as u32, 0, 0, 0),
    ]));
    // 第 0 行无附加区（len=0），第 2 行有一条多码点字素附加记录。
    let extras = [3u32, (1 << 24) | 1, 0, 0x1F3FD];
    let extra_spans = [0u32, 0, 0, 4];
    apply_packed_rows(&mut grid, &[0, 2], &cells, &extras, &extra_spans).unwrap();
    assert!(grid.is_dirty(0));
    assert!(!grid.is_dirty(1));
    assert!(grid.is_dirty(2));
    assert_eq!(grid.screen_text(), "AB\n\n👍🏽!");

    // 全部行都无附加区时，extras 和 extra_spans 均可传空切片。
    grid.clear_dirty();
    let plain = row(&[
        cell('x' as u32, 0, 0, 0),
        cell('y' as u32, 0, 0, 0),
        cell('z' as u32, 0, 0, 0),
    ]);
    apply_packed_rows(&mut grid, &[1], &plain, &[], &[]).unwrap();
    assert!(!grid.is_dirty(0));
    assert!(grid.is_dirty(1));
    assert_eq!(grid.screen_text(), "AB\nxyz\n👍🏽!");
}

#[test]
fn packed_rows_batch_rejects_invalid_lengths_and_spans() {
    let mut grid = Grid::new(1, 1);
    set_screen(
        &mut grid,
        &Screen {
            cols: 2,
            rows: 2,
            cursor_x: 0,
            cursor_y: 0,
            cursor_flags: 0,
            cursor_style: 1,
            modes: 0,
        },
    );
    let one_row = row(&[cell('a' as u32, 0, 0, 0), cell('b' as u32, 0, 0, 0)]);
    // cells 长度不足两行
    assert!(apply_packed_rows(&mut grid, &[0, 1], &one_row, &[], &[]).is_err());
    // 行号越界
    assert!(apply_packed_rows(&mut grid, &[2], &one_row, &[], &[]).is_err());
    // extra_spans 长度既不是 0 也不是 rows.len() * 2
    assert!(apply_packed_rows(&mut grid, &[0], &one_row, &[], &[0]).is_err());
    // extra_spans 区间越出 extras
    assert!(apply_packed_rows(&mut grid, &[0], &one_row, &[0, 0], &[1, 3]).is_err());
}
