//! 字形实例（SIGO-184）：一行格子经字体栈换成要画的字形，每个字形一个实例（矩形 + 图集槽位 + 颜色）。
//!
//! 一行里连续、由同一字体同一样式画的格子合成一段交给 rustybuzz 整形（连字、组合字符）；几何字形按格线
//! 取整后的格子尺寸画；字体栈里没有的字素簇交给平台光栅器，贴着格子左上角放。字形位置都取整到设备像素
//! （图集按整数纹素取样，不做亚像素定位）。

use bytemuck::{Pod, Zeroable};

use crate::atlas::{Atlas, AtlasFull, Bitmap, Entry, GlyphKey, GlyphStyle};
use crate::color::Paint;
use crate::font::{FaceId, Resolved, Synthesis};
use crate::grid::{Grid, TextRef, attrs};
use crate::scene::{Inputs, pack};

/// 字形实例标志位（`glyph.wgsl` 里同名常量）。
pub mod glyph_flags {
    /// 槽位在彩色页（预乘 RGBA），否则在覆盖度页。
    pub const COLOR: u32 = 1;
}

/// 一个字形实例：矩形（设备像素 x, y, w, h，可越出格子）、图集槽位（x|y<<16, w|h<<16）、颜色
/// （覆盖度字形的字色，alpha 是覆盖度乘数；彩色字形只用 alpha）、标志。
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Pod, Zeroable)]
pub struct GlyphInstance {
    pub rect: [f32; 4],
    pub slot: [u32; 2],
    pub color: u32,
    pub flags: u32,
}

/// 正在攒的一段：同一字体同一样式的连续格子。
struct Run {
    face: FaceId,
    synthesis: Synthesis,
    start: usize,
    chars: Vec<(char, u16)>,
}

/// 重建第 `y` 行的字形实例（写进 `out`，先清空）。图集到了上限返回 [`AtlasFull`]，这一行可能缺字形。
pub fn build_row(
    grid: &Grid,
    y: u16,
    inputs: &mut Inputs<'_>,
    out: &mut Vec<GlyphInstance>,
) -> Result<(), AtlasFull> {
    out.clear();
    let row = grid.row(y);
    let paints: Vec<Paint> = row.iter().map(|cell| inputs.theme.paint(cell)).collect();
    let metrics = inputs.metrics;
    let top = metrics.row_edge(usize::from(y));
    let bottom = metrics.row_edge(usize::from(y) + 1);
    let baseline =
        (f32::from(y) * metrics.cell_height * metrics.dpr + metrics.baseline * metrics.dpr).round();
    let mut failed = Ok(());
    let mut run: Option<Run> = None;
    let mut buffer = [0u8; 4];
    for (x, cell) in row.iter().enumerate() {
        if cell.width == 0 {
            continue;
        }
        let text = if cell.attrs & attrs::INVISIBLE != 0 {
            None
        } else {
            match grid.text(cell.text) {
                TextRef::Blank | TextRef::Char(' ') => None,
                TextRef::Char(c) => Some(&*c.encode_utf8(&mut buffer)),
                TextRef::Cluster(text) => Some(text),
            }
        };
        let Some(text) = text else {
            // 空格留在段里当上下文（连字不跨空格，但组合规则要看到它），本身不出字形。
            if let Some(current) = run.as_mut() {
                current.chars.push((' ', (x - current.start) as u16));
            }
            continue;
        };
        let style = GlyphStyle(
            (u8::from(cell.attrs & attrs::BOLD != 0) * GlyphStyle::BOLD)
                | (u8::from(cell.attrs & attrs::ITALIC != 0) * GlyphStyle::ITALIC),
        );
        let resolved = inputs.fonts.resolve(text, style.0);
        if let Resolved::Face(face, synthesis) = resolved {
            if run
                .as_ref()
                .is_some_and(|current| current.face != face || current.synthesis != synthesis)
                && let Some(done) = run.take()
                && let Err(full) = flush(done, baseline, &paints, inputs, out)
            {
                failed = Err(full);
            }
            let current = run.get_or_insert_with(|| Run {
                face,
                synthesis,
                start: x,
                chars: Vec::new(),
            });
            let cell_index = (x - current.start) as u16;
            current.chars.extend(text.chars().map(|c| (c, cell_index)));
            continue;
        }
        if let Some(done) = run.take()
            && let Err(full) = flush(done, baseline, &paints, inputs, out)
        {
            failed = Err(full);
        }
        let left = metrics.column_edge(x);
        let right = metrics.column_edge(x + usize::from(cell.width));
        let width = u16::try_from(right - left).unwrap_or(1).max(1);
        let height = u16::try_from(bottom - top).unwrap_or(1).max(1);
        let placed = match resolved {
            Resolved::Sprite(c) => {
                let key = GlyphKey::Sprite { c, width, height };
                lookup(inputs.atlas, key, || {
                    crate::font::sprite::draw(c, width, height).map(|data| Bitmap {
                        width,
                        height,
                        left: 0,
                        top: 0,
                        color: false,
                        data,
                    })
                })
            }
            _ => {
                let key = GlyphKey::Platform {
                    text: cell.text,
                    style,
                    cells: cell.width,
                };
                // 多给一格宽：浏览器字体里的 emoji、符号常比格子宽（如 ❤️ 只占一格），越出的部分照画，
                // 光栅完再裁掉右边全透明的列，不多占图集。
                let extra = metrics.column_edge(x + usize::from(cell.width) + 1) - right;
                let slot_width = width.saturating_add(u16::try_from(extra).unwrap_or(0));
                let rasterizer = &mut *inputs.rasterizer;
                lookup(inputs.atlas, key, || {
                    rasterizer
                        .rasterize(text, style, slot_width, height)
                        .map(trim_right)
                })
            }
        };
        match placed {
            Ok(Some(entry)) => out.push(instance(&entry, left, top, paints[x])),
            Ok(None) => {}
            Err(full) => failed = Err(full),
        }
    }
    if let Some(done) = run.take()
        && let Err(full) = flush(done, baseline, &paints, inputs, out)
    {
        failed = Err(full);
    }
    failed
}

