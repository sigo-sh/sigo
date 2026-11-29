//! 把屏幕镜像换成 GPU 实例：每格一个实例（底色 + 字形 + 下划线/删除线），末尾 4 个光标实例。
//!
//! 只重建脏行，返回变了的实例区间，GPU 侧只上传这些区间。几何、光标形状与现有 CanvasRenderer 一致：
//! 实心块 / 竖线（宽 max(2, ⌊格宽×0.15⌋)）/ 下划线（高 max(2, ⌊格高×0.15⌋)），失焦时 1px 空心框；
//! 下划线是基线下 2px 处 1px 的线，删除线在格高一半处。坐标一律是设备像素。

use std::ops::Range;

use bytemuck::{Pod, Zeroable};

use crate::atlas::{Atlas, AtlasFull, GlyphStyle, Rasterizer};
use crate::color::{Rgb, Theme};
use crate::grid::{Cell, Grid, TextRef, attrs};
use crate::overlay::Overlay;

/// 实例标志位（着色器里同名常量）。
pub mod flags {
    pub const GLYPH: u32 = 1;
    pub const SOLID: u32 = 2;
    pub const UNDERLINE: u32 = 4;
    pub const STRIKE: u32 = 8;
}

/// 一个实例：矩形（设备像素 x, y, w, h）、图集槽位（x|y<<16, w|h<<16）、字色（含覆盖度乘数）、底色、标志。
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Pod, Zeroable)]
pub struct Instance {
    pub rect: [f32; 4],
    pub glyph: [u32; 2],
    pub fg: u32,
    pub bg: u32,
    pub flags: u32,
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
}

/// 场景构建要的全部输入。
pub struct Inputs<'a> {
    pub theme: &'a Theme,
    pub metrics: Metrics,
    pub cursor: CursorLook,
    pub atlas: &'a mut Atlas,
    pub rasterizer: &'a mut dyn Rasterizer,
    /// 交互图层（选区、链接、滚动条、闪烁、预编辑、回看历史；SIGO-185）。
    pub overlay: &'a Overlay,
}

#[derive(Default)]
pub struct Scene {
    instances: Vec<Instance>,
    cols: u16,
    rows: u16,
    /// 交互图层占的实例槽（排在光标之后；按需倍增，见 [`Overlay::layer_len`]）。
    layer: usize,
}

impl Scene {
    pub fn instances(&self) -> &[Instance] {
        &self.instances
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
            let count =
                usize::from(self.cols) * usize::from(self.rows) + CURSOR_INSTANCES + self.layer;
            self.instances = vec![Instance::default(); count];
            grid.invalidate();
            update.resized = true;
        }
        if self.rebuild_rows(grid, inputs, &mut update.ranges).is_err() {
            // 图集满了：清空后整屏重建一次；还放不下的字形就不画（极端情况，SIGO-184 换可回收的图集）。
            let (width, height) = inputs.metrics.slot();
            inputs.atlas.reset(width, height);
            grid.invalidate();
            update.ranges.clear();
            let _ = self.rebuild_rows(grid, inputs, &mut update.ranges);
        }
        let cursor_start = usize::from(self.cols) * usize::from(self.rows);
        self.build_cursor(grid, inputs, cursor_start);
        let layer_start = cursor_start + CURSOR_INSTANCES;
        inputs.overlay.build(
            &mut self.instances[layer_start..],
            grid,
            inputs.theme,
            inputs.metrics,
            inputs.atlas,
            inputs.rasterizer,
        );
        push_range(&mut update.ranges, cursor_start..self.instances.len());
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
            if let Err(full) = self.build_row(grid, y, inputs, start) {
                failed = Err(full);
            }
            push_range(ranges, start..start + cols);
        }
        failed
    }

    fn build_row(
        &mut self,
        grid: &Grid,
        y: u16,
        inputs: &mut Inputs<'_>,
        start: usize,
    ) -> Result<(), AtlasFull> {
        let (cell_width, cell_height) = inputs.metrics.device_cell();
        let top = f32::from(y) * cell_height;
        let mut failed = Ok(());
        let row = inputs.overlay.row(grid, y);
        for x in 0..self.cols {
            let cell = row
                .and_then(|row| row.get(usize::from(x)))
                .unwrap_or(&Cell::BLANK);
            let slot = &mut self.instances[start + usize::from(x)];
            if cell.width == 0 {
                *slot = Instance::default();
                continue;
            }
            let paint = inputs.overlay.restyle(inputs.theme.paint(cell), x, y);
            let mut instance_flags = 0;
            let mut glyph = [0, 0];
            if cell.attrs & attrs::INVISIBLE == 0 {
                if cell.attrs & attrs::UNDERLINE != 0 {
                    instance_flags |= flags::UNDERLINE;
                }
                if cell.attrs & attrs::STRIKETHROUGH != 0 {
                    instance_flags |= flags::STRIKE;
                }
                let mut buffer = [0u8; 4];
                let text = match grid.text(cell.text) {
                    TextRef::Blank => None,
                    TextRef::Char(' ') => None,
                    TextRef::Char(c) => Some(&*c.encode_utf8(&mut buffer)),
                    TextRef::Cluster(text) => Some(text),
                };
                if let Some(text) = text {
                    let style = GlyphStyle(
                        (u8::from(cell.attrs & attrs::BOLD != 0) * GlyphStyle::BOLD)
                            | (u8::from(cell.attrs & attrs::ITALIC != 0) * GlyphStyle::ITALIC),
                    );
                    match inputs
                        .atlas
                        .glyph(cell.text, text, style, cell.width, inputs.rasterizer)
                    {
                        Ok(Some(found)) => {
                            instance_flags |= flags::GLYPH;
                            glyph = [
                                u32::from(found.x) | u32::from(found.y) << 16,
                                u32::from(found.width) | u32::from(found.height) << 16,
                            ];
                        }
                        Ok(None) => {}
                        Err(full) => failed = Err(full),
                    }
                }
            }
            *slot = Instance {
                rect: [
                    f32::from(x) * cell_width,
                    top,
                    cell_width * f32::from(cell.width),
                    cell_height,
                ],
                glyph,
                fg: pack(paint.text, paint.coverage),
                bg: pack(paint.background, 255),
                flags: instance_flags,
            };
        }
        failed
    }

    fn build_cursor(&mut self, grid: &Grid, inputs: &Inputs<'_>, start: usize) {
        let cursor = grid.cursor();
        let slots = &mut self.instances[start..start + CURSOR_INSTANCES];
        slots.fill(Instance::default());
        if !cursor.visible
            || !inputs.overlay.cursor_shown()
            || cursor.x >= grid.cols()
            || cursor.y >= grid.rows()
        {
            return;
        }
        let Metrics {
            cell_width,
            cell_height,
            dpr,
            ..
        } = inputs.metrics;
        let x = f32::from(cursor.x) * cell_width;
        let y = f32::from(cursor.y) * cell_height;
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
                glyph: [0, 0],
                fg: color,
                bg: color,
                flags: flags::SOLID,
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
