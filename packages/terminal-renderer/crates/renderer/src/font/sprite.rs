//! 几何字形（SIGO-184）：方框线（U+2500–257F）、块元素（U+2580–259F）、Powerline 分隔符（U+E0B0–E0BF）与
//! 盲文（U+2800–28FF）按格子的设备像素尺寸直接画成覆盖度，不取字体的字形。字体里的这些字形按字体自己的
//! 度量画，常常和格子差一两个像素，TUI 边框就会断线；按格子画能保证相邻格首尾相接。
//!
//! 线宽：细线 max(1, round(格宽/8))（1x 约 1px、2x 约 2px），粗线两倍；双线是两条细线夹一条同宽的空隙。
//! 线条居中的位置与 [`super`] 之外的下划线无关，只保证同一种线在相邻格对齐。

/// 这个字符按几何图形画。
pub fn is_sprite(c: char) -> bool {
    matches!(c, '\u{2500}'..='\u{259f}' | '\u{2800}'..='\u{28ff}' | '\u{e0b0}'..='\u{e0bf}')
}

/// 画一个几何字形：返回 `width × height` 的覆盖度（行优先）；不是几何字形返回 `None`。
pub fn draw(c: char, width: u16, height: u16) -> Option<Vec<u8>> {
    if !is_sprite(c) || width == 0 || height == 0 {
        return None;
    }
    let mut canvas = Canvas::new(width, height);
    let code = u32::from(c);
    match code {
        0x2500..=0x257f => box_drawing(&mut canvas, code),
        0x2580..=0x259f => block(&mut canvas, code),
        0x2800..=0x28ff => braille(&mut canvas, (code - 0x2800) as u8),
        _ => powerline(&mut canvas, code),
    }
    Some(canvas.data)
}

struct Canvas {
    width: i32,
    height: i32,
    data: Vec<u8>,
}

impl Canvas {
    fn new(width: u16, height: u16) -> Self {
        Self {
            width: i32::from(width),
            height: i32::from(height),
            data: vec![0; usize::from(width) * usize::from(height)],
        }
    }

    fn w(&self) -> f32 {
        self.width as f32
    }

    fn h(&self) -> f32 {
        self.height as f32
    }

    /// 细线宽度（设备像素）。
    fn light(&self) -> i32 {
        ((self.width as f32 / 8.0).round() as i32).max(1)
    }

    /// 矩形 [x0, x1) × [y0, y1) 设为 `alpha`（裁到画布内）。
    fn set_rect(&mut self, x0: i32, y0: i32, x1: i32, y1: i32, alpha: u8) {
        let (x0, x1) = (x0.clamp(0, self.width), x1.clamp(0, self.width));
        let (y0, y1) = (y0.clamp(0, self.height), y1.clamp(0, self.height));
        for y in y0..y1 {
            let row = (y * self.width) as usize;
            self.data[row + x0 as usize..row + x1 as usize].fill(alpha);
        }
    }

    fn fill_rect(&mut self, x0: i32, y0: i32, x1: i32, y1: i32) {
        self.set_rect(x0, y0, x1, y1, 255);
    }

    /// 按形状函数填充：每像素 4×4 超采样得到抗锯齿覆盖度，与已有内容取较大值。
    fn fill_shape(&mut self, inside: impl Fn(f32, f32) -> bool) {
        const SAMPLES: i32 = 4;
        for y in 0..self.height {
            for x in 0..self.width {
                let mut hits = 0u32;
                for sy in 0..SAMPLES {
                    for sx in 0..SAMPLES {
                        let px = x as f32 + (sx as f32 + 0.5) / SAMPLES as f32;
                        let py = y as f32 + (sy as f32 + 0.5) / SAMPLES as f32;
                        hits += u32::from(inside(px, py));
                    }
                }
                if hits == 0 {
                    continue;
                }
                let alpha = ((hits * 255 + 8) / (SAMPLES * SAMPLES) as u32) as u8;
                let slot = &mut self.data[(y * self.width + x) as usize];
                *slot = (*slot).max(alpha);
            }
        }
    }
}

// ---------- 方框线 ----------

/// 一个方向上的线：无、细、粗、双。
#[derive(Clone, Copy, PartialEq, Eq)]
enum Line {
    None,
    Light,
    Heavy,
    Double,
}

use Line::{Double as D, Heavy as H, Light as L, None as N};