/// 裁掉位图右边全透明的列（至少留一列）。
fn trim_right(bitmap: Bitmap) -> Bitmap {
    let channels = if bitmap.color { 4 } else { 1 };
    let (width, height) = (usize::from(bitmap.width), usize::from(bitmap.height));
    let stride = width * channels;
    let alpha = |x: usize, y: usize| bitmap.data[y * stride + x * channels + channels - 1];
    let used = (0..width)
        .rev()
        .find(|x| (0..height).any(|y| alpha(*x, y) != 0))
        .map_or(1, |x| x + 1);
    if used == width {
        return bitmap;
    }
    let mut data = Vec::with_capacity(used * channels * height);
    for row in bitmap.data.chunks_exact(stride) {
        data.extend_from_slice(&row[..used * channels]);
    }
    Bitmap {
        width: used as u16,
        data,
        ..bitmap
    }
}

fn lookup(
    atlas: &mut Atlas,
    key: GlyphKey,
    rasterize: impl FnOnce() -> Option<Bitmap>,
) -> Result<Option<Entry>, AtlasFull> {
    match atlas.get(&key) {
        Some(found) => Ok(found),
        None => atlas.insert(key, rasterize()),
    }
}

fn instance(entry: &Entry, x: i32, y: i32, paint: Paint) -> GlyphInstance {
    let slot = entry.slot;
    GlyphInstance {
        rect: [
            x as f32,
            y as f32,
            f32::from(slot.width),
            f32::from(slot.height),
        ],
        slot: [
            u32::from(slot.x) | u32::from(slot.y) << 16,
            u32::from(slot.width) | u32::from(slot.height) << 16,
        ],
        color: pack(paint.text, paint.coverage),
        flags: if entry.color { glyph_flags::COLOR } else { 0 },
    }
}

/// 整形一段并摆放字形：每个字形放在自己 cluster 那一格的原点（格线 + 基线），加整形偏移与位图偏移。
fn flush(
    run: Run,
    baseline: f32,
    paints: &[Paint],
    inputs: &mut Inputs<'_>,
    out: &mut Vec<GlyphInstance>,
) -> Result<(), AtlasFull> {
    let shaped = inputs.fonts.shape(run.face, &run.chars).to_vec();
    let mut failed = Ok(());
    for glyph in shaped {
        let x = run.start + usize::from(glyph.cell);
        let Some(paint) = paints.get(x) else {
            continue;
        };
        let key = GlyphKey::Face {
            face: run.face.0,
            glyph: glyph.glyph,
            synthesis: u8::from(run.synthesis.bold) | u8::from(run.synthesis.italic) << 1,
        };
        let fonts = &mut *inputs.fonts;
        let entry = lookup(inputs.atlas, key, || {
            fonts
                .rasterize(run.face, glyph.glyph, run.synthesis)
                .and_then(|raster| {
                    Some(Bitmap {
                        width: raster.width,
                        height: raster.height,
                        left: i16::try_from(raster.left).ok()?,
                        top: i16::try_from(raster.top).ok()?,
                        color: raster.color,
                        data: raster.data,
                    })
                })
        });
        match entry {
            Ok(Some(entry)) => {
                let origin_x = inputs.metrics.column_edge(x) as f32 + glyph.x;
                let origin_y = baseline + glyph.y;
                let left = (origin_x + f32::from(entry.left)).round() as i32;
                let top = (origin_y - f32::from(entry.top)).round() as i32;
                out.push(instance(&entry, left, top, *paint));
            }
            Ok(None) => {}
            Err(full) => failed = Err(full),
        }
    }
    failed
}
