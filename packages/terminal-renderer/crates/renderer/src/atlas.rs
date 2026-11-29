//! 字形图集：按需光栅、货架式装箱、单通道覆盖度（字色在着色器里上）。
//!
//! 光栅交给 [`Rasterizer`]：wasm 形态用 Worker 里的 OffscreenCanvas 2D（`web.rs`），与现有 CanvasRenderer
//! 同一套浏览器字体栈，字形逐像素一致；完整的 Rust 字体栈（rustybuzz + swash）由 SIGO-184 换上。
//! 每个槽位就是一格（宽字符两格）的设备像素大小，字形按现有渲染器的基线画在槽内；越出格子的部分被裁掉。

use std::collections::HashMap;

use crate::grid::TextKey;

/// 粗体 / 斜体。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct GlyphStyle(pub u8);

impl GlyphStyle {
    pub const BOLD: u8 = 1;
    pub const ITALIC: u8 = 2;

    pub fn bold(self) -> bool {
        self.0 & Self::BOLD != 0
    }

    pub fn italic(self) -> bool {
        self.0 & Self::ITALIC != 0
    }
}

/// 图集里的一块（设备像素）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Slot {
    pub x: u16,
    pub y: u16,
    pub width: u16,
    pub height: u16,
}

/// 光栅一个字素簇：返回 `width × height` 的覆盖度（0–255，行优先）。
pub trait Rasterizer {
    fn rasterize(&mut self, text: &str, style: GlyphStyle, width: u16, height: u16) -> Vec<u8>;
}

/// 待上传到 GPU 纹理的槽位。
pub struct Upload {
    pub slot: Slot,
    pub coverage: Vec<u8>,
}

/// 图集满了：调用方清空图集并整屏重建。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AtlasFull;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Key {
    text: TextKey,
    style: GlyphStyle,
    cells: u8,
}

pub struct Atlas {
    size: u16,
    cell_width: u16,
    cell_height: u16,
    cursor_x: u16,
    cursor_y: u16,
    shelf: u16,
    /// `None` = 光栅出来全透明（空格等），不占槽位。
    glyphs: HashMap<Key, Option<Slot>>,
    uploads: Vec<Upload>,
}

impl Atlas {
    /// `size` 是方形纹理边长；`cell_width`/`cell_height` 是一格的设备像素。
    pub fn new(size: u16, cell_width: u16, cell_height: u16) -> Self {
        Self {
            size,
            cell_width: cell_width.max(1),
            cell_height: cell_height.max(1),
            cursor_x: 0,
            cursor_y: 0,
            shelf: 0,
            glyphs: HashMap::new(),
            uploads: Vec::new(),
        }
    }

    pub fn size(&self) -> u16 {
        self.size
    }

    /// 清空（换字体、换字号、换 DPR，或装满之后）。
    pub fn reset(&mut self, cell_width: u16, cell_height: u16) {
        *self = Self::new(self.size, cell_width, cell_height);
    }

    pub fn take_uploads(&mut self) -> Vec<Upload> {
        std::mem::take(&mut self.uploads)
    }

    fn allocate(&mut self, width: u16, height: u16) -> Result<Slot, AtlasFull> {
        if width > self.size || height > self.size {
            return Err(AtlasFull);
        }
        if self.cursor_x + width > self.size {
            self.cursor_x = 0;
            self.cursor_y += self.shelf;
            self.shelf = 0;
        }
        if self.cursor_y + height > self.size {
            return Err(AtlasFull);
        }
        let slot = Slot {
            x: self.cursor_x,
            y: self.cursor_y,
            width,
            height,
        };
        self.cursor_x += width;
        self.shelf = self.shelf.max(height);
        Ok(slot)
    }

