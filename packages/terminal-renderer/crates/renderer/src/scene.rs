//! 把屏幕镜像换成 GPU 实例：每格一个格子实例（底色 + 下划线/删除线），末尾 4 个光标实例；字形另成一组
//! 字形实例（[`crate::glyphs`]，SIGO-184），可以越出自己的格子（斜体、连字、宽字形）。绘制顺序是格子、字形、光标。
//!
//! 只重建脏行，返回变了的格子实例区间，GPU 侧只上传这些区间；字形实例有变化时整组上传。几何、光标形状与现有 CanvasRenderer 一致：
//! 实心块 / 竖线（宽 max(2, ⌊格宽×0.15⌋)）/ 下划线（高 max(2, ⌊格高×0.15⌋)），失焦时 1px 空心框；
//! 下划线是基线下 2px 处 1px 的线，删除线在格高一半处。坐标一律是设备像素。

use std::ops::Range;

use bytemuck::{Pod, Zeroable};

use crate::atlas::{Atlas, AtlasFull, Rasterizer};
use crate::color::{Paint, Rgb, Theme};
use crate::font::FontStack;
use crate::glyphs::{self, GlyphInstance};
use crate::grid::{Cell, Grid, UnderlineStyle, attrs};
use crate::overlay::Overlay;

/// 格子实例标志位（着色器里同名常量）。
pub mod flags {
    pub const SOLID: u32 = 2;
    pub const UNDERLINE: u32 = 4;
    pub const STRIKE: u32 = 8;
    /// 不随亚行滚动平移（滚动条，SIGO-192）。
    pub const PINNED: u32 = 16;
    /// 下划线样式（bit 8–10，与 UNDERLINE 一起置；单线不另置）。
    pub const UNDERLINE_DOUBLE: u32 = 2 << 8;
    pub const UNDERLINE_CURLY: u32 = 3 << 8;
    pub const UNDERLINE_DOTTED: u32 = 4 << 8;
    pub const UNDERLINE_DASHED: u32 = 5 << 8;
}

/// 一个格子实例：矩形（设备像素 x, y, w, h）、线色（下划线/删除线，含覆盖度乘数）、底色、标志。
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Pod, Zeroable)]
pub struct Instance {
    pub rect: [f32; 4],
    pub fg: u32,
    pub bg: u32,
    pub flags: u32,
    pub pad: u32,
}

/// 每帧光标占的实例数（空心框四条边）。
pub const CURSOR_INSTANCES: usize = 4;

/// 打包成 r | g<<8 | b<<16 | a<<24（着色器用 unpack4x8unorm 拆）。
pub fn pack(rgb: Rgb, alpha: u8) -> u32 {
    u32::from(rgb.0) | u32::from(rgb.1) << 8 | u32::from(rgb.2) << 16 | u32::from(alpha) << 24
}

/// 格子度量（CSS 像素，与 CanvasRenderer.getMetrics 同义）与设备像素比。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Metrics {
    pub cell_width: f32,
    pub cell_height: f32,
    pub baseline: f32,
    pub dpr: f32,
}

impl Default for Metrics {
    fn default() -> Self {
        Self {
            cell_width: 9.0,
            cell_height: 17.0,
            baseline: 13.0,
            dpr: 1.0,
        }
    }
}

impl Metrics {
    pub fn device_cell(&self) -> (f32, f32) {
        (self.cell_width * self.dpr, self.cell_height * self.dpr)
    }

    /// 一格槽位的设备像素（向上取整）。
    pub fn slot(&self) -> (u16, u16) {
        let (width, height) = self.device_cell();
        (width.ceil() as u16, height.ceil() as u16)
    }

    /// 下划线所在的带（格内设备像素纵坐标，[起, 止)）：基线下 2px、线宽 1px 居中。
    pub fn underline(&self) -> (f32, f32) {
        (
            (self.baseline + 1.5) * self.dpr,
            (self.baseline + 2.5) * self.dpr,
        )
    }

    /// 第 `index` 条格线的设备像素位置（四舍五入）：相邻格共用同一条线，几何字形首尾相接、不留缝。
    pub fn column_edge(&self, index: usize) -> i32 {
        (index as f32 * self.cell_width * self.dpr).round() as i32
    }

    pub fn row_edge(&self, index: usize) -> i32 {
        (index as f32 * self.cell_height * self.dpr).round() as i32
    }

