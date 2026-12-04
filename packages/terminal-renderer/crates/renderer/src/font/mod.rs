//! 字体栈（SIGO-184）：选字体、rustybuzz 整形、swash 光栅、几何字形。与平台无关（wasm 与原生共用）。
//!
//! - 内置字体：JetBrains Mono 常规 / 粗 / 斜 / 粗斜四个静态字重编进二进制（`fonts/`，OFL），两个浏览器、
//!   原生形态都一样，与随包的 Web 字体是同一个设计。
//! - 本机字体：调用方把字体文件字节交进来（wasm 形态由主线程经 `queryLocalFonts` 读取），按族名分组。
//! - 每个字符按下面的顺序找字体：几何字形（[`sprite`]）→ 主字体 → 本机回退族（Nerd Font 等）→ 内置字体
//!   → 交给平台光栅器（[`Resolved::Platform`]：wasm 上是浏览器字体栈，负责中日韩与彩色 emoji）。
//!   主字体是 CSS 字体族列表里第一个能用的：随包 / 通用族名用内置字体，读到了字节的本机族用本机字体，
//!   读不到字节的本机族（没有授权、WebKit 没有 `queryLocalFonts`）整段交给平台光栅器，不擅自换字体。
//! - 整形以一行里连续、同一字体同一样式的格子为一段，每个码点的 cluster 就是它的格子序号，连字与组合字符
//!   按格子定位（每个字形放在自己 cluster 那一格，加整形给的偏移，不累加 advance，格子不会被挤歪）。

pub mod sprite;

use rustc_hash::FxHashMap as HashMap;
use std::sync::Arc;

use swash::scale::image::Content;
use swash::scale::{Render, ScaleContext, Source, StrikeWith};
use swash::zeno::{Angle, Format, Transform};

const BUILTIN: [(&[u8], u8); 4] = [
    (include_bytes!("../../fonts/JetBrainsMono-Regular.ttf"), 0),
    (
        include_bytes!("../../fonts/JetBrainsMono-Bold.ttf"),
        Style::BOLD,
    ),
    (
        include_bytes!("../../fonts/JetBrainsMono-Italic.ttf"),
        Style::ITALIC,
    ),
    (
        include_bytes!("../../fonts/JetBrainsMono-BoldItalic.ttf"),
        Style::BOLD | Style::ITALIC,
    ),
];

/// 内置字体在 CSS 里可能叫的名字（小写）；通用族名也归内置字体。
const BUILTIN_NAMES: [&str; 8] = [
    "jetbrains mono",
    "jetbrains mono variable",
    "monospace",
    "ui-monospace",
    "sans-serif",
    "serif",
    "system-ui",
    "-apple-system",
];

/// 粗体 / 斜体位（与 [`crate::atlas::GlyphStyle`] 同值）。
pub struct Style;

impl Style {
    pub const BOLD: u8 = 1;
    pub const ITALIC: u8 = 2;
}

/// 字体文件不能用。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FontError(pub String);

impl std::fmt::Display for FontError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for FontError {}

/// 字体栈里的一个字体（下标）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct FaceId(pub u16);

/// 缺的字重或斜体用算法补：swash 加粗笔画、错切。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Synthesis {
    pub bold: bool,
    pub italic: bool,
}

/// 一个字符（字素簇）该由谁画。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Resolved {
    /// 几何字形，按格子尺寸画。
    Sprite(char),
    /// 字体栈里的字体（参与整形）。
    Face(FaceId, Synthesis),
    /// 字体栈里没有：交给平台光栅器。
    Platform,
}

/// 整形结果里的一个字形（相对整段起点）。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ShapedGlyph {
    /// 字形所在的格子（段内序号，即 cluster）。
    pub cell: u16,
    pub glyph: u16,
    /// 相对格子原点（基线上）的偏移，设备像素；y 向下为正。
    pub x: f32,
    pub y: f32,
}