/// U+2500–254B 与 U+2550–256C、U+2574–257F 的四个方向（上、右、下、左）。虚线、圆角、斜线另画。
fn box_lines(code: u32) -> Option<[Line; 4]> {
    const TABLE: [[Line; 4]; 0x80] = {
        let mut table = [[N, N, N, N]; 0x80];
        // 上、右、下、左
        table[0x00] = [N, L, N, L];
        table[0x01] = [N, H, N, H];
        table[0x02] = [L, N, L, N];
        table[0x03] = [H, N, H, N];
        table[0x0c] = [N, L, L, N];
        table[0x0d] = [N, H, L, N];
        table[0x0e] = [N, L, H, N];
        table[0x0f] = [N, H, H, N];
        table[0x10] = [N, N, L, L];
        table[0x11] = [N, N, L, H];
        table[0x12] = [N, N, H, L];
        table[0x13] = [N, N, H, H];
        table[0x14] = [L, L, N, N];
        table[0x15] = [L, H, N, N];
        table[0x16] = [H, L, N, N];
        table[0x17] = [H, H, N, N];
        table[0x18] = [L, N, N, L];
        table[0x19] = [L, N, N, H];
        table[0x1a] = [H, N, N, L];
        table[0x1b] = [H, N, N, H];
        table[0x1c] = [L, L, L, N];
        table[0x1d] = [L, H, L, N];
        table[0x1e] = [H, L, L, N];
        table[0x1f] = [L, L, H, N];
        table[0x20] = [H, L, H, N];
        table[0x21] = [H, H, L, N];
        table[0x22] = [L, H, H, N];
        table[0x23] = [H, H, H, N];
        table[0x24] = [L, N, L, L];
        table[0x25] = [L, N, L, H];
        table[0x26] = [H, N, L, L];
        table[0x27] = [L, N, H, L];
        table[0x28] = [H, N, H, L];
        table[0x29] = [H, N, L, H];
        table[0x2a] = [L, N, H, H];
        table[0x2b] = [H, N, H, H];
        table[0x2c] = [N, L, L, L];
        table[0x2d] = [N, L, L, H];
        table[0x2e] = [N, H, L, L];
        table[0x2f] = [N, H, L, H];
        table[0x30] = [N, L, H, L];
        table[0x31] = [N, L, H, H];
        table[0x32] = [N, H, H, L];
        table[0x33] = [N, H, H, H];
        table[0x34] = [L, L, N, L];
        table[0x35] = [L, L, N, H];
        table[0x36] = [L, H, N, L];
        table[0x37] = [L, H, N, H];
        table[0x38] = [H, L, N, L];
        table[0x39] = [H, L, N, H];
        table[0x3a] = [H, H, N, L];
        table[0x3b] = [H, H, N, H];
        table[0x3c] = [L, L, L, L];
        table[0x3d] = [L, L, L, H];
        table[0x3e] = [L, H, L, L];
        table[0x3f] = [L, H, L, H];
        table[0x40] = [H, L, L, L];
        table[0x41] = [L, L, H, L];
        table[0x42] = [H, L, H, L];
        table[0x43] = [H, L, L, H];
        table[0x44] = [H, H, L, L];
        table[0x45] = [L, L, H, H];
        table[0x46] = [L, H, H, L];
        table[0x47] = [H, H, L, H];
        table[0x48] = [L, H, H, H];
        table[0x49] = [H, L, H, H];
        table[0x4a] = [H, H, H, L];
        table[0x4b] = [H, H, H, H];
        table[0x50] = [N, D, N, D];
        table[0x51] = [D, N, D, N];
        table[0x52] = [N, D, L, N];
        table[0x53] = [N, L, D, N];
        table[0x54] = [N, D, D, N];
        table[0x55] = [N, N, L, D];
        table[0x56] = [N, N, D, L];
        table[0x57] = [N, N, D, D];
        table[0x58] = [L, D, N, N];
        table[0x59] = [D, L, N, N];
        table[0x5a] = [D, D, N, N];
        table[0x5b] = [L, N, N, D];
        table[0x5c] = [D, N, N, L];
        table[0x5d] = [D, N, N, D];
        table[0x5e] = [L, D, L, N];
        table[0x5f] = [D, L, D, N];
        table[0x60] = [D, D, D, N];
        table[0x61] = [L, N, L, D];
        table[0x62] = [D, N, D, L];
        table[0x63] = [D, N, D, D];
        table[0x64] = [N, D, L, D];
        table[0x65] = [N, L, D, L];
        table[0x66] = [N, D, D, D];
        table[0x67] = [L, D, N, D];
        table[0x68] = [D, L, N, L];
        table[0x69] = [D, D, N, D];
        table[0x6a] = [L, D, L, D];
        table[0x6b] = [D, L, D, L];
        table[0x6c] = [D, D, D, D];
        table[0x74] = [N, N, N, L];
        table[0x75] = [L, N, N, N];
        table[0x76] = [N, L, N, N];
        table[0x77] = [N, N, L, N];
        table[0x78] = [N, N, N, H];
        table[0x79] = [H, N, N, N];
        table[0x7a] = [N, H, N, N];
        table[0x7b] = [N, N, H, N];
        table[0x7c] = [N, H, N, L];
        table[0x7d] = [L, N, H, N];
        table[0x7e] = [N, L, N, H];
        table[0x7f] = [H, N, L, N];
        table
    };
    let lines = TABLE[(code - 0x2500) as usize];
    (lines != [N, N, N, N]).then_some(lines)
}