    /// 删除线所在的带：格高一半处、线宽 1px 居中。
    pub fn strike(&self) -> (f32, f32) {
        let middle = self.cell_height / 2.0;
        ((middle - 0.5) * self.dpr, (middle + 0.5) * self.dpr)
    }
}

/// 外观设置里的光标形状（失焦一律画空心框）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CursorStyle {
    Block,
    Bar,
    Underline,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CursorLook {
    pub style: CursorStyle,
    pub focused: bool,
}

impl Default for CursorLook {
    fn default() -> Self {
        Self {
            style: CursorStyle::Block,
            focused: true,
        }
    }
}

/// 一次 [`Scene::update`] 的结果。
#[derive(Debug, Default, PartialEq)]
pub struct Update {
    /// 实例数变了（网格尺寸变化），GPU 侧要重建实例缓冲并整体上传。
    pub resized: bool,
    /// 变了的实例区间（已合并相邻区间）。
    pub ranges: Vec<Range<usize>>,
    /// 字形实例变了，GPU 侧整组重传。
    pub glyphs: bool,
}

/// 场景构建要的全部输入。
pub struct Inputs<'a> {
    pub theme: &'a Theme,
    pub metrics: Metrics,
    pub cursor: CursorLook,
    pub atlas: &'a mut Atlas,
    pub fonts: &'a mut FontStack,
    /// 字体栈里没有的字素簇交给它（wasm：浏览器字体栈）。
    pub rasterizer: &'a mut dyn Rasterizer,
    /// 交互图层（选区、链接、滚动条、闪烁、预编辑、回看历史；SIGO-185）。
    pub overlay: &'a Overlay,
}

#[derive(Default)]
pub struct Scene {
    instances: Vec<Instance>,
    /// 每行的字形实例；`glyphs` 是按行拼起来的整组。
    row_glyphs: Vec<Vec<GlyphInstance>>,
    glyphs: Vec<GlyphInstance>,
    /// 图层之上的字形（预编辑串）：每帧重建，画在图层实例之后。
    overlay_glyphs: Vec<GlyphInstance>,
    cols: u16,
    rows: u16,
    /// 交互图层占的实例槽（排在光标之后；按需倍增，见 [`Overlay::layer_len`]）。
    layer: usize,
    /// 亚行滚动时视口之上那一行的字形（SIGO-192）；格子实例在 [`Self::above_range`]。
    above_glyphs: Vec<GlyphInstance>,
}

impl Scene {
    /// 格子实例与末尾的光标实例。
    pub fn instances(&self) -> &[Instance] {
        &self.instances
    }

    /// 字形实例（画在格子之后、光标之前）。
    pub fn glyphs(&self) -> &[GlyphInstance] {
        &self.glyphs
    }

    /// 格子实例的个数：之后是光标与图层实例（画在字形之上）。
    pub fn cell_count(&self) -> usize {
        usize::from(self.cols) * usize::from(self.rows)
    }

    /// 视口之上那一行的格子实例（SIGO-192，亚行滚动时露出一部分）：排在图层之后，与格子一起画在字形之前。
    pub fn above_range(&self) -> Range<usize> {
        self.instances.len() - usize::from(self.cols)..self.instances.len()
    }

    /// 图层之上的字形实例（预编辑串，SIGO-185），每帧都重传。
    pub fn overlay_glyphs(&self) -> &[GlyphInstance] {
        &self.overlay_glyphs
    }

    fn build_overlay_glyphs(&mut self, grid: &Grid, inputs: &mut Inputs<'_>) {
        self.overlay_glyphs.clear();
        let overlay = inputs.overlay;
        let theme = inputs.theme;
        // 预测回显（SIGO-191）在下、预编辑在上。
        for cell in overlay.prediction(grid) {
            let paint = Paint {
                background: theme.background,
                text: theme.foreground,
                coverage: 255,
            };
            let _ = glyphs::place_cell(
                grid,
                cell.text,
                (cell.col, cell.row, cell.width),
                paint,
                inputs,
                &mut self.overlay_glyphs,
            );
        }
        for (cell, color) in overlay.preedit_glyphs(grid, theme) {
            let paint = Paint {
                background: theme.background,
                text: color,
                coverage: 255,
            };
            // 图集满了就只画底和下划线（下一帧场景会回收图集重建）。
            let _ = glyphs::place_cell(
                grid,
                cell.text,
                (cell.col, cell.row, cell.width),
                paint,
                inputs,
                &mut self.overlay_glyphs,
            );
        }
    }

