// 交互图层：场景按图层画选区、链接下划线、滚动条、光标闪烁、预编辑和回看历史。
// 期望值来自现有 CanvasRenderer 的画法（ghostty-web 0.4.0 renderCellBackground / renderCellText /
// renderScrollbar / renderCursor）与 terminal-view 的预编辑覆盖层，不按实现重算。
use super::*;
use crate::atlas::{Atlas, Bitmap, GlyphStyle, Rasterizer};
use crate::color::{Rgb, Theme};
use crate::font::FontStack;
use crate::grid::{Grid, attrs};
use crate::scene::{CURSOR_INSTANCES, CursorLook, Inputs, Instance, Metrics, Scene, flags, pack};
use crate::test_frames::{Bytes, DEFAULT};

struct Solid;

impl Rasterizer for Solid {
    fn rasterize(&mut self, _: &str, _: GlyphStyle, width: u16, height: u16) -> Option<Bitmap> {
        Some(Bitmap {
            width,
            height,
            left: 0,
            top: 0,
            color: false,
            data: vec![255; usize::from(width) * usize::from(height)],
        })
    }
}

fn theme() -> Theme {
    Theme {
        foreground: Rgb(0xf0, 0xf0, 0xf0),
        background: Rgb(0x10, 0x10, 0x10),
        cursor: Rgb(0xaa, 0xbb, 0xcc),
        ..Theme::default()
    }
}

const METRICS: Metrics = Metrics {
    cell_width: 10.0,
    cell_height: 20.0,
    baseline: 15.0,
    dpr: 1.0,
};

/// 3 列 2 行：第 0 行「abc」，第 1 行空；光标在 (1, 1)。
fn grid() -> Grid {
    let mut grid = Grid::new(1, 1);
    let bytes = Bytes::header(1, 3, 2)
        .screen((1, 1, 0b011), 0, None, 2)
        .line(0, &[(0, DEFAULT, DEFAULT, &[(1, "a"), (1, "b"), (1, "c")])])
        .line(1, &[(0, DEFAULT, DEFAULT, &[(1, ""), (1, ""), (1, "")])])
        .0;
    grid.apply(&bytes).unwrap();
    grid
}

fn render(grid: &mut Grid, overlay: &Overlay) -> Scene {
    let mut scene = Scene::default();
    let mut atlas = Atlas::new(256, 1024);
    let mut fonts = FontStack::new();
    let theme = theme();
    scene.update(
        grid,
        &mut Inputs {
            theme: &theme,
            metrics: METRICS,
            cursor: CursorLook::default(),
            atlas: &mut atlas,
            fonts: &mut fonts,
            rasterizer: &mut Solid,
            overlay,
        },
    );
    scene
}

/// 场景末尾的图层实例里有画面的那些（标志非 0）。
fn layer(scene: &Scene) -> Vec<Instance> {
    let cells = 3 * 2 + CURSOR_INSTANCES;
    scene.instances()[cells..]
        .iter()
        .copied()
        .filter(|instance| instance.flags != 0)
        .collect()
}

fn cursor(scene: &Scene) -> Vec<Instance> {
    scene.instances()[6..6 + CURSOR_INSTANCES]
        .iter()
        .copied()
        .filter(|instance| instance.flags != 0)
        .collect()
}

#[test]
fn selected_cells_use_the_selection_colors() {
    let mut grid = grid();
    // 跨行选区：第 0 行第 1 列起，到第 1 行第 0 列止。
    let overlay = Overlay {
        selection_colors: SelectionColors {
            background: Rgb(0xd4, 0xd4, 0xd4),
            foreground: Rgb(0x1e, 0x1e, 0x1e),
        },
        selection: Some(Span {
            start_row: 0,
            start_col: 1,
            end_row: 1,
            end_col: 0,
            rectangle: false,
        }),
        ..Overlay::default()
    };
    let scene = render(&mut grid, &overlay);
    let cells = scene.instances();
    assert_eq!(cells[0].bg, pack(Rgb(0x10, 0x10, 0x10), 255));
    assert_eq!(cells[1].bg, pack(Rgb(0xd4, 0xd4, 0xd4), 255));
    assert_eq!(cells[1].fg, pack(Rgb(0x1e, 0x1e, 0x1e), 255));
    assert_eq!(cells[2].bg, pack(Rgb(0xd4, 0xd4, 0xd4), 255));
    assert_eq!(cells[3].bg, pack(Rgb(0xd4, 0xd4, 0xd4), 255));
    assert_eq!(cells[4].bg, pack(Rgb(0x10, 0x10, 0x10), 255));
}