/// 光栅出来的字形：`left`/`top` 是位图左上角相对原点（基线）的偏移，`top` 向上为正（swash 约定）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RasterGlyph {
    pub left: i32,
    pub top: i32,
    pub width: u16,
    pub height: u16,
    /// 彩色（预乘 RGBA，4 字节一像素）；否则单通道覆盖度。
    pub color: bool,
    pub data: Vec<u8>,
}

struct Face {
    /// rustybuzz 的字体借用 `bytes`；字段按声明顺序析构，它先于 `bytes` 释放。
    shaper: rustybuzz::Face<'static>,
    plans: HashMap<[u8; 4], rustybuzz::ShapePlan>,
    bytes: Arc<[u8]>,
    index: u32,
    family: Option<String>,
    style: u8,
    /// 可打印 ASCII 的 cmap 字形号（0 表示字体缺该字符）。
    ascii_glyphs: [u16; 128],
    /// 构造时已由 rustybuzz 实测验证：`[0-9]+` 与 `[` + `[0-9]+` + `]` 无 GSUB 替换且零偏移，可走 O(1) 快路径。
    digits_plain: bool,
}

impl Face {
    fn new(bytes: Arc<[u8]>, family: Option<String>, style: u8) -> Result<Self, FontError> {
        let index = 0;
        // SAFETY: `data` 指向 `bytes` 这块 Arc 分配，它与 `shaper` 存在同一个结构体里、不会被移动或改写；
        // `shaper` 声明在 `bytes` 之前，析构时先释放，借用不会悬空。
        let data: &'static [u8] =
            unsafe { std::slice::from_raw_parts(bytes.as_ptr(), bytes.len()) };
        let shaper = rustybuzz::Face::from_slice(data, index)
            .ok_or_else(|| FontError("不是可用的 TrueType / OpenType 字体".into()))?;
        let font = swash::FontRef::from_index(data, index as usize)
            .ok_or_else(|| FontError("swash 读不了这个字体".into()))?;
        let charmap = font.charmap();
        let mut ascii_glyphs = [0u16; 128];
        for code in 0x21u8..=0x7eu8 {
            ascii_glyphs[usize::from(code)] = charmap.map(char::from(code));
        }
        // 构造时一次性用 rustybuzz 核验 `[0123456789]` 是否无连字/偏移，保证刷屏行号快路径与完整整形逐像素一致。
        let digits_plain = Self::verify_plain(&shaper, &ascii_glyphs, "[0123456789]");
        Ok(Self {
            shaper,
            plans: HashMap::default(),
            bytes,
            index,
            family,
            style,
            ascii_glyphs,
            digits_plain,
        })
    }

    fn verify_plain(shaper: &rustybuzz::Face<'_>, ascii_glyphs: &[u16; 128], sample: &str) -> bool {
        let mut buffer = rustybuzz::UnicodeBuffer::new();
        for (i, c) in sample.chars().enumerate() {
            buffer.add(c, i as u32);
        }
        buffer.guess_segment_properties();
        buffer.set_direction(rustybuzz::Direction::LeftToRight);
        let output = rustybuzz::shape(shaper, &[], buffer);
        let infos = output.glyph_infos();
        let positions = output.glyph_positions();
        if infos.len() != sample.len() {
            return false;
        }
        sample
            .bytes()
            .enumerate()
            .zip(infos.iter().zip(positions))
            .all(|((i, byte), (info, pos))| {
                let expected = ascii_glyphs[usize::from(byte)];
                expected != 0
                    && info.cluster == i as u32
                    && info.glyph_id == u32::from(expected)
                    && pos.x_offset == 0
                    && pos.y_offset == 0
            })
    }

