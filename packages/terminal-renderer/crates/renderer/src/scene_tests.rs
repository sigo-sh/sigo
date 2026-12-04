use super::*;
use crate::atlas::{Bitmap, GlyphStyle};
use crate::glyphs::{GlyphInstance, glyph_flags};
use crate::overlay::{FIXED_LAYER_INSTANCES as LAYER, Overlay};
use crate::test_screen::{DEFAULT, Screen};

/// 测试平台光栅器：记下被画的字素簇与给的位图尺寸；`彩` 出彩色位图，其余出覆盖度。
/// 墨迹只占左边 2/3 宽（场景多给一格宽，裁掉右边空列后应正好是字符自己的格子）。
#[derive(Default)]
struct Platform(Vec<(String, u16, u16)>);

impl Rasterizer for Platform {
    fn rasterize(&mut self, text: &str, _: GlyphStyle, width: u16, height: u16) -> Option<Bitmap> {
        self.0.push((text.to_owned(), width, height));
        let color = text == "彩";
        let channels = if color { 4 } else { 1 };
        let ink = usize::from(width - width / 3);
        let mut data = Vec::new();
        for _ in 0..height {
            for x in 0..usize::from(width) {
                data.extend(std::iter::repeat_n(if x < ink { 255 } else { 0 }, channels));
            }
        }
        Some(Bitmap {
            width,
            height,
            left: 0,
            top: 0,
            color,
            data,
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
    dpr: 2.0,
};

fn grid() -> Grid {
    let mut grid = Grid::new(1, 1);
    let screen = Screen::new(3, 2)
        .cursor((1, 0, 0b011), 0)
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
        );
    screen.apply(&mut grid);
    grid
}

/// 一行文字的网格（默认色）。
fn text_grid(text: &[(u8, &str)]) -> Grid {
    let mut grid = Grid::new(1, 1);
    let screen = Screen::new(text.len() as u16, 1)
        .cursor((0, 0, 0), 0)
        .line(0, &[(0, DEFAULT, DEFAULT, text)]);
    screen.apply(&mut grid);
    grid
}

struct Fixture {
    atlas: Atlas,
    fonts: FontStack,
    platform: Platform,
}

impl Fixture {
    fn new() -> Self {
        Self::with_atlas(Atlas::new(256, 1024))
    }

    fn with_atlas(atlas: Atlas) -> Self {
        let mut fonts = FontStack::new();
        fonts.set_size(32.0);
        Self {
            atlas,
            fonts,
            platform: Platform::default(),
        }
    }

    fn update(&mut self, scene: &mut Scene, grid: &mut Grid, cursor: CursorLook) -> Update {
        let theme = theme();
        scene.update(
            grid,
            &mut Inputs {
                theme: &theme,
                metrics: METRICS,
                cursor,
                atlas: &mut self.atlas,
                fonts: &mut self.fonts,
                rasterizer: &mut self.platform,
                overlay: &Overlay::default(),
            },
        )
    }
}

fn update(scene: &mut Scene, grid: &mut Grid, fixture: &mut Fixture, cursor: CursorLook) -> Update {
    fixture.update(scene, grid, cursor)
}

#[test]
fn first_update_lays_out_every_cell_in_device_pixels() {
    let mut grid = grid();
    let mut fixture = Fixture::new();
    let mut scene = Scene::default();
    let result = update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    assert!(result.resized);
    assert!(result.glyphs);
    // 首次构建且未在亚行滚动：包含格子 + 光标 + 图层；resized 时 GPU 会整块上传全部实例。
    assert_eq!(result.ranges, vec![0..6 + CURSOR_INSTANCES + LAYER]);
    let cells = scene.instances();
    // 第 0 行：红字（未给调色板时的 xterm 红）、默认底露出主题表面、带下划线。
    assert_eq!(cells[0].rect, [0.0, 0.0, 20.0, 40.0]);
    assert_eq!(cells[0].flags, flags::UNDERLINE);
    assert_eq!(cells[0].fg, pack(Rgb(0xcd, 0x00, 0x00), 255));
    assert_eq!(cells[0].bg, pack(Rgb(0x10, 0x10, 0x10), 255));
    assert_eq!(cells[1].flags, flags::UNDERLINE);
    assert_eq!(cells[2].rect, [40.0, 0.0, 20.0, 40.0]);
    // 第 1 行：宽字符占两格宽，尾格不画；真彩色底。
    assert_eq!(cells[3].rect, [0.0, 40.0, 40.0, 40.0]);
    assert_eq!(cells[3].bg, pack(Rgb(9, 8, 7), 255));
    assert_eq!(cells[4], Instance::default());
    // 光标：聚焦实心块，在 (1, 0)。
    let cursor = &cells[6];
    assert_eq!(cursor.rect, [20.0, 0.0, 20.0, 40.0]);
    assert_eq!(cursor.flags, flags::SOLID);
    assert_eq!(cursor.fg, pack(Rgb(0xaa, 0xbb, 0xcc), 255));
    assert_eq!(cells[7..], [Instance::default(); 3 + LAYER + 3]);
}

#[test]
fn letters_become_font_glyphs_on_their_cells_and_spaces_draw_nothing() {
    let mut grid = grid();
    let mut fixture = Fixture::new();
    let mut scene = Scene::default();
    update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    let glyphs = scene.glyphs();
    // a、b（字体）+ 中（平台光栅器，两格宽）。
    assert_eq!(glyphs.len(), 3, "{glyphs:?}");
    let [a, b, wide] = [glyphs[0], glyphs[1], glyphs[2]];
    // 基线在格内 15px × DPR 2 = 30；小写 a 的字身约 0.55 em（32px 下约 17px），落在基线上方。
    let a_bottom = a.rect[1] + a.rect[3];
    assert!((29.0..=32.0).contains(&a_bottom), "a 的底边贴着基线：{a:?}");
    assert!(
        (12.0..=15.0).contains(&a.rect[1]),
        "a 的顶在基线上约 17px：{a:?}"
    );
    assert!(
        a.rect[0] >= 0.0 && a.rect[0] + a.rect[2] <= 20.0,
        "a 在第 0 格内：{a:?}"
    );
    assert_eq!(a.color, pack(Rgb(0xcd, 0x00, 0x00), 255));
    assert!(b.rect[0] >= 40.0 && b.rect[0] < 60.0, "b 在第 2 格：{b:?}");
    assert_eq!(
        wide.rect,
        [0.0, 40.0, 40.0, 40.0],
        "宽字符贴着两格的左上角，右边多给的空列裁掉"
    );
    assert_eq!(wide.flags, 0);
    assert_eq!(
        fixture.platform.0,
        [("中".to_owned(), 60, 40)],
        "多给一格宽，越出格子的部分也能画"
    );
}

#[test]
fn ligatures_keep_one_glyph_per_cell() {
    let mut grid = text_grid(&[(1, "-"), (1, ">"), (1, "x")]);
    let mut fixture = Fixture::new();
    let mut scene = Scene::default();
    update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    let glyphs = scene.glyphs();
    // JetBrains Mono 的 -> 连字是「空白占位 + 横跨两格的连字字形」：墨迹从第 0 格画到第 1 格，x 留在第 2 格。
    let (ligature, rest): (Vec<&GlyphInstance>, Vec<&GlyphInstance>) =
        glyphs.iter().partition(|glyph| glyph.rect[0] < 40.0);
    let left = ligature
        .iter()
        .map(|glyph| glyph.rect[0])
        .fold(f32::MAX, f32::min);
    let right = ligature
        .iter()
        .map(|glyph| glyph.rect[0] + glyph.rect[2])
        .fold(0.0, f32::max);
    assert!(
        left < 10.0 && right > 30.0,
        "连字墨迹横跨前两格：{ligature:?}"
    );
    assert_eq!(rest.len(), 1);
    assert!(rest[0].rect[0] >= 40.0);
}

#[test]
fn box_drawing_fills_whole_cells_so_lines_join_across_cells() {
    // 格宽 10.5 × DPR 2 = 21px，三格的格线在 0、21、42、63：几何字形按每格实际宽度画。
    let mut grid = text_grid(&[(1, "─"), (1, "─"), (1, "┐")]);
    let mut fixture = Fixture::new();
    let mut scene = Scene::default();
    let theme = theme();
    scene.update(
        &mut grid,
        &mut Inputs {
            theme: &theme,
            metrics: Metrics {
                cell_width: 10.5,
                ..METRICS
            },
            cursor: CursorLook::default(),
            atlas: &mut fixture.atlas,
            fonts: &mut fixture.fonts,
            rasterizer: &mut fixture.platform,
            overlay: &Overlay::default(),
        },
    );
    let rects: Vec<[f32; 4]> = scene.glyphs().iter().map(|glyph| glyph.rect).collect();
    assert_eq!(
        rects,
        [
            [0.0, 0.0, 21.0, 40.0],
            [21.0, 0.0, 21.0, 40.0],
            [42.0, 0.0, 21.0, 40.0]
        ]
    );
    assert!(fixture.platform.0.is_empty(), "几何字形不走平台光栅器");
}

#[test]
fn colour_glyphs_are_flagged_for_the_colour_page() {
    let mut grid = text_grid(&[(2, "彩"), (0, "")]);
    let mut fixture = Fixture::new();
    let mut scene = Scene::default();
    update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    assert_eq!(scene.glyphs()[0].flags, glyph_flags::COLOR);
}

#[test]
fn later_updates_only_touch_dirty_rows_and_changed_cursor() {
    let mut grid = grid();
    let mut fixture = Fixture::new();
    let mut scene = Scene::default();
    update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    let delta = Screen::new(3, 2)
        .cursor((1, 0, 0b011), 0)
        .line(1, &[(0, DEFAULT, DEFAULT, &[(1, "x"), (1, ""), (1, "")])]);
    delta.apply(&mut grid);
    let result = update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    assert!(!result.resized);
    assert!(result.glyphs);
    // 第 0 行不脏，光标与图层也没变，且未在亚行滚动：只上传第 1 行（3..6），字形区间只覆盖第 1 行（2..3）。
    assert_eq!(result.ranges, vec![3..6]);
    assert_eq!(result.glyph_ranges, vec![2..3]);
    assert!(!result.overlay_glyphs);

    // 网格、光标、图层均未变化：零实例区间、零字形区间、零图层字形重传。
    let idle = update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    assert_eq!(idle.ranges, Vec::<Range<usize>>::new());
    assert_eq!(idle.glyph_ranges, Vec::<Range<usize>>::new());
    assert!(!idle.glyphs, "无变化时不重传字形");
    assert!(!idle.overlay_glyphs, "无变化时不重传图层字形");

    // 仅失焦改变光标外形：只上传光标+图层槽，不重建字形。
    let unfocused = update(
        &mut scene,
        &mut grid,
        &mut fixture,
        CursorLook {
            focused: false,
            ..CursorLook::default()
        },
    );
    assert_eq!(unfocused.ranges, vec![6..6 + CURSOR_INSTANCES + LAYER]);
    assert!(!unfocused.glyphs);
}

#[test]
fn incremental_glyph_update_handles_length_changes_and_word_ligatures() {
    let mut grid = Grid::new(1, 1);
    Screen::new(6, 2)
        .cursor((0, 0, 0), 0)
        .line(
            0,
            &[(
                0,
                DEFAULT,
                DEFAULT,
                &[(1, "a"), (1, " "), (1, "-"), (1, ">"), (1, " "), (1, "b")],
            )],
        )
        .line(
            1,
            &[(
                0,
                DEFAULT,
                DEFAULT,
                &[(1, "x"), (1, "y"), (1, " "), (1, " "), (1, " "), (1, " ")],
            )],
        )
        .apply(&mut grid);
    let mut fixture = Fixture::new();
    let mut scene = Scene::default();
    update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    let row0_count = scene.glyphs().len() - 2;
    assert!(row0_count >= 3, "第 0 行含 a、-> 连字和 b");

    // 只改第 0 行使字形数变短，第 1 行的 x y 必须完整前移，且结果与整屏重建一致。
    Screen::new(6, 2)
        .cursor((0, 0, 0), 0)
        .line(
            0,
            &[(
                0,
                DEFAULT,
                DEFAULT,
                &[(1, "z"), (1, " "), (1, " "), (1, " "), (1, " "), (1, " ")],
            )],
        )
        .apply(&mut grid);
    let delta = update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    assert!(delta.glyphs);
    assert_eq!(delta.glyph_ranges, vec![0..3]);
    let incremental = scene.glyphs().to_vec();

    let mut fresh = Scene::default();
    grid.invalidate();
    update(&mut fresh, &mut grid, &mut fixture, CursorLook::default());
    assert_eq!(incremental, fresh.glyphs());
}

#[test]
fn cursor_styles_match_the_canvas_renderer_geometry() {
    let mut fixture = Fixture::new();
    let mut rects = |look| {
        let mut grid = grid();
        let mut scene = Scene::default();
        update(&mut scene, &mut grid, &mut fixture, look);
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
    let screen = Screen::new(1, 1)
        .cursor((0, 0, 0b010), 0)
        .line(0, &[(0, DEFAULT, DEFAULT, &[(1, "")])]);
    screen.apply(&mut grid);
    let mut fixture = Fixture::new();
    let mut scene = Scene::default();
    update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    assert!(
        scene.instances()[1..]
            .iter()
            .all(|instance| instance.flags == 0)
    );
}

#[test]
fn full_atlas_is_recycled_and_the_screen_rebuilt() {
    let mut grid = grid();
    // 上限只放得下一个宽字形的图集：装不下时回收重来，仍放不下的字形不画但不崩，网格的脏标记清掉。
    let mut fixture = Fixture::with_atlas(Atlas::new(40, 40));
    let mut scene = Scene::default();
    let result = update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    assert_eq!(result.ranges, vec![0..10 + LAYER]);
    assert!(!grid.needs_full());
    assert!(scene.glyphs().len() < 3);
}

/// 粗测（不进 CI）：240×70 满屏带色文字，整屏重建一次的耗时。`cargo test --release -- --ignored --nocapture bench`
#[test]
#[ignore]
fn bench_full_rebuild_240x70() {
    let line: Vec<(u8, String)> = (0..240)
        .map(|index| (1, ((b'!' + (index % 90) as u8) as char).to_string()))
        .collect();
    let cells: Vec<(u8, &str)> = line.iter().map(|(w, t)| (*w, t.as_str())).collect();
    let mut screen = Screen::new(240, 70).cursor((0, 0, 0), 0);
    for y in 0..70 {
        screen = screen.line(y, &[(0, &[1, 2], DEFAULT, &cells)]);
    }
    let mut grid = Grid::new(1, 1);
    screen.apply(&mut grid);
    let mut fixture = Fixture::new();
    let mut scene = Scene::default();
    update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    let begin = std::time::Instant::now();
    for _ in 0..50 {
        grid.invalidate();
        update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    }
    println!("整屏重建 {:?}/次", begin.elapsed() / 50);
}

#[test]
fn underline_styles_ride_on_the_instance_flags() {
    // 本地呈现路径的打包行带下划线样式（SIGO-288 留下）：单线只有 UNDERLINE 位，其余样式另编进 bit 8–10。
    let mut grid = Grid::new(1, 1);
    crate::packed::set_screen(
        &mut grid,
        &crate::packed::Screen {
            cols: 6,
            rows: 1,
            cursor_x: 0,
            cursor_y: 0,
            cursor_flags: 0,
            cursor_style: 0,
            modes: 0,
        },
    );
    let styles = [1u32, 2, 3, 4, 5, 0];
    let cells: Vec<u32> = styles
        .iter()
        .flat_map(|&style| {
            let underline = if style == 0 { 0 } else { 4 | (style << 13) };
            ['x' as u32, 0, 0, underline]
        })
        .collect();
    crate::packed::apply_packed_row(&mut grid, 0, &cells, &[0; 256]).unwrap();
    let mut fixture = Fixture::new();
    let mut scene = Scene::default();
    update(&mut scene, &mut grid, &mut fixture, CursorLook::default());
    let flags: Vec<u32> = scene.instances()[..6]
        .iter()
        .map(|cell| cell.flags)
        .collect();
    assert_eq!(
        flags,
        vec![
            flags::UNDERLINE,
            flags::UNDERLINE | flags::UNDERLINE_DOUBLE,
            flags::UNDERLINE | flags::UNDERLINE_CURLY,
            flags::UNDERLINE | flags::UNDERLINE_DOTTED,
            flags::UNDERLINE | flags::UNDERLINE_DASHED,
            0,
        ]
    );
}
