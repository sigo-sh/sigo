//! 字形实例（SIGO-184）：一行格子经字体栈换成要画的字形，每个字形一个实例（矩形 + 图集槽位 + 颜色）。
//!
//! 一行里连续、由同一字体同一样式画的格子合成一段交给 rustybuzz 整形（连字、组合字符）；几何字形按格线
//! 取整后的格子尺寸画；字体栈里没有的字素簇交给平台光栅器，贴着格子左上角放。字形位置都取整到设备像素
//! （图集按整数纹素取样，不做亚像素定位）。

use bytemuck::{Pod, Zeroable};

use crate::atlas::{Atlas, AtlasFull, Bitmap, Entry, GlyphKey, GlyphStyle};
use crate::color::Paint;
use crate::font::{FaceId, Resolved, ShapedGlyph, Synthesis};
use crate::grid::{Cell, Grid, TextKey, TextRef, attrs};
use crate::scene::{Inputs, Metrics, pack};

/// 跨行 / 跨帧复用的字形构建工作区，消除每行重建时的临时 Vec 堆分配。
#[derive(Default)]
pub struct GlyphScratch {
    paints: Vec<Paint>,
    run_chars: Vec<(char, u16)>,
    shaped: Vec<ShapedGlyph>,
}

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

/// 正在攒的一段元信息（字符缓冲复用 [`GlyphScratch::run_chars`]）。
#[derive(Clone, Copy)]
struct RunMeta {
    face: FaceId,
    synthesis: Synthesis,
    start: usize,
}

/// 一格的字（字素簇文字取自网格的驻留表）。
fn cell_text<'g>(grid: &'g Grid, cell: &Cell, buffer: &'g mut [u8; 4]) -> Option<&'g str> {
    if cell.attrs & attrs::INVISIBLE != 0 {
        return None;
    }
    match grid.text(cell.text) {
        TextRef::Blank | TextRef::Char(' ') => None,
        TextRef::Char(c) => Some(&*c.encode_utf8(buffer)),
        TextRef::Cluster(text) => Some(text),
    }
}

fn cell_style(cell: &Cell) -> GlyphStyle {
    GlyphStyle(
        (u8::from(cell.attrs & attrs::BOLD != 0) * GlyphStyle::BOLD)
            | (u8::from(cell.attrs & attrs::ITALIC != 0) * GlyphStyle::ITALIC),
    )
}

/// 第 `y` 行的基线（设备像素，取整）。
fn baseline(metrics: &Metrics, y: u16) -> f32 {
    (f32::from(y) * metrics.cell_height * metrics.dpr + metrics.baseline * metrics.dpr).round()
}

/// 重建视口第 `y` 行的字形实例（写进 `out`，先清空）。行取自交互图层（回看时顶部是历史行，SIGO-185），
/// 颜色经图层换成选区色。图集到了上限返回 [`AtlasFull`]，这一行可能缺字形。
pub fn build_row(
    grid: &Grid,
    y: u16,
    inputs: &mut Inputs<'_>,
    scratch: &mut GlyphScratch,
    out: &mut Vec<GlyphInstance>,
) -> Result<(), AtlasFull> {
    let row: &[Cell] = inputs.overlay.row(grid, y).unwrap_or(&[]);
    build_cells(grid, row, y, true, inputs, scratch, out)
}

