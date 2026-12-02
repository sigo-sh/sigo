//! 字形图集（SIGO-184）：两页——单通道覆盖度（字体字形、几何字形）与预乘 RGBA（彩色 emoji）；货架式装箱，
//! 按需增长（边长翻倍到上限，GPU 侧把旧内容拷进新纹理），到了上限装不下就整页回收（清空后由场景按当前屏幕
//! 重新光栅，只留下还在用的字形）。
//!
//! 字形可以比格子大（斜体伸出、连字、宽字形）：槽位按位图实际大小分配，位置由 [`Entry`] 的偏移给出，
//! 场景按偏移摆放，不再按格子裁剪。

use rustc_hash::FxHashMap as HashMap;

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

/// 一张光栅好的位图。`left`/`top` 是左上角的位置：字体字形相对基线上的原点（`top` 向上为正），
/// 几何字形与平台字形相对格子左上角（都是 0）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bitmap {
    pub width: u16,
    pub height: u16,
    pub left: i16,
    pub top: i16,
    /// 预乘 RGBA；否则单通道覆盖度。
    pub color: bool,
    pub data: Vec<u8>,
}

/// 平台光栅器：画字体栈里没有的字素簇（wasm 上用浏览器字体栈画中日韩、彩色 emoji）。
/// 位图就是 `width × height`（一格或两格）大小，贴着格子左上角放；全透明返回 `None`。
pub trait Rasterizer {
    fn rasterize(
        &mut self,
        text: &str,
        style: GlyphStyle,
        width: u16,
        height: u16,
    ) -> Option<Bitmap>;
}

/// 图集里的字形是哪一个。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum GlyphKey {
    /// 字体栈里的字形（字体、字形号、合成粗 / 斜位）。
    Face {
        face: u16,
        glyph: u16,
        synthesis: u8,
    },
    /// 几何字形，按格子的设备像素尺寸画。
    Sprite { c: char, width: u16, height: u16 },
    /// 平台光栅器画的字素簇。
    Platform {
        text: TextKey,
        style: GlyphStyle,
        cells: u8,
    },
}

/// 图集里的一个字形。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Entry {
    pub slot: Slot,
    pub color: bool,
    pub left: i16,
    pub top: i16,
}

/// 待上传到 GPU 纹理的槽位。
pub struct Upload {
    pub color: bool,
    pub slot: Slot,
    pub data: Vec<u8>,
}

/// 图集到了上限还装不下：调用方 [`Atlas::reset`] 后整屏重建。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AtlasFull;

/// 一页：方形，货架式装箱。
#[derive(Clone, Copy, Debug)]
struct Page {
    size: u16,
    cursor_x: u16,
    cursor_y: u16,
    shelf: u16,
}

impl Page {
    fn new(size: u16) -> Self {
        Self {
            size,
            cursor_x: 0,
            cursor_y: 0,
            shelf: 0,
        }
    }

    /// 分一块；放不下时不改装箱状态（页翻倍后从同一位置接着装，旧货架右边新长出的空间也能用上）。
    fn allocate(&mut self, width: u16, height: u16) -> Option<Slot> {
        if width > self.size || height > self.size {
            return None;
        }
        let mut next = *self;
        if next.cursor_x + width > next.size {
            next.cursor_x = 0;
            next.cursor_y += next.shelf;
            next.shelf = 0;
        }
        if next.cursor_y + height > next.size {
            return None;
        }
        let slot = Slot {
            x: next.cursor_x,
            y: next.cursor_y,
            width,
            height,
        };
        next.cursor_x += width;
        next.shelf = next.shelf.max(height);
        *self = next;
        Some(slot)
    }
}

pub struct Atlas {
    /// [覆盖度页, 彩色页]。
    pages: [Page; 2],
    max_size: u16,
    /// `None` = 全透明（空格等），不占槽位。
    glyphs: HashMap<GlyphKey, Option<Entry>>,
    uploads: Vec<Upload>,
    /// 清空过几次：共用图集的窗格据此知道自己的格子引用了已作废的槽位（SIGO-286）。
    generation: u64,
}

impl Atlas {
    /// 清空次数（每次 [`Self::reset`] 加一）。
    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// 两页都从 `initial` 边长开始，按需翻倍到 `max_size`。
    pub fn new(initial: u16, max_size: u16) -> Self {
        let initial = initial.clamp(1, max_size.max(1));
        Self {
            pages: [Page::new(initial), Page::new(initial)],
            max_size: max_size.max(initial),
            glyphs: HashMap::default(),
            uploads: Vec::new(),
            generation: 0,
        }
    }

    /// 某一页当前的边长（GPU 侧据此建 / 扩纹理）。
    pub fn page_size(&self, color: bool) -> u16 {
        self.pages[usize::from(color)].size
    }

    /// 清空全部字形（换字体、字号、DPR，或装满之后回收）；页的边长保持，不缩小。
    pub fn reset(&mut self) {
        for page in &mut self.pages {
            *page = Page::new(page.size);
        }
        self.glyphs.clear();
        self.uploads.clear();
        self.generation += 1;
    }

    pub fn take_uploads(&mut self) -> Vec<Upload> {
        std::mem::take(&mut self.uploads)
    }