#[test]
fn hovered_link_is_underlined_in_the_link_color() {
    let mut grid = grid();
    let overlay = Overlay {
        link: Some(LinkSpan {
            row: 0,
            start_col: 1,
            end_col: 2,
        }),
        ..Overlay::default()
    };
    let scene = render(&mut grid, &overlay);
    // 基线下 2px 的 1px 线，CanvasRenderer 的 #4A90E2，盖住第 1–2 列。
    assert_eq!(
        layer(&scene),
        [Instance {
            rect: [10.0, 16.5, 20.0, 1.0],
            fg: pack(Rgb(0x4a, 0x90, 0xe2), 255),
            bg: pack(Rgb(0x4a, 0x90, 0xe2), 255),
            flags: flags::SOLID,
            pad: 0,
        }]
    );
}

#[test]
fn scrollbar_erases_a_strip_then_draws_track_and_thumb() {
    let mut grid = grid();
    let overlay = Overlay {
        scrollbar: Some(Scrollbar {
            left: 18.0,
            track_top: 4.0,
            track_height: 32.0,
            thumb_top: 10.0,
            thumb_height: 20.0,
            opacity: 1.0,
            scrolled: false,
        }),
        ..Overlay::default()
    };
    let scene = render(&mut grid, &overlay);
    let rects: Vec<_> = layer(&scene).iter().map(|instance| instance.rect).collect();
    // 擦底条：竖条左 2px 起、宽 14px、通高；轨道 8px 宽；滑块同宽。
    assert_eq!(
        rects,
        [
            [16.0, 0.0, 14.0, 40.0],
            [18.0, 4.0, 8.0, 32.0],
            [18.0, 10.0, 8.0, 20.0]
        ]
    );
    let colors: Vec<_> = layer(&scene).iter().map(|instance| instance.fg).collect();
    // 底 #101010（16）上叠 rgba(128,128,128,0.1)：16×0.9 + 128×0.1 = 27.2 → 0x1b；
    // 再叠 0.3：27×0.7 + 128×0.3 = 57.3 → 0x39（Canvas 逐层合成，每层取整到 8 位）。
    assert_eq!(
        colors,
        [
            pack(Rgb(0x10, 0x10, 0x10), 255),
            pack(Rgb(0x1b, 0x1b, 0x1b), 255),
            pack(Rgb(0x39, 0x39, 0x39), 255)
        ]
    );
}

#[test]
fn hidden_scrollbar_draws_nothing() {
    let mut grid = grid();
    let overlay = Overlay {
        scrollbar: Some(Scrollbar {
            left: 18.0,
            track_top: 4.0,
            track_height: 32.0,
            thumb_top: 10.0,
            thumb_height: 20.0,
            opacity: 0.0,
            scrolled: false,
        }),
        ..Overlay::default()
    };
    assert!(layer(&render(&mut grid, &overlay)).is_empty());
}

#[test]
fn blink_off_hides_only_the_cursor() {
    let mut grid = grid();
    let shown = render(&mut grid, &Overlay::default());
    assert_eq!(cursor(&shown).len(), 1);
    let mut grid = self::grid();
    let overlay = Overlay {
        cursor_on: false,
        ..Overlay::default()
    };
    let hidden = render(&mut grid, &overlay);
    assert!(cursor(&hidden).is_empty());
    assert_eq!(hidden.instances()[..6], shown.instances()[..6]);
}