/// 把一行格子排成第 `y` 行位置上的字形实例（写进 `out`，先清空）；`restyle` 时按视口第 `y` 行套选区 / 匹配色。
/// 亚行滚动时视口之上那一行（SIGO-192）也用它，排在第 0 行再由场景上移。
pub fn build_cells(
    grid: &Grid,
    row: &[Cell],
    y: u16,
    restyle: bool,
    inputs: &mut Inputs<'_>,
    scratch: &mut GlyphScratch,
    out: &mut Vec<GlyphInstance>,
) -> Result<(), AtlasFull> {
    out.clear();
    let overlay = inputs.overlay;
    let needs_restyle = restyle && overlay.has_restyle();
    let row = &row[..row.len().min(usize::from(grid.cols()))];
    scratch.paints.clear();
    scratch.paints.reserve(row.len());
    for (x, cell) in row.iter().enumerate() {
        let paint = inputs.theme.paint(cell);
        scratch.paints.push(if needs_restyle {
            overlay.restyle(paint, x as u16, y)
        } else {
            paint
        });
    }
    let baseline = baseline(&inputs.metrics, y);
    let row_top = inputs.metrics.row_edge(usize::from(y));
    let row_height = u16::try_from(inputs.metrics.row_edge(usize::from(y) + 1) - row_top)
        .unwrap_or(1)
        .max(1);
    let mut failed = Ok(());
    let mut run: Option<RunMeta> = None;
    scratch.run_chars.clear();
    let mut buffer = [0u8; 4];
    for (x, cell) in row.iter().enumerate() {
        if cell.width == 0 {
            continue;
        }
        let Some(text) = cell_text(grid, cell, &mut buffer) else {
            // 连字不跨空格：遇空白立即提交当前词段，避免尾随空白进入整形，也大幅提高刷屏时的词级缓存命中率。
            if let Some(done) = run.take()
                && let Err(full) = flush(done, baseline, 0, inputs, scratch, out)
            {
                failed = Err(full);
            }
            continue;
        };
        let style = cell_style(cell);
        let resolved = inputs.fonts.resolve(text, style.0);
        if let Resolved::Face(face, synthesis) = resolved {
            if run
                .as_ref()
                .is_some_and(|current| current.face != face || current.synthesis != synthesis)
                && let Some(done) = run.take()
                && let Err(full) = flush(done, baseline, 0, inputs, scratch, out)
            {
                failed = Err(full);
            }
            let current = run.get_or_insert_with(|| {
                scratch.run_chars.clear();
                RunMeta {
                    face,
                    synthesis,
                    start: x,
                }
            });
            let cell_index = (x - current.start) as u16;
            scratch
                .run_chars
                .extend(text.chars().map(|c| (c, cell_index)));
            continue;
        }
        if let Some(done) = run.take()
            && let Err(full) = flush(done, baseline, 0, inputs, scratch, out)
        {
            failed = Err(full);
        }
        let cluster = Cluster {
            key: cell.text,
            text,
            style,
            x,
            top: row_top,
            height: row_height,
            cells: cell.width,
        };
        if let Err(full) = place_single(&cluster, resolved, scratch.paints[x], inputs, out) {
            failed = Err(full);
        }
    }
    if let Some(done) = run.take()
        && let Err(full) = flush(done, baseline, 0, inputs, scratch, out)
    {
        failed = Err(full);
    }
    failed
}

/// 单独摆放的一格字（不与邻格整形）。
struct Cluster<'t> {
    key: TextKey,
    text: &'t str,
    style: GlyphStyle,
    x: usize,
    top: i32,
    height: u16,
    cells: u8,
}

/// 摆放一格不在段里的字：几何字形或平台光栅器画的字素簇，贴着格子左上角。
fn place_single(
    cluster: &Cluster<'_>,
    resolved: Resolved,
    paint: Paint,
    inputs: &mut Inputs<'_>,
    out: &mut Vec<GlyphInstance>,
) -> Result<(), AtlasFull> {
    let metrics = inputs.metrics;
    let (x, cells) = (cluster.x, usize::from(cluster.cells.max(1)));
    let top = cluster.top;
    let height = cluster.height;
    let left = metrics.column_edge(x);
    let right = metrics.column_edge(x + cells);
    let width = u16::try_from(right - left).unwrap_or(1).max(1);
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
                text: cluster.key,
                style: cluster.style,
                cells: cluster.cells,
            };
            // 多给一格宽：浏览器字体里的 emoji、符号常比格子宽（如 ❤️ 只占一格），越出的部分照画，
            // 光栅完再裁掉右边全透明的列，不多占图集。
            let extra = metrics.column_edge(x + cells + 1) - right;
            let slot_width = width.saturating_add(u16::try_from(extra).unwrap_or(0));
            let rasterizer = &mut *inputs.rasterizer;
            let (text, style) = (cluster.text, cluster.style);
            lookup(inputs.atlas, key, || {
                rasterizer
                    .rasterize(text, style, slot_width, height)
                    .map(trim_right)
            })
        }
    };
    if let Some(entry) = placed? {
        out.push(instance(&entry, left, top, paint));
    }
    Ok(())
}