    /// 按网格的脏行重建实例，清掉网格的脏标记。
    pub fn update(&mut self, grid: &mut Grid, inputs: &mut Inputs<'_>) -> Update {
        let mut update = Update::default();
        let layer = inputs.overlay.layer_len();
        if grid.cols() != self.cols
            || grid.rows() != self.rows
            || self.instances.is_empty()
            || layer > self.layer
        {
            self.cols = grid.cols();
            self.rows = grid.rows();
            self.layer = self.layer.max(layer).next_power_of_two();
            let count = usize::from(self.cols) * usize::from(self.rows)
                + CURSOR_INSTANCES
                + self.layer
                + usize::from(self.cols);
            self.instances = vec![Instance::default(); count];
            self.row_glyphs = vec![Vec::new(); usize::from(self.rows)];
            grid.invalidate();
            update.resized = true;
        }
        if self.rebuild_rows(grid, inputs, &mut update.ranges).is_err() {
            // 图集到了上限：回收（清空），按当前屏幕整屏重建一次，只留下还在用的字形；
            // 一屏的字形都放不下时（极端情况）放不下的就不画。
            inputs.atlas.reset();
            grid.invalidate();
            update.ranges.clear();
            let _ = self.rebuild_rows(grid, inputs, &mut update.ranges);
        }
        let rebuilt = !update.ranges.is_empty();
        if rebuilt {
            // 格子有重建（含整屏失效）时顶上那一行跟着重建：它只在历史变了时变，历史变了会整屏失效。
            let _ = self.build_above(grid, inputs);
            self.glyphs.clear();
            for row in &self.row_glyphs {
                self.glyphs.extend_from_slice(row);
            }
            self.glyphs.extend_from_slice(&self.above_glyphs);
            update.glyphs = true;
        }
        let cursor_start = usize::from(self.cols) * usize::from(self.rows);
        self.build_cursor(grid, inputs, cursor_start);
        let layer_start = cursor_start + CURSOR_INSTANCES;
        let layer_end = self.above_range().start;
        inputs.overlay.build(
            &mut self.instances[layer_start..layer_end],
            grid,
            inputs.theme,
            inputs.metrics,
        );
        self.build_overlay_glyphs(grid, inputs);
        push_range(&mut update.ranges, cursor_start..layer_end);
        if rebuilt {
            push_range(&mut update.ranges, self.above_range());
        }
        grid.clear_dirty();
        update
    }

    fn rebuild_rows(
        &mut self,
        grid: &Grid,
        inputs: &mut Inputs<'_>,
        ranges: &mut Vec<Range<usize>>,
    ) -> Result<(), AtlasFull> {
        let cols = usize::from(self.cols);
        let mut failed = Ok(());
        for y in 0..self.rows {
            if !grid.is_dirty(y) {
                continue;
            }
            let start = usize::from(y) * cols;
            self.build_row(grid, y, inputs, start);
            let row = &mut self.row_glyphs[usize::from(y)];
            if let Err(full) = glyphs::build_row(grid, y, inputs, row) {
                failed = Err(full);
            }
            push_range(ranges, start..start + cols);
        }
        failed
    }

    /// 亚行滚动时视口之上那一行（SIGO-192）：按第 0 行排好再整体上移一行，不套选区色。没有时清空。
    fn build_above(&mut self, grid: &Grid, inputs: &mut Inputs<'_>) -> Result<(), AtlasFull> {
        let start = self.above_range().start;
        let cols = usize::from(self.cols);
        self.above_glyphs.clear();
        let Some(row) = inputs.overlay.above_row(grid) else {
            self.instances[start..start + cols].fill(Instance::default());
            return Ok(());
        };
        let height = (inputs.metrics.row_edge(1) - inputs.metrics.row_edge(0)) as f32;
        self.fill_row(row, 0, None, inputs, start);
        for slot in &mut self.instances[start..start + cols] {
            slot.rect[1] -= height;
        }
        let mut glyphs = Vec::new();
        let result = glyphs::build_cells(grid, row, 0, false, inputs, &mut glyphs);
        for glyph in &mut glyphs {
            glyph.rect[1] -= height;
        }
        self.above_glyphs = glyphs;
        result
    }

    fn build_row(&mut self, grid: &Grid, y: u16, inputs: &Inputs<'_>, start: usize) {
        let row = inputs.overlay.row(grid, y);
        self.fill_row(row.unwrap_or(&[]), y, Some(y), inputs, start);
    }

