//! 平台光栅器的 CoreText 实现：字体栈（内置 JetBrains Mono、几何字形）画不了的字素簇（中日韩、彩色 emoji）
//! 交给 CoreText。CTLine 自带系统级回退（PingFang、Apple Color Emoji），所以不用把几十 MB 的系统字体读进来，
//! 也就不用处理 .ttc 的字体索引（SIGO-184 给 190 的提醒）。粗 / 斜体原型不区分（偏差）。

use std::ffi::c_void;
use std::ptr;

use objc2_core_foundation::{
    CFAttributedString, CFBoolean, CFDictionary, CFRetained, CFString, CFType,
};
use objc2_core_graphics::{CGBitmapContextCreate, CGColorSpace, CGContext, CGImageAlphaInfo};
use objc2_core_text::{
    CTFont, CTLine, kCTFontAttributeName, kCTForegroundColorFromContextAttributeName,
};
use sigo_terminal_renderer::atlas::{Bitmap, GlyphStyle, Rasterizer};

pub struct CoreTextRasterizer {
    font: CFRetained<CTFont>,
    /// 格内基线（设备像素，自格顶向下）。
    baseline: f64,
}

impl CoreTextRasterizer {
    pub fn new(font_size: f32, dpr: f32, baseline: f32) -> Self {
        let name = CFString::from_static_str("Menlo");
        // SAFETY: matrix 传空指针表示单位变换。
        let font = unsafe { CTFont::with_name(&name, f64::from(font_size * dpr), ptr::null()) };
        Self {
            font,
            baseline: f64::from(baseline * dpr),
        }
    }
}

/// 白字画出来的像素里有明显非白的颜色就是彩色字形（emoji），与 web.rs 同一判据。
fn is_colored(rgba: &[u8]) -> bool {
    rgba.as_chunks::<4>().0.iter().any(|&[r, g, b, a]| {
        // 预乘过的白字每个分量都等于 alpha；彩色字形的分量明显小于 alpha。
        a > 32 && u16::from(r.min(g).min(b)) * 8 < u16::from(a) * 7
    })
}

impl Rasterizer for CoreTextRasterizer {
    fn rasterize(
        &mut self,
        text: &str,
        _style: GlyphStyle,
        width: u16,
        height: u16,
    ) -> Option<Bitmap> {
        let (w, h) = (usize::from(width), usize::from(height));
        if w == 0 || h == 0 {
            return None;
        }
        let mut rgba = vec![0u8; w * h * 4];
        let space = CGColorSpace::new_device_rgb()?;
        // SAFETY: rgba 有 w*h*4 字节、每行 w*4，活到 context 用完（本函数内）。
        let context: CFRetained<CGContext> = unsafe {
            CGBitmapContextCreate(
                rgba.as_mut_ptr().cast::<c_void>(),
                w,
                h,
                8,
                w * 4,
                Some(&space),
                CGImageAlphaInfo::PremultipliedLast.0,
            )
        }?;
        CGContext::set_rgb_fill_color(Some(&context), 1.0, 1.0, 1.0, 1.0);
        CGContext::set_should_smooth_fonts(Some(&context), false);
        let string = CFString::from_str(text);
        let keys: [&CFString; 2] = [
            // SAFETY: CoreText 导出的常量键，进程内常驻。
            unsafe { kCTFontAttributeName },
            // SAFETY: 同上。
            unsafe { kCTForegroundColorFromContextAttributeName },
        ];
        let values: [&CFType; 2] = [self.font.as_ref(), CFBoolean::new(true).as_ref()];
        let attributes = CFDictionary::<CFString, CFType>::from_slices(&keys, &values);
        // SAFETY: 字符串与属性字典都是合法的 CF 对象。
        let attributed =
            unsafe { CFAttributedString::new(None, Some(&string), Some(attributes.as_opaque())) }?;
        // SAFETY: 属性字符串合法。
        let line = unsafe { CTLine::with_attributed_string(&attributed) };
        // CG 原点在左下：基线离格顶 baseline，即离底 h - baseline。
        CGContext::set_text_position(Some(&context), 0.0, h as f64 - self.baseline);
        // SAFETY: line 与 context 都活着。
        unsafe { line.draw(&context) };
        drop(context);
        let color = is_colored(&rgba);
        let data: Vec<u8> = if color {
            rgba
        } else {
            rgba.as_chunks::<4>()
                .0
                .iter()
                .map(|pixel| pixel[3])
                .collect()
        };
        if data.iter().all(|value| *value == 0) {
            return None;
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