#[test]
fn history_rows_push_the_screen_down_and_hide_the_cursor() {
    let mut grid = grid();
    let mut overlay = Overlay::default();
    // 一行历史「xy」+ 尾格空白：红字、反显。
    let meta = |width: u32, chars: u32| u32::from(attrs::INVERSE) | width << 8 | chars << 16;
    overlay
        .set_history(
            &mut grid,
            1,
            &[
                0xff0000,
                0x000000,
                meta(1, 1),
                0xff0000,
                0x000000,
                meta(1, 1),
                0xff0000,
                0x000000,
                meta(1, 0),
            ],
            "xy",
        )
        .unwrap();
    let scene = render(&mut grid, &overlay);
    let cells = scene.instances();
    // 视口第 0 行是历史：反显后底是红、字露底。
    assert_eq!(cells[0].bg, pack(Rgb(0xff, 0, 0), 255));
    // 屏幕第 0 行下移到视口第 1 行；屏幕第 1 行被挤出视口。字形跟着行走：视口第 0 行是历史的 x、y，
    // 第 1 行是屏幕的 a、b、c。
    assert_eq!(cells[3].rect[1], 20.0);
    let rows_of_glyphs: Vec<bool> = scene
        .glyphs()
        .iter()
        .map(|glyph| glyph.rect[1] >= 20.0)
        .collect();
    assert_eq!(rows_of_glyphs, [false, false, true, true, true]);
    assert!(cursor(&scene).is_empty());
}

#[test]
fn bad_history_payloads_are_rejected() {
    let mut grid = grid();
    let mut overlay = Overlay::default();
    // 格数不是 行数 × 列数。
    assert!(
        overlay
            .set_history(&mut grid, 1, &[0, 0, 1 << 8], "")
            .is_err()
    );
    // 文字比各格声明的字数短。
    assert!(
        overlay
            .set_history(
                &mut grid,
                1,
                &[0, 0, 1 << 8 | 1 << 16, 0, 0, 1 << 8, 0, 0, 1 << 8],
                ""
            )
            .is_err()
    );
    // 宽度超过 2。
    assert!(
        overlay
            .set_history(
                &mut grid,
                1,
                &[0, 0, 3 << 8, 0, 0, 1 << 8, 0, 0, 1 << 8],
                ""
            )
            .is_err()
    );
    assert_eq!(overlay.history_rows(), 0);
}

#[test]
fn preedit_cells_cover_the_cursor_cells_with_text_underline_and_selection() {
    let mut grid = grid();
    let mut overlay = Overlay::default();
    // 「中」占 2 格从光标 (1, 1) 起；「a」被输入法选中，折到下一行之外不画（行越界的格被丢弃）。
    overlay
        .set_preedit(
            &mut grid,
            &[1, 1, 2 | 1 << 16, 0, 2, 1 | 1 << 8 | 1 << 16],
            "中a",
        )
        .unwrap();
    let scene = render(&mut grid, &overlay);
    let layer = layer(&scene);
    // 第一格：底是终端底色、字是前景、底部 2px 前景色下划线。
    assert_eq!(layer[0].rect, [10.0, 20.0, 20.0, 20.0]);
    assert_eq!(layer[0].flags, flags::SOLID);
    assert_eq!(layer[0].fg, pack(Rgb(0x10, 0x10, 0x10), 255));
    // 字形画在图层之上（SIGO-184 起字形另成一组实例），前景色，贴着字格左上角。
    let glyphs = scene.overlay_glyphs();
    assert_eq!(glyphs.len(), 1);
    assert_eq!(glyphs[0].rect[..2], [10.0, 20.0]);
    assert_eq!(glyphs[0].color, pack(Rgb(0xf0, 0xf0, 0xf0), 255));
    assert_eq!(layer[1].rect, [10.0, 38.0, 20.0, 2.0]);
    assert_eq!(layer[1].fg, pack(Rgb(0xf0, 0xf0, 0xf0), 255));
    assert_eq!(layer.len(), 2);

    // 选中的分节反色：底是前景、字与下划线是底色。
    let mut grid = self::grid();
    overlay
        .set_preedit(&mut grid, &[0, 0, 1 | 1 << 8 | 1 << 16], "a")
        .unwrap();
    let scene = render(&mut grid, &overlay);
    let layer = self::layer(&scene);
    assert_eq!(
        layer[0].fg,
        pack(Rgb(0xf0, 0xf0, 0xf0), 255),
        "字格底是前景色"
    );
    assert_eq!(
        scene.overlay_glyphs()[0].color,
        pack(Rgb(0x10, 0x10, 0x10), 255)
    );
    assert_eq!(layer[1].fg, pack(Rgb(0x10, 0x10, 0x10), 255));
}