fn box_drawing(canvas: &mut Canvas, code: u32) {
    let light = canvas.light();
    match code {
        // 虚线：┄┅┆┇ 三段、┈┉┊┋ 四段、╌╍╎╏ 两段。
        0x2504..=0x250b | 0x254c..=0x254f => {
            let (count, offset) = match code {
                0x2504..=0x2507 => (3, code - 0x2504),
                0x2508..=0x250b => (4, code - 0x2508),
                _ => (2, code - 0x254c),
            };
            let thickness = if offset % 2 == 1 { light * 2 } else { light };
            dashes(canvas, count, thickness, offset >= 2);
        }
        0x256d..=0x2570 => arc(canvas, code, light),
        0x2571..=0x2573 => {
            let (w, h, half) = (canvas.w(), canvas.h(), light as f32 / 2.0);
            let length = (w * w + h * h).sqrt();
            // 到对角线的距离（点到直线）：╱ 连右上与左下，╲ 连左上与右下。
            let rising = move |x: f32, y: f32| (h * x + w * y - w * h).abs() / length <= half;
            let falling = move |x: f32, y: f32| (h * x - w * y).abs() / length <= half;
            match code {
                0x2571 => canvas.fill_shape(rising),
                0x2572 => canvas.fill_shape(falling),
                _ => canvas.fill_shape(|x, y| rising(x, y) || falling(x, y)),
            }
        }
        _ => {
            if let Some(lines) = box_lines(code) {
                lines_with_junction(canvas, lines, light);
            }
        }
    }
}

fn thickness(line: Line, light: i32) -> i32 {
    match line {
        N => 0,
        L => light,
        H => light * 2,
        D => light * 3,
    }
}

/// 四个方向的线从格子边缘画到中心并在中心相接。双线先画成三倍宽的实线再挖出中间的空隙，最后补画单线
/// （单线穿过双线的空隙，例如 ╒ 的竖线连到上面那条横线）。
fn lines_with_junction(canvas: &mut Canvas, lines: [Line; 4], light: i32) {
    let (width, height) = (canvas.width, canvas.height);
    let [up, right, down, left] = lines;
    // 竖线在中心占的宽度、横线在中心占的高度：横线要伸进这一段才和竖线接上。
    let vertical = thickness(up, light).max(thickness(down, light));
    let horizontal = thickness(left, light).max(thickness(right, light));
    let band = |extent: i32, size: i32| ((extent - size) / 2, (extent - size) / 2 + size);
    let draw = |canvas: &mut Canvas, direction: usize, size: i32| {
        let (y0, y1) = band(height, size);
        let (x0, x1) = band(width, size);
        let (cx0, cx1) = band(width, if vertical > 0 { vertical } else { size });
        let (cy0, cy1) = band(height, if horizontal > 0 { horizontal } else { size });
        match direction {
            0 => canvas.fill_rect(x0, 0, x1, cy1),
            1 => canvas.fill_rect(cx0, y0, width, y1),
            2 => canvas.fill_rect(x0, cy0, x1, height),
            _ => canvas.fill_rect(0, y0, cx1, y1),
        }
    };
    for (direction, line) in lines.iter().enumerate() {
        if *line == D {
            draw(canvas, direction, light * 3);
        }
    }
    let (gx0, gx1) = band(width, light);
    let (gy0, gy1) = band(height, light);
    for (direction, line) in lines.iter().enumerate() {
        if *line != D {
            continue;
        }
        match direction {
            0 => canvas.set_rect(gx0, 0, gx1, gy1, 0),
            1 => canvas.set_rect(gx0, gy0, width, gy1, 0),
            2 => canvas.set_rect(gx0, gy0, gx1, height, 0),
            _ => canvas.set_rect(0, gy0, gx1, gy1, 0),
        }
    }
    for (direction, line) in lines.iter().enumerate() {
        if matches!(line, L | H) {
            draw(canvas, direction, thickness(*line, light));
        }
    }
}