    /// 把一行格子写成第 `y` 行位置上的实例；`restyle` 给出视口行号时套选区 / 匹配色。
    fn fill_row(
        &mut self,
        row: &[Cell],
        y: u16,
        restyle: Option<u16>,
        inputs: &Inputs<'_>,
        start: usize,
    ) {
        let top = inputs.metrics.row_edge(usize::from(y)) as f32;
        let bottom = inputs.metrics.row_edge(usize::from(y) + 1) as f32;
        let row = Some(row);
        for x in 0..self.cols {
            let cell = row
                .and_then(|row| row.get(usize::from(x)))
                .unwrap_or(&Cell::BLANK);
            let slot = &mut self.instances[start + usize::from(x)];
            if cell.width == 0 {
                *slot = Instance::default();
                continue;
            }
            let paint = match restyle {
                Some(y) => inputs.overlay.restyle(inputs.theme.paint(cell), x, y),
                None => inputs.theme.paint(cell),
            };
            let mut instance_flags = 0;
            if cell.attrs & attrs::INVISIBLE == 0 {
                if cell.attrs & attrs::UNDERLINE != 0 {
                    instance_flags |= flags::UNDERLINE
                        | match cell.underline {
                            UnderlineStyle::Double => flags::UNDERLINE_DOUBLE,
                            UnderlineStyle::Curly => flags::UNDERLINE_CURLY,
                            UnderlineStyle::Dotted => flags::UNDERLINE_DOTTED,
                            UnderlineStyle::Dashed => flags::UNDERLINE_DASHED,
                            UnderlineStyle::None | UnderlineStyle::Single => 0,
                        };
                }
                if cell.attrs & attrs::STRIKETHROUGH != 0 {
                    instance_flags |= flags::STRIKE;
                }
            }
            // 格子按取整后的格线铺：相邻格不重叠、不留缝。
            let left = inputs.metrics.column_edge(usize::from(x)) as f32;
            let right = inputs
                .metrics
                .column_edge(usize::from(x) + usize::from(cell.width))
                as f32;
            *slot = Instance {
                rect: [left, top, right - left, bottom - top],
                fg: pack(paint.text, paint.coverage),
                bg: pack(paint.background, 255),
                flags: instance_flags,
                pad: 0,
            };
        }
    }

    fn build_cursor(&mut self, grid: &Grid, inputs: &Inputs<'_>, start: usize) {
        let visible = grid.cursor().visible;
        // 有预测回显时光标画在最后一个预测字之后（SIGO-191）。
        let (cursor_x, cursor_y) = inputs.overlay.cursor_position(grid);
        let slots = &mut self.instances[start..start + CURSOR_INSTANCES];
        slots.fill(Instance::default());
        if !visible
            || !inputs.overlay.cursor_shown()
            || cursor_x >= grid.cols()
            || cursor_y >= grid.rows()
        {
            return;
        }
        let Metrics {
            cell_width,
            cell_height,
            dpr,
            ..
        } = inputs.metrics;
        let x = f32::from(cursor_x) * cell_width;
        let y = f32::from(cursor_y) * cell_height;
        // CSS 像素的矩形；放进实例时乘 DPR。
        let rects: Vec<[f32; 4]> = if inputs.cursor.focused {
            vec![match inputs.cursor.style {
                CursorStyle::Block => [x, y, cell_width, cell_height],
                CursorStyle::Underline => {
                    let thickness = (cell_height * 0.15).floor().max(2.0);
                    [x, y + cell_height - thickness, cell_width, thickness]
                }
                CursorStyle::Bar => [x, y, (cell_width * 0.15).floor().max(2.0), cell_height],
            }]
        } else {
            vec![
                [x, y, cell_width, 1.0],
                [x, y + cell_height - 1.0, cell_width, 1.0],
                [x, y + 1.0, 1.0, cell_height - 2.0],
                [x + cell_width - 1.0, y + 1.0, 1.0, cell_height - 2.0],
            ]
        };
        let color = pack(inputs.theme.cursor, 255);
        for (slot, rect) in slots.iter_mut().zip(rects) {
            *slot = Instance {
                rect: rect.map(|value| value * dpr),
                fg: color,
                bg: color,
                flags: flags::SOLID,
                pad: 0,
            };
        }
    }
}

fn push_range(ranges: &mut Vec<Range<usize>>, range: Range<usize>) {
    if let Some(last) = ranges.last_mut()
        && last.end == range.start
    {
        last.end = range.end;
        return;
    }
    ranges.push(range);
}

#[cfg(test)]
#[path = "scene_tests.rs"]
mod tests;