#[test]
fn layer_capacity_grows_without_disturbing_the_cells() {
    let mut grid = grid();
    let mut overlay = Overlay::default();
    let words: Vec<u32> = (0..40).flat_map(|_| [0, 0, 1 | 1 << 16]).collect();
    overlay
        .set_preedit(&mut grid, &words, &"a".repeat(40))
        .unwrap();
    let scene = render(&mut grid, &overlay);
    assert_eq!(layer(&scene).len(), 80);
    assert_eq!(scene.overlay_glyphs().len(), 40);
    assert_eq!(scene.glyphs().len(), 3, "屏幕字形不受图层扩容影响");
}

#[test]
fn viewport_text_reads_history_on_top_then_screen() {
    // 回看一行：视口 = 历史「xy」+ 屏幕第 0 行「abc」（屏幕第 1 行被挤出视口）；贴底时就是屏幕文字。
    let mut grid = grid();
    let mut overlay = Overlay::default();
    assert_eq!(overlay.viewport_text(&grid), "abc");
    let meta = |chars: u32| 1 << 8 | chars << 16;
    overlay
        .set_history(
            &mut grid,
            1,
            &[0, 0, meta(1), 0, 0, meta(1), 0, 0, meta(0)],
            "xy",
        )
        .unwrap();
    assert_eq!(overlay.viewport_text(&grid), "xy\nabc");
}

#[test]
fn predicted_echo_draws_text_with_a_thin_underline_and_moves_the_cursor() {
    // 光标在 (1, 1)；预测「x」落在光标格，预测光标挪到 (2, 1)。
    let mut grid = grid();
    let mut overlay = Overlay::default();
    overlay
        .set_prediction(&mut grid, &[1, 1, 1 | 1 << 16], "x", Some((2, 1)))
        .unwrap();
    let scene = render(&mut grid, &overlay);
    let layer = layer(&scene);
    // 字格底是终端底色（盖住下面的格子与原光标），底部 1px 前景色细线。
    assert_eq!(layer[0].rect, [10.0, 20.0, 10.0, 20.0]);
    assert_eq!(layer[0].fg, pack(Rgb(0x10, 0x10, 0x10), 255));
    assert_eq!(layer[1].rect, [10.0, 39.0, 10.0, 1.0]);
    assert_eq!(layer[1].fg, pack(Rgb(0xf0, 0xf0, 0xf0), 255));
    assert_eq!(layer.len(), 2);
    let glyphs = scene.overlay_glyphs();
    assert_eq!(glyphs.len(), 1);
    // 字形落在预测格里（字体栈的字形按基线摆，纵向只看落在这一行内）。
    assert_eq!(glyphs[0].rect[0], 10.0);
    assert!((20.0..40.0).contains(&glyphs[0].rect[1]));
    assert_eq!(glyphs[0].color, pack(Rgb(0xf0, 0xf0, 0xf0), 255));
    // 光标画在预测光标处（实心块，未聚焦时是空心框；这里只看左上角）。
    let cursor = cursor(&scene);
    assert!(!cursor.is_empty());
    assert_eq!(cursor[0].rect[..2], [20.0, 20.0]);
    // 「画上了什么」带着预测字。
    assert_eq!(overlay.viewport_text(&grid), "abc\n x");
}