    fn swash(&self) -> swash::FontRef<'_> {
        // 构造时已校验过能读。
        swash::FontRef::from_index(&self.bytes, self.index as usize)
            .unwrap_or_else(|| unreachable!("字体在构造时校验过"))
    }

    fn has(&self, c: char) -> bool {
        self.swash().charmap().map(c) != 0
    }

    fn units_per_em(&self) -> f32 {
        self.shaper.units_per_em() as f32
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Primary {
    Builtin,
    Local,
    Platform,
}

/// 整形缓存的键：段内的 (字符, 格子) 序列的哈希；命中后再逐个比对，防哈希碰撞。
struct ShapeEntry {
    face: FaceId,
    text: Box<[(char, u16)]>,
    glyphs: Vec<ShapedGlyph>,
}

/// 整形缓存的上限（段数）；超过就整个清掉（换屏、长时间滚动后命中率才会掉下来）。
const SHAPE_CACHE_LIMIT: usize = 8192;

pub struct FontStack {
    faces: Vec<Face>,
    /// 内置字体之后的本机字体从这里开始。
    builtin_count: usize,
    families: Vec<String>,
    primary: Primary,
    /// 主字体是本机族时的族名（小写）。
    primary_family: Option<String>,
    /// 像素字号（CSS 字号 × DPR）。
    size: f32,
    resolved: HashMap<(char, u8), Resolved>,
    /// ASCII 的解析结果直接查表（每帧每格都要问一次，比哈希表快）。
    ascii: [[Option<Resolved>; 128]; 4],
    shaped: HashMap<u64, ShapeEntry>,
    scale: ScaleContext,
    buffer: Option<rustybuzz::UnicodeBuffer>,
}

impl Default for FontStack {
    fn default() -> Self {
        Self::new()
    }
}

impl FontStack {
    pub fn new() -> Self {
        let faces = BUILTIN
            .iter()
            .map(|(bytes, style)| {
                Face::new(Arc::from(*bytes), None, *style)
                    .unwrap_or_else(|error| unreachable!("内置字体坏了：{error}"))
            })
            .collect::<Vec<_>>();
        Self {
            builtin_count: faces.len(),
            faces,
            families: vec!["jetbrains mono".into()],
            primary: Primary::Builtin,
            primary_family: None,
            size: 16.0,
            resolved: HashMap::default(),
            ascii: [[None; 128]; 4],
            shaped: HashMap::default(),
            scale: ScaleContext::new(),
            buffer: None,
        }
    }

    /// 像素字号（CSS 字号 × DPR）。变了要清图集。
    pub fn set_size(&mut self, size: f32) {
        if size != self.size && size.is_finite() && size > 0.0 {
            self.size = size;
            self.shaped.clear();
        }
    }

    pub fn size(&self) -> f32 {
        self.size
    }

    /// CSS 字体族列表（逗号分隔，可带引号）：决定主字体。
    pub fn set_families(&mut self, list: &str) {
        self.families = parse_families(list);
        self.choose_primary();
    }

    /// 登记一个本机字体文件。`family` 是族名，`style` 是 [`Style`] 位。登记后重新选主字体。
    pub fn add_face(
        &mut self,
        bytes: Vec<u8>,
        family: &str,
        style: u8,
    ) -> Result<FaceId, FontError> {
        self.add_shared_face(Arc::from(bytes), family, style)
    }

    /// 同 [`FontStack::add_face`]，字节由调用方共享（一个 Worker 里多个窗格各有一份字体栈，本机字体文件只存一份，SIGO-187）。
    pub fn add_shared_face(
        &mut self,
        bytes: Arc<[u8]>,
        family: &str,
        style: u8,
    ) -> Result<FaceId, FontError> {
        let family = family.trim().to_lowercase();
        if family.is_empty() {
            return Err(FontError("字体族名为空".into()));
        }
        let face = Face::new(bytes, Some(family), style & (Style::BOLD | Style::ITALIC))?;
        let id = FaceId(u16::try_from(self.faces.len()).map_err(|_| FontError("字体太多".into()))?);
        self.faces.push(face);
        self.choose_primary();
        Ok(id)
    }

    /// 去掉全部本机字体（换字体设置时由调用方重新登记）。
    pub fn clear_local(&mut self) {
        self.faces.truncate(self.builtin_count);
        self.choose_primary();
    }

    fn has_local_family(&self, name: &str) -> bool {
        self.faces[self.builtin_count..]
            .iter()
            .any(|face| face.family.as_deref() == Some(name))
    }

    fn choose_primary(&mut self) {
        // 只看列表里的第一个族：它是用户选的字体（随包 / 通用族名即内置字体）；读得到字节就用它，读不到
        // （没授权、WebKit 没有 queryLocalFonts）交给平台光栅器画，保持用户选的字体。
        let primary = match self.families.first() {
            Some(name) if self.has_local_family(name) => (Primary::Local, Some(name.clone())),
            Some(name) if !BUILTIN_NAMES.contains(&name.as_str()) => (Primary::Platform, None),
            _ => (Primary::Builtin, None),
        };
        (self.primary, self.primary_family) = primary;
        self.resolved.clear();
        self.ascii = [[None; 128]; 4];
        self.shaped.clear();
    }

    /// 在一组字体里按样式挑：先找样式完全一致的，没有就用常规体补出缺的粗 / 斜。
    fn pick(&self, family: Option<&str>, style: u8, c: char) -> Option<(FaceId, Synthesis)> {
        let candidates = || {
            self.faces
                .iter()
                .enumerate()
                .filter(move |(index, face)| match family {
                    None => *index < self.builtin_count,
                    Some(name) => {
                        *index >= self.builtin_count && face.family.as_deref() == Some(name)
                    }
                })
        };
        let exact = candidates().find(|(_, face)| face.style == style && face.has(c));
        let (index, face) = exact
            .or_else(|| {
                candidates().find(|(_, face)| face.style & style == face.style && face.has(c))
            })
            .or_else(|| candidates().find(|(_, face)| face.has(c)))?;
        let synthesis = Synthesis {
            bold: style & Style::BOLD != 0 && face.style & Style::BOLD == 0,
            italic: style & Style::ITALIC != 0 && face.style & Style::ITALIC == 0,
        };
        Some((FaceId(index as u16), synthesis))
    }

    /// 这个字素簇（首字符 `c`，全文 `text`）由谁画。结果按 (首字符, 样式) 缓存，多码点字素簇不缓存。
    pub fn resolve(&mut self, text: &str, style: u8) -> Resolved {
        let mut chars = text.chars();
        let Some(first) = chars.next() else {
            return Resolved::Platform;
        };
        let single = chars.next().is_none();
        let style = style & (Style::BOLD | Style::ITALIC);
        if single && first.is_ascii() {
            let slot = &mut self.ascii[usize::from(style)][first as usize];
            if let Some(found) = *slot {
                return found;
            }
        } else if single && let Some(found) = self.resolved.get(&(first, style)) {
            return *found;
        }
        let found = self.resolve_uncached(text, first, style);
        if single && first.is_ascii() {
            self.ascii[usize::from(style)][first as usize] = Some(found);
        } else if single {
            self.resolved.insert((first, style), found);
        }
        found
    }

    fn resolve_uncached(&self, text: &str, first: char, style: u8) -> Resolved {
        if sprite::is_sprite(first) {
            return Resolved::Sprite(first);
        }
        // 多码点字素簇（emoji 序列、组合字符）要求字体有其中每个非控制码点，否则交给平台。
        let covers = |id: FaceId| {
            let face = &self.faces[usize::from(id.0)];
            text.chars()
                .filter(|c| !matches!(c, '\u{200d}' | '\u{fe0e}' | '\u{fe0f}'))
                .all(|c| face.has(c))
        };
        // 要彩色呈现的 emoji（带 VS16）不用文字字体。
        if text.contains('\u{fe0f}') {
            return Resolved::Platform;
        }
        let mut order: Vec<Option<&str>> = Vec::new();
        match self.primary {
            Primary::Platform => return Resolved::Platform,
            Primary::Local => order.push(self.primary_family.as_deref()),
            Primary::Builtin => {}
        }
        // 本机回退族：主字体之外登记进来的族（Nerd Font 等），按登记顺序。
        let mut seen: Vec<&str> = Vec::new();
        for face in &self.faces[self.builtin_count..] {
            if let Some(name) = face.family.as_deref()
                && Some(name) != self.primary_family.as_deref()
                && !seen.contains(&name)
            {
                seen.push(name);
            }
        }
        if self.primary == Primary::Builtin {
            order.push(None);
            order.extend(seen.iter().map(|name| Some(*name)));
        } else {
            order.extend(seen.iter().map(|name| Some(*name)));
            order.push(None);
        }
        for family in order {
            if let Some((id, synthesis)) = self.pick(family, style, first)
                && covers(id)
            {
                return Resolved::Face(id, synthesis);
            }
        }
        Resolved::Platform
    }

    /// 整形一段：`cells` 是 (字符, 段内格子序号)，同一格的多个码点（组合字符）给同一个序号。
    pub fn shape(&mut self, face: FaceId, cells: &[(char, u16)]) -> &[ShapedGlyph] {
        let key = shape_hash(face, cells);
        let hit = self
            .shaped
            .get(&key)
            .is_some_and(|entry| entry.face == face && *entry.text == *cells);
        if !hit {
            if self.shaped.len() >= SHAPE_CACHE_LIMIT {
                self.shaped.clear();
            }
            let glyphs = self.shape_uncached(face, cells);
            self.shaped.insert(
                key,
                ShapeEntry {
                    face,
                    text: cells.into(),
                    glyphs,
                },
            );
        }
        self.shaped.get(&key).map_or(&[], |entry| &entry.glyphs)
    }

    /// 整形一段并写入调用方复用的 `out` 缓冲，避免热路径上每段 `.to_vec()` 分配。
    /// 纯数字（含 `[0123456]` 这类带方括号行号）在字体经校验无连字/偏移时直接 O(1) 查表，
    /// 避免刷屏行号反复触发 rustybuzz 与抖动整形缓存。
    pub fn shape_into(&mut self, face: FaceId, cells: &[(char, u16)], out: &mut Vec<ShapedGlyph>) {
        out.clear();
        if self.try_shape_digits(face, cells, out) {
            return;
        }
        out.extend_from_slice(self.shape(face, cells));
    }

    fn try_shape_digits(
        &self,
        id: FaceId,
        cells: &[(char, u16)],
        out: &mut Vec<ShapedGlyph>,
    ) -> bool {
        let face = &self.faces[usize::from(id.0)];
        if !face.digits_plain || cells.is_empty() {
            return false;
        }
        let inner = match (cells.first(), cells.last()) {
            (Some(('[', _)), Some((']', _))) if cells.len() >= 3 => &cells[1..cells.len() - 1],
            _ => cells,
        };
        if !inner.iter().all(|(c, _)| c.is_ascii_digit()) {
            return false;
        }
        out.reserve(cells.len());
        for &(c, cell) in cells {
            let glyph = face.ascii_glyphs[c as usize];
            if glyph == 0 {
                out.clear();
                return false;
            }
            out.push(ShapedGlyph {
                cell,
                glyph,
                x: 0.0,
                y: 0.0,
            });
        }
        true
    }

    fn shape_uncached(&mut self, id: FaceId, cells: &[(char, u16)]) -> Vec<ShapedGlyph> {
        let mut buffer = self.buffer.take().unwrap_or_default();
        for (c, cell) in cells {
            buffer.add(*c, u32::from(*cell));
        }
        buffer.guess_segment_properties();
        // 终端不做双向排版：一律从左到右。
        buffer.set_direction(rustybuzz::Direction::LeftToRight);
        let script = buffer.script();
        let face = &mut self.faces[usize::from(id.0)];
        let tag = script.tag().to_bytes();
        let plan = face.plans.entry(tag).or_insert_with(|| {
            rustybuzz::ShapePlan::new(
                &face.shaper,
                rustybuzz::Direction::LeftToRight,
                Some(script),
                None,
                &[],
            )
        });
        let output = rustybuzz::shape_with_plan(&face.shaper, plan, buffer);
        let scale = self.size / face.units_per_em();
        let glyphs = output
            .glyph_infos()
            .iter()
            .zip(output.glyph_positions())
            .map(|(info, position)| ShapedGlyph {
                cell: u16::try_from(info.cluster).unwrap_or(u16::MAX),
                glyph: u16::try_from(info.glyph_id).unwrap_or(0),
                x: position.x_offset as f32 * scale,
                y: -(position.y_offset as f32) * scale,
            })
            .collect();
        self.buffer = Some(output.clear());
        glyphs
    }

    /// 字体里这个字符的字形号（测试与诊断用）。
    pub fn glyph_id(&self, face: FaceId, c: char) -> u16 {
        self.faces[usize::from(face.0)].swash().charmap().map(c)
    }

    /// 用 swash 光栅一个字形：彩色字形（COLR、sbix/CBDT 位图）出预乘 RGBA，其余出灰阶覆盖度。空字形返回 `None`。
    pub fn rasterize(
        &mut self,
        face: FaceId,
        glyph: u16,
        synthesis: Synthesis,
    ) -> Option<RasterGlyph> {
        let face = &self.faces[usize::from(face.0)];
        let font = face.swash();
        let mut scaler = self.scale.builder(font).size(self.size).hint(false).build();
        let sources = [
            Source::ColorOutline(0),
            Source::ColorBitmap(StrikeWith::BestFit),
            Source::Outline,
        ];
        let mut render = Render::new(&sources);
        render.format(Format::Alpha);
        if synthesis.bold {
            // 与浏览器合成粗体相近：笔画两侧各加约 1/24 em。
            render.embolden((self.size / 24.0).max(0.5));
        }
        if synthesis.italic {
            render.transform(Some(Transform::skew(
                Angle::from_degrees(14.0),
                Angle::ZERO,
            )));
        }
        let image = render.render(&mut scaler, glyph)?;
        let placement = image.placement;
        if placement.width == 0 || placement.height == 0 {
            return None;
        }
        let color = matches!(image.content, Content::Color);
        let mut data = image.data;
        match image.content {
            Content::Color => premultiply(&mut data),
            Content::SubpixelMask => {
                data = data
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .map(|pixel| pixel[1])
                    .collect();
            }
            Content::Mask => {}
        }
        if !color && data.iter().all(|alpha| *alpha == 0) {
            return None;
        }
        Some(RasterGlyph {
            left: placement.left,
            top: placement.top,
            width: u16::try_from(placement.width).ok()?,
            height: u16::try_from(placement.height).ok()?,
            color,
            data,
        })
    }
}

/// 未预乘的 RGBA 就地换成预乘（着色器按预乘 alpha 混合）。
pub fn premultiply(rgba: &mut [u8]) {
    for pixel in rgba.as_chunks_mut::<4>().0 {
        let alpha = u16::from(pixel[3]);
        for channel in &mut pixel[..3] {
            *channel = ((u16::from(*channel) * alpha + 127) / 255) as u8;
        }
    }
}

/// CSS 字体族列表拆成小写族名。
pub fn parse_families(list: &str) -> Vec<String> {
    list.split(',')
        .map(|name| name.trim().trim_matches(['"', '\'']).trim().to_lowercase())
        .filter(|name| !name.is_empty())
        .collect()
}

/// FNV-1a，够快、没有分配（整形缓存每帧都要算）。
fn shape_hash(face: FaceId, cells: &[(char, u16)]) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325u64 ^ u64::from(face.0);
    for (c, cell) in cells {
        for byte in (u32::from(*c) | u32::from(*cell) << 21).to_le_bytes() {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
    }
    hash
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
