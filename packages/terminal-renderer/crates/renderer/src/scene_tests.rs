use super::*;
use crate::overlay::{FIXED_LAYER_INSTANCES as LAYER, Overlay};
use crate::test_frames::{Bytes, DEFAULT};

/// 测试光栅器：空格全透明，其余全不透明。
struct Solid;

impl Rasterizer for Solid {
    fn rasterize(&mut self, text: &str, _: GlyphStyle, width: u16, height: u16) -> Vec<u8> {
        vec![if text.trim().is_empty() { 0 } else { 255 }; usize::from(width) * usize::from(height)]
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
    dpr: 2.0,
};

fn grid() -> Grid {
    let mut grid = Grid::new(1, 1);
    let bytes = Bytes::header(1, 3, 2)
        .screen((1, 0, 0b011), 0, None, 2)
        .line(
            0,
            &[(
                attrs::UNDERLINE,
                &[1, 1],
                DEFAULT,
                &[(1, "a"), (1, " "), (1, "b")],
            )],
        )
        .line(
            1,
            &[(0, DEFAULT, &[2, 9, 8, 7], &[(2, "中"), (0, ""), (1, "")])],
        )
        .0;
    grid.apply(&bytes).unwrap();
    grid
}

fn update(scene: &mut Scene, grid: &mut Grid, atlas: &mut Atlas, cursor: CursorLook) -> Update {
    let theme = theme();
    let mut raster = Solid;
    scene.update(
        grid,
        &mut Inputs {
            theme: &theme,
            metrics: METRICS,
            cursor,
            atlas,
            rasterizer: &mut raster,
            overlay: &Overlay::default(),
        },
    )
}

#[test]
fn first_update_lays_out_every_cell_in_device_pixels() {
    let mut grid = grid();
    let mut atlas = Atlas::new(256, 20, 40);
    let mut scene = Scene::default();
    let result = update(&mut scene, &mut grid, &mut atlas, CursorLook::default());
    assert!(result.resized);
    // 格子、光标，再加交互图层的固定槽（SIGO-185，没有图层内容时为空实例）。
    assert_eq!(result.ranges, vec![0..6 + CURSOR_INSTANCES + LAYER]);
    let cells = scene.instances();
    // 第 0 行：红字（未给调色板时的 xterm 红）、默认底露出主题表面、带下划线。
    assert_eq!(cells[0].rect, [0.0, 0.0, 20.0, 40.0]);
    assert_eq!(cells[0].flags, flags::GLYPH | flags::UNDERLINE);
    assert_eq!(cells[0].fg, pack(Rgb(0xcd, 0x00, 0x00), 255));
    assert_eq!(cells[0].bg, pack(Rgb(0x10, 0x10, 0x10), 255));
    // 空格只画底色和下划线，不占字形。
    assert_eq!(cells[1].flags, flags::UNDERLINE);
    assert_eq!(cells[2].rect, [40.0, 0.0, 20.0, 40.0]);
    // 第 1 行：宽字符占两格宽，尾格不画；真彩色底。
    assert_eq!(cells[3].rect, [0.0, 40.0, 40.0, 40.0]);
    assert_eq!(cells[3].glyph[1], 40 | 40 << 16);
    assert_eq!(cells[3].bg, pack(Rgb(9, 8, 7), 255));
    assert_eq!(cells[4], Instance::default());
    // 光标：聚焦实心块，在 (1, 0)。
    let cursor = &cells[6];
    assert_eq!(cursor.rect, [20.0, 0.0, 20.0, 40.0]);
    assert_eq!(cursor.flags, flags::SOLID);
    assert_eq!(cursor.fg, pack(Rgb(0xaa, 0xbb, 0xcc), 255));
    assert_eq!(cells[7..], [Instance::default(); 3 + LAYER]);
}

#[test]
fn later_updates_only_touch_dirty_rows_and_the_cursor() {
    let mut grid = grid();
    let mut atlas = Atlas::new(256, 20, 40);
    let mut scene = Scene::default();
    update(&mut scene, &mut grid, &mut atlas, CursorLook::default());
    let delta = Bytes::header(2, 3, 2)
        .screen((1, 0, 0b011), 0, None, 1)
        .line(1, &[(0, DEFAULT, DEFAULT, &[(1, "x"), (1, ""), (1, "")])])
        .0;
    grid.apply(&delta).unwrap();
    let result = update(&mut scene, &mut grid, &mut atlas, CursorLook::default());
    assert!(!result.resized);
    // 第 0 行是光标所在行（光标行总会标脏），第 1 行有内容变化，再加光标与图层实例：整段相连。
    assert_eq!(result.ranges, vec![0..10 + LAYER]);
    let idle = update(&mut scene, &mut grid, &mut atlas, CursorLook::default());
    assert_eq!(idle.ranges, vec![6..10 + LAYER]);
}

#[test]
fn cursor_styles_match_the_canvas_renderer_geometry() {
    let mut atlas = Atlas::new(256, 20, 40);
    let mut rects = |look| {
        let mut grid = grid();
        let mut scene = Scene::default();
        update(&mut scene, &mut grid, &mut atlas, look);
        scene.instances()[6..]
            .iter()
            .filter(|instance| instance.flags == flags::SOLID)
            .map(|instance| instance.rect)
            .collect::<Vec<_>>()
    };
    let focused = |style| CursorLook {
        style,
        focused: true,
    };
    // 格宽 10、格高 20（CSS），DPR 2；下划线高 max(2, ⌊3⌋) = 3，竖线宽 max(2, ⌊1.5⌋) = 2。
    assert_eq!(
        rects(focused(CursorStyle::Underline)),
        [[20.0, 34.0, 20.0, 6.0]]
    );
    assert_eq!(rects(focused(CursorStyle::Bar)), [[20.0, 0.0, 4.0, 40.0]]);
    assert_eq!(
        rects(CursorLook {
            style: CursorStyle::Bar,
            focused: false
        }),
        [
            [20.0, 0.0, 20.0, 2.0],
            [20.0, 38.0, 20.0, 2.0],
            [20.0, 2.0, 2.0, 36.0],
            [38.0, 2.0, 2.0, 36.0]
        ]
    );
}

#[test]
fn hidden_cursor_draws_nothing() {
    let mut grid = Grid::new(1, 1);
    let bytes = Bytes::header(1, 1, 1)
        .screen((0, 0, 0b010), 0, None, 1)
        .line(0, &[(0, DEFAULT, DEFAULT, &[(1, "")])])
        .0;
    grid.apply(&bytes).unwrap();
    let mut atlas = Atlas::new(64, 20, 40);
    let mut scene = Scene::default();
    update(&mut scene, &mut grid, &mut atlas, CursorLook::default());
    assert!(
        scene.instances()[1..]
            .iter()
            .all(|instance| instance.flags == 0)
    );
}

#[test]
fn full_atlas_is_reset_and_the_screen_rebuilt() {
    let mut grid = grid();
    // 只放得下一格的图集：第二个字形装不下，清空重来后仍只放得下一个，其余字形不画但不崩。
    let mut atlas = Atlas::new(20, 20, 40);
    let mut scene = Scene::default();
    let result = update(&mut scene, &mut grid, &mut atlas, CursorLook::default());
    assert_eq!(result.ranges, vec![0..10 + LAYER]);
    assert!(!grid.needs_full());
}