/// 摆放一格字（交互图层的预编辑串用，SIGO-185）：按与屏幕格子相同的规则解析、整形、光栅，颜色 `paint`。
pub fn place_cell(
    grid: &Grid,
    key: TextKey,
    (col, row, cells): (u16, u16, u8),
    paint: Paint,
    inputs: &mut Inputs<'_>,
    scratch: &mut GlyphScratch,
    out: &mut Vec<GlyphInstance>,
) -> Result<(), AtlasFull> {
    let cell = Cell {
        text: key,
        width: cells.max(1),
        ..Cell::BLANK
    };
    let mut buffer = [0u8; 4];
    let Some(text) = cell_text(grid, &cell, &mut buffer) else {
        return Ok(());
    };
    let style = GlyphStyle(0);
    let resolved = inputs.fonts.resolve(text, style.0);
    let x = usize::from(col);
    if let Resolved::Face(face, synthesis) = resolved {
        scratch.paints.clear();
        scratch.paints.push(paint);
        scratch.run_chars.clear();
        scratch.run_chars.extend(text.chars().map(|c| (c, 0)));
        return flush(
            RunMeta {
                face,
                synthesis,
                start: x,
            },
            baseline(&inputs.metrics, row),
            x,
            inputs,
            scratch,
            out,
        );
    }
    let top = inputs.metrics.row_edge(usize::from(row));
    let height = u16::try_from(inputs.metrics.row_edge(usize::from(row) + 1) - top)
        .unwrap_or(1)
        .max(1);
    let cluster = Cluster {
        key,
        text,
        style,
        x,
        top,
        height,
        cells,
    };
    place_single(&cluster, resolved, paint, inputs, out)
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
/// `scratch.paints[i]` 是第 `offset + i` 格的颜色。
fn flush(
    run: RunMeta,
    baseline: f32,
    offset: usize,
    inputs: &mut Inputs<'_>,
    scratch: &mut GlyphScratch,
    out: &mut Vec<GlyphInstance>,
) -> Result<(), AtlasFull> {
    inputs
        .fonts
        .shape_into(run.face, &scratch.run_chars, &mut scratch.shaped);
    let mut failed = Ok(());
    let synthesis_bits = u8::from(run.synthesis.bold) | u8::from(run.synthesis.italic) << 1;
    for glyph in &scratch.shaped {
        let x = run.start + usize::from(glyph.cell);
        let Some(&paint) = x
            .checked_sub(offset)
            .and_then(|index| scratch.paints.get(index))
        else {
            continue;
        };
        let key = GlyphKey::Face {
            face: run.face.0,
            glyph: glyph.glyph,
            synthesis: synthesis_bits,
        };
        let entry = match inputs.atlas.get(&key) {
            Some(found) => Ok(found),
            None => {
                let fonts = &mut *inputs.fonts;
                let raster = fonts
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
                    });
                inputs.atlas.insert(key, raster)
            }
        };
        match entry {
            Ok(Some(entry)) => {
                let origin_x = inputs.metrics.column_edge(x) as f32 + glyph.x;
                let origin_y = baseline + glyph.y;
                let left = (origin_x + f32::from(entry.left)).round() as i32;
                let top = (origin_y - f32::from(entry.top)).round() as i32;
                out.push(instance(&entry, left, top, paint));
            }
            Ok(None) => {}
            Err(full) => failed = Err(full),
        }
    }
    failed
}