    /// 取一个字形的槽位，没有就光栅并排队上传。
    pub fn glyph(
        &mut self,
        text_key: TextKey,
        text: &str,
        style: GlyphStyle,
        cells: u8,
        rasterizer: &mut dyn Rasterizer,
    ) -> Result<Option<Slot>, AtlasFull> {
        let key = Key {
            text: text_key,
            style,
            cells: cells.max(1),
        };
        if let Some(slot) = self.glyphs.get(&key) {
            return Ok(*slot);
        }
        let width = self.cell_width.saturating_mul(u16::from(key.cells));
        let height = self.cell_height;
        let coverage = rasterizer.rasterize(text, style, width, height);
        if coverage.iter().all(|alpha| *alpha == 0) {
            self.glyphs.insert(key, None);
            return Ok(None);
        }
        let slot = self.allocate(width, height)?;
        self.glyphs.insert(key, Some(slot));
        self.uploads.push(Upload { slot, coverage });
        Ok(Some(slot))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 测试光栅器：记下被光栅的文字；空格返回全透明，其余每格不透明。
    #[derive(Default)]
    struct Recording(Vec<String>);

    impl Rasterizer for Recording {
        fn rasterize(&mut self, text: &str, _: GlyphStyle, width: u16, height: u16) -> Vec<u8> {
            self.0.push(text.to_owned());
            let alpha = if text.trim().is_empty() { 0 } else { 255 };
            vec![alpha; usize::from(width) * usize::from(height)]
        }
    }

    #[test]
    fn rasterizes_each_glyph_once_and_skips_blank_ones() {
        let mut atlas = Atlas::new(64, 8, 16);
        let mut raster = Recording::default();
        let a = TextKey(u32::from('a'));
        let first = atlas.glyph(a, "a", GlyphStyle(0), 1, &mut raster).unwrap();
        let again = atlas.glyph(a, "a", GlyphStyle(0), 1, &mut raster).unwrap();
        let bold = atlas
            .glyph(a, "a", GlyphStyle(GlyphStyle::BOLD), 1, &mut raster)
            .unwrap();
        let space = atlas
            .glyph(TextKey(32), " ", GlyphStyle(0), 1, &mut raster)
            .unwrap();
        let wide = atlas
            .glyph(
                TextKey(u32::from('中')),
                "中",
                GlyphStyle(0),
                2,
                &mut raster,
            )
            .unwrap();
        assert_eq!(
            first,
            Some(Slot {
                x: 0,
                y: 0,
                width: 8,
                height: 16
            })
        );
        assert_eq!(again, first);
        assert_eq!(
            bold,
            Some(Slot {
                x: 8,
                y: 0,
                width: 8,
                height: 16
            })
        );
        assert_eq!(space, None);
        assert_eq!(
            wide,
            Some(Slot {
                x: 16,
                y: 0,
                width: 16,
                height: 16
            })
        );
        assert_eq!(raster.0, ["a", "a", " ", "中"]);
        assert_eq!(atlas.take_uploads().len(), 3);
        assert!(atlas.take_uploads().is_empty());
    }

    #[test]
    fn wraps_to_the_next_shelf_and_reports_full() {
        let mut atlas = Atlas::new(32, 8, 16);
        let mut raster = Recording::default();
        let slots: Vec<_> = ('a'..='h')
            .map(|c| {
                atlas.glyph(
                    TextKey(u32::from(c)),
                    &c.to_string(),
                    GlyphStyle(0),
                    1,
                    &mut raster,
                )
            })
            .collect();
        assert_eq!(
            slots[4],
            Ok(Some(Slot {
                x: 0,
                y: 16,
                width: 8,
                height: 16
            }))
        );
        assert!(slots.iter().all(Result::is_ok));
        assert_eq!(
            atlas.glyph(TextKey(u32::from('z')), "z", GlyphStyle(0), 1, &mut raster),
            Err(AtlasFull)
        );
        atlas.reset(8, 16);
        assert!(
            atlas
                .glyph(TextKey(u32::from('z')), "z", GlyphStyle(0), 1, &mut raster)
                .is_ok()
        );
    }
}