/// 虚线：`count` 段等长，段间留空隙，每段居中在自己那一份里（相邻格的虚线节奏连续）。
fn dashes(canvas: &mut Canvas, count: i32, size: i32, vertical: bool) {
    let extent = if vertical { canvas.h() } else { canvas.w() };
    let across = if vertical {
        canvas.width
    } else {
        canvas.height
    };
    let part = extent / count as f32;
    let gap = (part / 3.0).round().max(1.0);
    let (c0, c1) = ((across - size) / 2, (across - size) / 2 + size);
    for index in 0..count {
        let start = (index as f32 * part + gap / 2.0).round() as i32;
        let end = ((index + 1) as f32 * part - gap / 2.0).round() as i32;
        if vertical {
            canvas.fill_rect(c0, start, c1, end);
        } else {
            canvas.fill_rect(start, c0, end, c1);
        }
    }
}

/// 圆角 ╭╮╯╰：四分之一圆弧连接两条半线，半径取格宽与格高较小者的一半。
fn arc(canvas: &mut Canvas, code: u32, light: i32) {
    let (width, height) = (canvas.width, canvas.height);
    let x0 = (width - light) / 2;
    let y0 = (height - light) / 2;
    let xc = x0 as f32 + light as f32 / 2.0;
    let yc = y0 as f32 + light as f32 / 2.0;
    let radius = (canvas.w().min(canvas.h()) / 2.0).max(1.0);
    // 圆心朝着两条线伸出去的方向偏 radius。
    let (sx, sy): (f32, f32) = match code {
        0x256d => (1.0, 1.0),
        0x256e => (-1.0, 1.0),
        0x256f => (-1.0, -1.0),
        _ => (1.0, -1.0),
    };
    let (ox, oy) = (xc + sx * radius, yc + sy * radius);
    let half = light as f32 / 2.0;
    canvas.fill_shape(|x, y| {
        let (dx, dy) = (x - ox, y - oy);
        // 只取朝格子中心那一象限的弧。
        if dx * sx > 0.0 || dy * sy > 0.0 {
            return false;
        }
        ((dx * dx + dy * dy).sqrt() - radius).abs() <= half
    });
    // 弧两端到格子边缘的直线。
    let horizontal_from = (ox.round() as i32).clamp(0, width);
    if sx > 0.0 {
        canvas.fill_rect(horizontal_from, y0, width, y0 + light);
    } else {
        canvas.fill_rect(0, y0, horizontal_from, y0 + light);
    }
    let vertical_from = (oy.round() as i32).clamp(0, height);
    if sy > 0.0 {
        canvas.fill_rect(x0, vertical_from, x0 + light, height);
    } else {
        canvas.fill_rect(x0, 0, x0 + light, vertical_from);
    }
}

// ---------- 块元素 ----------

fn block(canvas: &mut Canvas, code: u32) {
    let (width, height) = (canvas.width, canvas.height);
    // 下 k/8 从 height - round(height·k/8) 起，上半块与下半块正好互补（奇数高度也不重叠、不留缝）。
    let lower = |k: i32| height - (height as f32 * k as f32 / 8.0).round() as i32;
    let left = |k: i32| (width as f32 * k as f32 / 8.0).round() as i32;
    let (mid_x, mid_y) = (left(4), lower(4));
    match code {
        0x2580 => canvas.fill_rect(0, 0, width, mid_y),
        0x2581..=0x2588 => canvas.fill_rect(0, lower((code - 0x2580) as i32), width, height),
        0x2589..=0x258f => canvas.fill_rect(0, 0, left((0x2590 - code) as i32), height),
        0x2590 => canvas.fill_rect(mid_x, 0, width, height),
        0x2591..=0x2593 => {
            let alpha = [64, 128, 191][(code - 0x2591) as usize];
            canvas.set_rect(0, 0, width, height, alpha);
        }
        0x2594 => canvas.fill_rect(0, 0, width, height - lower(1)),
        0x2595 => canvas.fill_rect(width - left(1), 0, width, height),
        _ => {
            // 象限：左上、右上、左下、右下。
            let [ul, ur, ll, lr] = match code {
                0x2596 => [false, false, true, false],
                0x2597 => [false, false, false, true],
                0x2598 => [true, false, false, false],
                0x2599 => [true, false, true, true],
                0x259a => [true, false, false, true],
                0x259b => [true, true, true, false],
                0x259c => [true, true, false, true],
                0x259d => [false, true, false, false],
                0x259e => [false, true, true, false],
                _ => [false, true, true, true],
            };
            if ul {
                canvas.fill_rect(0, 0, mid_x, mid_y);
            }
            if ur {
                canvas.fill_rect(mid_x, 0, width, mid_y);
            }
            if ll {
                canvas.fill_rect(0, mid_y, mid_x, height);
            }
            if lr {
                canvas.fill_rect(mid_x, mid_y, width, height);
            }
        }
    }
}

