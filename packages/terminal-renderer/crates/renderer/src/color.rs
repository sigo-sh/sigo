//! 颜色解析：与渲染端镜像（`packages/terminal-host/src/mirror.ts`）和现有 CanvasRenderer 的规则一致。
//!
//! - 默认前景 → 主题前景；0–15 → 主题调色板；16–255 → xterm 色立方与灰阶；真彩色原样。
//! - 默认底色解析成 0,0,0，而 0,0,0 的底「不画」，露出主题底色（窗格表面）。显式的纯黑底同样露底——
//!   这是现有渲染器的行为（ghostty-web 把 0,0,0 当未设置），新渲染器先保持一致，改掉要另开票。
//! - 反显：底取前景，字取（解析后的）底色；暗淡：字的覆盖度减半。

use crate::grid::{Cell, Color, attrs};

/// 0xRRGGBB 拆开的颜色。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rgb(pub u8, pub u8, pub u8);

impl Rgb {
    pub const BLACK: Rgb = Rgb(0, 0, 0);

    pub fn from_u32(value: u32) -> Self {
        Rgb((value >> 16) as u8, (value >> 8) as u8, value as u8)
    }
}

/// 主题没给的槽位用 xterm 默认 16 色（与渲染端镜像 `mirror.ts` 的回退一致）。
const DEFAULT_PALETTE: [u32; 16] = [
    0x000000, 0xcd0000, 0x00cd00, 0xcdcd00, 0x0000ee, 0xcd00cd, 0x00cdcd, 0xe5e5e5, 0x7f7f7f,
    0xff0000, 0x00ff00, 0xffff00, 0x5c5cff, 0xff00ff, 0x00ffff, 0xffffff,
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Theme {
    pub foreground: Rgb,
    pub background: Rgb,
    pub cursor: Rgb,
    pub palette: [Rgb; 16],
}

impl Default for Theme {
    fn default() -> Self {
        Self {
            foreground: Rgb::from_u32(0xcccccc),
            background: Rgb::from_u32(0x1e1e1e),
            cursor: Rgb::from_u32(0xffffff),
            palette: DEFAULT_PALETTE.map(Rgb::from_u32),
        }
    }
}

fn cube_step(value: u8) -> u8 {
    if value == 0 { 0 } else { 55 + value * 40 }
}

/// 256 色的 16–255：6×6×6 色立方加 24 级灰（xterm 标准）。
fn extended(index: u8) -> Rgb {
    if index >= 232 {
        let level = 8 + (index - 232) * 10;
        return Rgb(level, level, level);
    }
    let cube = index - 16;
    Rgb(
        cube_step(cube / 36),
        cube_step((cube / 6) % 6),
        cube_step(cube % 6),
    )
}

impl Theme {
    fn resolve(&self, color: Color, fallback: Rgb) -> Rgb {
        match color {
            Color::Default => fallback,
            Color::Palette(index) if index < 16 => self.palette[usize::from(index)],
            Color::Palette(index) => extended(index),
            Color::Rgb(r, g, b) => Rgb(r, g, b),
        }
    }

    /// 一格实际画出来的颜色。
    pub fn paint(&self, cell: &Cell) -> Paint {
        let fg = self.resolve(cell.fg, self.foreground);
        let bg = self.resolve(cell.bg, Rgb::BLACK);
        let (background, text) = if cell.attrs & attrs::INVERSE != 0 {
            (fg, bg)
        } else {
            (bg, fg)
        };
        Paint {
            background: if background == Rgb::BLACK {
                self.background
            } else {
                background
            },
            text,
            coverage: if cell.attrs & attrs::FAINT != 0 {
                128
            } else {
                255
            },
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Paint {
    pub background: Rgb,
    pub text: Rgb,
    /// 字形覆盖度乘数（255 = 原样）。
    pub coverage: u8,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::grid::TextKey;

    fn cell(fg: Color, bg: Color, attrs: u8) -> Cell {
        Cell {
            text: TextKey(u32::from('a')),
            width: 1,
            attrs,
            fg,
            bg,
            ..Cell::BLANK
        }
    }

    fn theme() -> Theme {
        let mut theme = Theme {
            foreground: Rgb::from_u32(0xf0f0f0),
            background: Rgb::from_u32(0x101010),
            ..Theme::default()
        };
        theme.palette[1] = Rgb::from_u32(0xff0000);
        theme
    }

    #[test]
    fn resolves_default_palette_cube_gray_and_truecolor() {
        let theme = theme();
        let text = |fg| theme.paint(&cell(fg, Color::Default, 0)).text;
        assert_eq!(text(Color::Default), Rgb::from_u32(0xf0f0f0));
        assert_eq!(text(Color::Palette(1)), Rgb::from_u32(0xff0000));
        assert_eq!(text(Color::Palette(4)), Rgb::from_u32(0x0000ee));
        // xterm 256 色表的已知值。
        assert_eq!(text(Color::Palette(16)), Rgb::from_u32(0x000000));
        assert_eq!(text(Color::Palette(21)), Rgb::from_u32(0x0000ff));
        assert_eq!(text(Color::Palette(196)), Rgb::from_u32(0xff0000));
        assert_eq!(text(Color::Palette(173)), Rgb::from_u32(0xd7875f));
        assert_eq!(text(Color::Palette(231)), Rgb::from_u32(0xffffff));
        assert_eq!(text(Color::Palette(232)), Rgb::from_u32(0x080808));
        assert_eq!(text(Color::Palette(244)), Rgb::from_u32(0x808080));
        assert_eq!(text(Color::Rgb(1, 2, 3)), Rgb(1, 2, 3));
    }

    #[test]
    fn default_and_black_backgrounds_show_the_theme_surface() {
        let theme = theme();
        let surface = Rgb::from_u32(0x101010);
        assert_eq!(
            theme
                .paint(&cell(Color::Default, Color::Default, 0))
                .background,
            surface
        );
        assert_eq!(
            theme
                .paint(&cell(Color::Default, Color::Rgb(0, 0, 0), 0))
                .background,
            surface
        );
        assert_eq!(
            theme
                .paint(&cell(Color::Default, Color::Palette(1), 0))
                .background,
            Rgb(255, 0, 0)
        );
    }

    #[test]
    fn inverse_swaps_and_faint_halves_coverage() {
        let theme = theme();
        let inverse = theme.paint(&cell(Color::Palette(1), Color::Default, attrs::INVERSE));
        assert_eq!(inverse.background, Rgb(255, 0, 0));
        // 现有渲染器：默认底解析成黑，反显后字是黑色。
        assert_eq!(inverse.text, Rgb::BLACK);
        assert_eq!(
            theme
                .paint(&cell(Color::Default, Color::Default, attrs::FAINT))
                .coverage,
            128
        );
        assert_eq!(
            theme
                .paint(&cell(Color::Default, Color::Default, 0))
                .coverage,
            255
        );
    }
}