#[test]
fn predicted_echo_is_not_drawn_while_reading_history_and_clears() {
    let mut grid = grid();
    let mut overlay = Overlay::default();
    overlay
        .set_prediction(&mut grid, &[1, 1, 1 | 1 << 16], "x", Some((2, 1)))
        .unwrap();
    let meta = |chars: u32| 1 << 8 | chars << 16;
    overlay
        .set_history(
            &mut grid,
            1,
            &[0, 0, meta(1), 0, 0, meta(1), 0, 0, meta(0)],
            "xy",
        )
        .unwrap();
    let scene = render(&mut grid, &overlay);
    assert!(layer(&scene).is_empty());
    assert!(scene.overlay_glyphs().is_empty());

    let mut grid = self::grid();
    overlay.set_prediction(&mut grid, &[], "", None).unwrap();
    overlay.set_history(&mut grid, 0, &[], "").unwrap();
    let scene = render(&mut grid, &overlay);
    assert!(layer(&scene).is_empty());
    assert_eq!(
        cursor(&scene)[0].rect[..2],
        [10.0, 20.0],
        "光标回到网格光标"
    );
}

#[test]
fn bad_prediction_payloads_are_rejected() {
    let mut grid = grid();
    let mut overlay = Overlay::default();
    assert!(
        overlay
            .set_prediction(&mut grid, &[0, 0], "x", None)
            .is_err()
    );
    assert!(
        overlay
            .set_prediction(&mut grid, &[0, 0, 1 | 2 << 16], "x", None)
            .is_err()
    );
    assert!(
        overlay
            .set_prediction(&mut grid, &[0, 0, 1 | 1 << 16], "xy", None)
            .is_err()
    );
}

// —— SIGO-192：亚行平滑滚动、矩形选区、搜索高亮 ——

/// 一行历史：两格各一个字，前景红（底默认）。
fn history_line(text: &str) -> (Vec<u32>, String) {
    let meta = |chars: u32| 1 << 8 | chars << 16;
    let mut words = Vec::new();
    for c in text.chars().take(3) {
        let _ = c;
        words.extend([0xff0000, 0, meta(1)]);
    }
    for _ in text.chars().count()..3 {
        words.extend([0xff0000, 0, meta(0)]);
    }
    (words, text.chars().take(3).collect())
}

fn history(lines: &[&str]) -> (Vec<u32>, String) {
    let mut words = Vec::new();
    let mut text = String::new();
    for line in lines {
        let (w, t) = history_line(line);
        words.extend(w);
        text.push_str(&t);
    }
    (words, text)
}

#[test]
fn partial_row_scroll_draws_the_row_above_and_reports_the_shift() {
    let mut grid = grid();
    let mut overlay = Overlay::default();
    // 视口回看一行又往上滚了 5px：顶上多推一行（「pq」），视口第 0 行是历史「xy」，第 1 行是屏幕第 0 行。
    let (words, text) = history(&["pq", "xy"]);
    overlay.set_history(&mut grid, 2, &words, &text).unwrap();
    overlay.set_scroll(5.0, METRICS.cell_height);
    let scene = render(&mut grid, &overlay);
    assert_eq!(overlay.scroll(), 5.0);
    let cells = scene.instances();
    assert_eq!(cells[0].rect[1], 0.0);
    assert_eq!(cells[3].rect[1], 20.0);
    // 视口第 1 行是屏幕的 abc，第 0 行是历史 xy（3 个字形在第 0 行之上的那一行之外）。
    assert_eq!(overlay.viewport_text(&grid), "xy\nabc");
    // 顶上那一行画在视口之上一格（整体下移 5px 后露出底部 5px）。
    let above = &cells[scene.above_range()];
    assert_eq!(above.len(), 3);
    assert!(
        above
            .iter()
            .all(|cell| cell.rect[1] == -20.0 && cell.rect[3] == 20.0)
    );
    let above_glyphs = scene
        .glyphs()
        .iter()
        .filter(|glyph| glyph.rect[1] < 0.0)
        .count();
    assert_eq!(above_glyphs, 2);
    assert!(cursor(&scene).is_empty());
}