    /// 已经在图集里的字形：`Some(None)` 是已知全透明，`None` 是还没光栅过。
    pub fn get(&self, key: &GlyphKey) -> Option<Option<Entry>> {
        self.glyphs.get(key).copied()
    }

    /// 放进一个光栅好的字形（`None` 记成全透明），排队上传。页满了先翻倍，到上限还装不下返回 [`AtlasFull`]。
    pub fn insert(
        &mut self,
        key: GlyphKey,
        bitmap: Option<Bitmap>,
    ) -> Result<Option<Entry>, AtlasFull> {
        let Some(bitmap) = bitmap.filter(|bitmap| bitmap.width > 0 && bitmap.height > 0) else {
            self.glyphs.insert(key, None);
            return Ok(None);
        };
        let page = &mut self.pages[usize::from(bitmap.color)];
        let slot = loop {
            if let Some(slot) = page.allocate(bitmap.width, bitmap.height) {
                break slot;
            }
            if page.size >= self.max_size {
                return Err(AtlasFull);
            }
            page.size = page.size.saturating_mul(2).min(self.max_size);
        };
        let entry = Entry {
            slot,
            color: bitmap.color,
            left: bitmap.left,
            top: bitmap.top,
        };
        self.glyphs.insert(key, Some(entry));
        self.uploads.push(Upload {
            color: bitmap.color,
            slot,
            data: bitmap.data,
        });
        Ok(Some(entry))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sprite(c: char) -> GlyphKey {
        GlyphKey::Sprite {
            c,
            width: 8,
            height: 16,
        }
    }

    fn bitmap(width: u16, height: u16, color: bool) -> Option<Bitmap> {
        Some(Bitmap {
            width,
            height,
            left: 1,
            top: 12,
            color,
            data: vec![255; usize::from(width) * usize::from(height) * if color { 4 } else { 1 }],
        })
    }

    #[test]
    fn remembers_glyphs_and_blank_ones_without_taking_space() {
        let mut atlas = Atlas::new(64, 64);
        assert_eq!(atlas.get(&sprite('a')), None);
        let a = atlas.insert(sprite('a'), bitmap(8, 16, false)).unwrap();
        assert_eq!(atlas.get(&sprite('a')), Some(a));
        assert_eq!(atlas.insert(sprite(' '), None), Ok(None));
        assert_eq!(atlas.get(&sprite(' ')), Some(None));
        let b = atlas
            .insert(sprite('b'), bitmap(8, 16, false))
            .unwrap()
            .unwrap();
        assert_eq!(
            b.slot,
            Slot {
                x: 8,
                y: 0,
                width: 8,
                height: 16
            }
        );
        assert_eq!((b.left, b.top), (1, 12));
        assert_eq!(atlas.take_uploads().len(), 2);
        assert!(atlas.take_uploads().is_empty());
    }

    #[test]
    fn colour_glyphs_go_to_their_own_page() {
        let mut atlas = Atlas::new(32, 32);
        let mono = atlas
            .insert(sprite('a'), bitmap(8, 16, false))
            .unwrap()
            .unwrap();
        let emoji = atlas
            .insert(sprite('e'), bitmap(16, 16, true))
            .unwrap()
            .unwrap();
        assert!(!mono.color);
        assert!(emoji.color);
        // 两页各自从左上角装起。
        assert_eq!((emoji.slot.x, emoji.slot.y), (0, 0));
        let uploads = atlas.take_uploads();
        assert_eq!(uploads[1].data.len(), 16 * 16 * 4);
    }

    #[test]
    fn grows_by_doubling_and_keeps_existing_slots() {
        let mut atlas = Atlas::new(16, 64);
        let first = atlas.insert(sprite('a'), bitmap(16, 16, false)).unwrap();
        assert_eq!(atlas.page_size(false), 16);
        let second = atlas
            .insert(sprite('b'), bitmap(16, 16, false))
            .unwrap()
            .unwrap();
        assert_eq!(atlas.page_size(false), 32);
        assert_eq!(atlas.get(&sprite('a')), Some(first), "增长后旧槽位不动");
        assert_ne!(Some(second.slot), first.map(|entry| entry.slot));
        assert_eq!(atlas.page_size(true), 16, "彩色页不跟着长");
    }

    #[test]
    fn reports_full_at_the_size_limit_and_recovers_after_reset() {
        let mut atlas = Atlas::new(16, 32);
        for c in ['a', 'b', 'c', 'd'] {
            assert!(atlas.insert(sprite(c), bitmap(16, 16, false)).is_ok());
        }
        assert_eq!(
            atlas.insert(sprite('z'), bitmap(16, 16, false)),
            Err(AtlasFull)
        );
        // 比整页还大的位图永远放不下。
        assert_eq!(
            atlas.insert(sprite('y'), bitmap(40, 8, false)),
            Err(AtlasFull)
        );
        atlas.reset();
        assert_eq!(atlas.get(&sprite('a')), None, "回收后要重新光栅");
        assert_eq!(atlas.page_size(false), 32, "回收不缩页");
        assert!(atlas.insert(sprite('z'), bitmap(16, 16, false)).is_ok());
    }
}