// ---------- 盲文 ----------

/// 两列四行八个点：位 0–2 左列上三行、位 3–5 右列上三行、位 6/7 左右列最下一行。
fn braille(canvas: &mut Canvas, bits: u8) {
    const DOTS: [(f32, f32); 8] = [
        (0.0, 0.0),
        (0.0, 1.0),
        (0.0, 2.0),
        (1.0, 0.0),
        (1.0, 1.0),
        (1.0, 2.0),
        (0.0, 3.0),
        (1.0, 3.0),
    ];
    let (w, h) = (canvas.w(), canvas.h());
    let radius = (w / 4.0).min(h / 8.0) * 0.7;
    for (bit, (col, row)) in DOTS.iter().enumerate() {
        if bits & (1 << bit) == 0 {
            continue;
        }
        let cx = w * (col * 2.0 + 1.0) / 4.0;
        let cy = h * (row * 2.0 + 1.0) / 8.0;
        canvas.fill_shape(|x, y| (x - cx).powi(2) + (y - cy).powi(2) <= radius * radius);
    }
}

// ---------- Powerline ----------

fn powerline(canvas: &mut Canvas, code: u32) {
    let (w, h) = (canvas.w(), canvas.h());
    let half = canvas.light() as f32 / 2.0;
    let middle = h / 2.0;
    // 到线段 (x0,y0)–(x1,y1) 的距离不超过半线宽。
    let near = move |x: f32, y: f32, (x0, y0): (f32, f32), (x1, y1): (f32, f32)| {
        let (dx, dy) = (x1 - x0, y1 - y0);
        let t = (((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
        let (px, py) = (x0 + t * dx - x, y0 + t * dy - y);
        (px * px + py * py).sqrt() <= half
    };
    // 椭圆 (x-cx)²/rx² + (y-middle)²/ry² 的归一化半径。
    let ellipse = move |x: f32, y: f32, cx: f32| {
        (((x - cx) / w).powi(2) + ((y - middle) / middle).powi(2)).sqrt()
    };
    match code {
        0xe0b0 => canvas.fill_shape(|x, y| x / w <= 1.0 - (y - middle).abs() / middle),
        0xe0b2 => canvas.fill_shape(|x, y| (w - x) / w <= 1.0 - (y - middle).abs() / middle),
        0xe0b1 => canvas.fill_shape(|x, y| {
            near(x, y, (0.0, 0.0), (w, middle)) || near(x, y, (w, middle), (0.0, h))
        }),
        0xe0b3 => canvas.fill_shape(|x, y| {
            near(x, y, (w, 0.0), (0.0, middle)) || near(x, y, (0.0, middle), (w, h))
        }),
        0xe0b4 => canvas.fill_shape(|x, y| ellipse(x, y, 0.0) <= 1.0),
        0xe0b6 => canvas.fill_shape(|x, y| ellipse(x, y, w) <= 1.0),
        0xe0b5 => {
            canvas.fill_shape(|x, y| ((ellipse(x, y, 0.0) - 1.0) * w.min(middle)).abs() <= half)
        }
        0xe0b7 => {
            canvas.fill_shape(|x, y| ((ellipse(x, y, w) - 1.0) * w.min(middle)).abs() <= half)
        }
        0xe0b8 => canvas.fill_shape(|x, y| x / w <= y / h),
        0xe0ba => canvas.fill_shape(|x, y| (w - x) / w <= y / h),
        0xe0bc => canvas.fill_shape(|x, y| x / w + y / h <= 1.0),
        0xe0be => canvas.fill_shape(|x, y| (w - x) / w + y / h <= 1.0),
        0xe0b9 | 0xe0bf => canvas.fill_shape(|x, y| near(x, y, (0.0, 0.0), (w, h))),
        _ => canvas.fill_shape(|x, y| near(x, y, (w, 0.0), (0.0, h))),
    }
}

#[cfg(test)]
#[path = "sprite_tests.rs"]
mod tests;