#[test]
fn partial_row_scroll_at_the_bottom_keeps_the_screen_in_place() {
    let mut grid = grid();
    let mut overlay = Overlay::default();
    // 刚从底部往上滚了 8px：只多推顶上那一行，屏幕两行原位。
    let (words, text) = history(&["pq"]);
    overlay.set_history(&mut grid, 1, &words, &text).unwrap();
    overlay.set_scroll(8.0, METRICS.cell_height);
    let scene = render(&mut grid, &overlay);
    assert_eq!(overlay.viewport_text(&grid), "abc");
    assert_eq!(scene.instances()[0].rect[1], 0.0);
    assert!(scene.glyphs().iter().any(|glyph| glyph.rect[1] < 0.0));
    assert!(cursor(&scene).is_empty());
}

#[test]
fn scroll_is_clamped_below_one_row_and_dropped_without_history() {
    let mut grid = grid();
    let mut overlay = Overlay::default();
    overlay.set_scroll(25.0, METRICS.cell_height);
    // 没有顶上那一行可画：不滚。
    assert_eq!(overlay.scroll(), 0.0);
    let (words, text) = history(&["pq"]);
    overlay.set_history(&mut grid, 1, &words, &text).unwrap();
    overlay.set_scroll(25.0, METRICS.cell_height);
    assert!(overlay.scroll() < METRICS.cell_height);
    overlay.set_scroll(-3.0, METRICS.cell_height);
    assert_eq!(overlay.scroll(), 0.0);
}

#[test]
fn scrollbar_stays_put_while_the_content_shifts() {
    let mut grid = grid();
    let overlay = Overlay {
        scrollbar: Some(Scrollbar {
            left: 18.0,
            track_top: 4.0,
            track_height: 32.0,
            thumb_top: 10.0,
            thumb_height: 20.0,
            opacity: 1.0,
            scrolled: true,
        }),
        ..Overlay::default()
    };
    let scene = render(&mut grid, &overlay);
    assert!(
        layer(&scene)
            .iter()
            .all(|instance| instance.flags & flags::PINNED != 0)
    );
}

#[test]
fn rectangle_selection_highlights_the_same_columns_on_every_row() {
    let mut grid = grid();
    let overlay = Overlay {
        selection: Some(Span {
            start_row: 0,
            start_col: 1,
            end_row: 1,
            end_col: 1,
            rectangle: true,
        }),
        ..Overlay::default()
    };
    let scene = render(&mut grid, &overlay);
    let cells = scene.instances();
    let selected = pack(SelectionColors::default().background, 255);
    let picked: Vec<bool> = cells[..6].iter().map(|cell| cell.bg == selected).collect();
    assert_eq!(picked, [false, true, false, false, true, false]);
}

#[test]
fn search_matches_use_ghostty_highlight_colors_and_the_active_one_stands_out() {
    let mut grid = grid();
    let mut overlay = Overlay::default();
    // 两个匹配：第 0 行第 0 列、第 0 行第 2 列；第二个是当前项。
    overlay
        .set_matches(&[0, 0, 0, 0, 0, 2, 0, 2], Some(1))
        .unwrap();
    let scene = render(&mut grid, &overlay);
    let cells = scene.instances();
    assert_eq!(cells[0].bg, pack(Rgb(0xff, 0xe0, 0x82), 255));
    assert_eq!(cells[0].fg, pack(Rgb(0, 0, 0), 255));
    assert_eq!(cells[1].bg, pack(Rgb(0x10, 0x10, 0x10), 255));
    assert_eq!(cells[2].bg, pack(Rgb(0xf2, 0xa5, 0x7e), 255));
    assert!(overlay.set_matches(&[0, 0, 0], None).is_err());
}
