//! wasm 形态：在 Worker 里用 WebGPU 画 OffscreenCanvas（ADR-0018）。JS 侧见 `src/worker.ts`。
//!
//! 字形由 Rust 字体栈整形、光栅（[`crate::font`]，SIGO-184：内置 JetBrains Mono + 主线程经 `queryLocalFonts`
//! 交来的本机字体，几何字形按格子画）；字体栈里没有的字素簇（中日韩、彩色 emoji、读不到字节的本机字体）
//! 由同一 Worker 里的 OffscreenCanvas 2D 用浏览器字体栈光栅，读回后进图集（彩色的进彩色页）。

use js_sys::{Function, Object, Promise, Reflect};
use wasm_bindgen::prelude::*;
use web_sys::{OffscreenCanvas, OffscreenCanvasRenderingContext2d};

use crate::atlas::{Atlas, Bitmap, GlyphStyle, Rasterizer};
use crate::color::{Rgb, Theme};
use crate::font::{FontStack, premultiply};
use crate::gpu::{GpuRenderer, request_device};
use crate::grid::{Applied, Grid};
use crate::scene::{CursorLook, CursorStyle, Inputs, Metrics, Scene};

fn js_error(message: impl std::fmt::Display) -> JsError {
    JsError::new(&message.to_string())
}

fn js_value_error(value: JsValue) -> JsError {
    js_error(value.as_string().unwrap_or_else(|| format!("{value:?}")))
}

fn method(target: &JsValue, name: &str) -> Result<Function, JsError> {
    Reflect::get(target, &name.into())
        .map_err(js_value_error)?
        .dyn_into::<Function>()
        .map_err(|_| js_error(format!("缺少方法 {name}")))
}

/// 浏览器偏好的画布格式（`navigator.gpu.getPreferredCanvasFormat()`，Worker 里同样可用）。
fn preferred_format() -> Result<(wgpu::TextureFormat, &'static str), JsError> {
    let navigator = Reflect::get(&js_sys::global(), &"navigator".into()).map_err(js_value_error)?;
    let gpu = Reflect::get(&navigator, &"gpu".into()).map_err(js_value_error)?;
    if gpu.is_undefined() {
        return Err(js_error("没有 WebGPU（navigator.gpu）"));
    }
    let name = method(&gpu, "getPreferredCanvasFormat")?
        .call0(&gpu)
        .map_err(js_value_error)?;
    Ok(match name.as_string().as_deref() {
        Some("rgba8unorm") => (wgpu::TextureFormat::Rgba8Unorm, "rgba8unorm"),
        _ => (wgpu::TextureFormat::Bgra8Unorm, "bgra8unorm"),
    })
}

/// 一块 WebGPU 画布：自己管 GPUCanvasContext，不用 wgpu 的 Surface——wgpu 每次 configure 都会给画布重设
/// 宽高，而 WebKit 里 Worker 一旦改过 OffscreenCanvas 的宽高，WebGPU 画面就不再上屏（Playwright WebKit 27.2
/// 实测，连同尺寸重设也一样）。画布尺寸只由主线程在转交前定。
struct CanvasTarget {
    canvas: OffscreenCanvas,
    context: JsValue,
    get_current_texture: Function,
}

impl CanvasTarget {
    fn new(canvas: OffscreenCanvas, device: &wgpu::Device, format: &str) -> Result<Self, JsError> {
        let context = canvas
            .get_context("webgpu")
            .map_err(js_value_error)?
            .ok_or_else(|| js_error("画布取不到 webgpu 上下文"))?;
        let raw_device = device
            .as_webgpu()
            .ok_or_else(|| js_error("设备不在 WebGPU 后端上"))?;
        let configuration = Object::new();
        Reflect::set(&configuration, &"device".into(), raw_device).map_err(js_value_error)?;
        Reflect::set(&configuration, &"format".into(), &format.into()).map_err(js_value_error)?;
        Reflect::set(&configuration, &"alphaMode".into(), &"opaque".into())
            .map_err(js_value_error)?;
        Reflect::set(
            &configuration,
            &"usage".into(),
            &f64::from(wgpu::TextureUsages::RENDER_ATTACHMENT.bits()).into(),
        )
        .map_err(js_value_error)?;
        method(&context, "configure")?
            .call1(&context, &configuration)
            .map_err(js_value_error)?;
        let get_current_texture = method(&context, "getCurrentTexture")?;
        Ok(Self {
            canvas,
            context: context.into(),
            get_current_texture,
        })
    }

    /// 这一帧的画面纹理，包成 wgpu 纹理。
    fn current(
        &self,
        device: &wgpu::Device,
        format: wgpu::TextureFormat,
    ) -> Result<wgpu::Texture, JsError> {
        let texture = self
            .get_current_texture
            .call0(&self.context)
            .map_err(js_value_error)?
            .unchecked_into::<wgpu::webgpu::GpuTexture>();
        Ok(device.create_texture_from_webgpu_handle(
            texture,
            &wgpu::TextureDescriptor {
                label: Some("canvas"),
                size: wgpu::Extent3d {
                    width: self.canvas.width().max(1),
                    height: self.canvas.height().max(1),
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
            },
            None,
        ))
    }
}

struct CanvasRasterizer {
    canvas: OffscreenCanvas,
    context: OffscreenCanvasRenderingContext2d,
    font_family: String,
    font_size: f32,
    baseline: f32,
    dpr: f32,
}

impl CanvasRasterizer {
    fn new() -> Result<Self, JsValue> {
        let canvas = OffscreenCanvas::new(64, 64)?;
        // 每个新字形都要读回像素：willReadFrequently 让画布留在 CPU 上，读回不用等 GPU。
        let options = Object::new();
        Reflect::set(&options, &"willReadFrequently".into(), &JsValue::TRUE)?;
        let context = canvas
            .get_context_with_context_options("2d", &options)?
            .ok_or_else(|| JsValue::from_str("取不到 2d 上下文"))?
            .dyn_into::<OffscreenCanvasRenderingContext2d>()?;
        // macOS 上 Chromium 的 canvas 文字默认走 CoreText 笔画加粗；现有渲染器在可见画布上用
        // `-webkit-font-smoothing: antialiased` 关掉它。Worker 里的画布没有样式，geometricPrecision 得到同样的
        // 灰阶抗锯齿（实测墨量与 antialiased 逐值相同）；不认这个属性的浏览器忽略它。
        Reflect::set(
            &context,
            &"textRendering".into(),
            &"geometricPrecision".into(),
        )?;
        Ok(Self {
            canvas,
            context,
            font_family: "monospace".into(),
            font_size: 15.0,
            baseline: 13.0,
            dpr: 1.0,
        })
    }
}

/// 白字画出来的像素是不是彩色的（emoji）：有不透明像素的颜色明显不是白色。
fn is_colored(rgba: &[u8]) -> bool {
    rgba.as_chunks::<4>().0.iter().any(|pixel| {
        let [r, g, b, a] = *pixel;
        a > 32 && (r.min(g).min(b) < 224)
    })
}

impl Rasterizer for CanvasRasterizer {
    fn rasterize(
        &mut self,
        text: &str,
        style: GlyphStyle,
        width: u16,
        height: u16,
    ) -> Option<Bitmap> {
        let (w, h) = (u32::from(width), u32::from(height));
        if self.canvas.width() < w || self.canvas.height() < h {
            self.canvas.set_width(self.canvas.width().max(w));
            self.canvas.set_height(self.canvas.height().max(h));
        }
        let context = &self.context;
        let dpr = f64::from(self.dpr);
        let _ = context.set_transform(1.0, 0.0, 0.0, 1.0, 0.0, 0.0);
        context.clear_rect(0.0, 0.0, f64::from(w), f64::from(h));
        // 与 CanvasRenderer 相同：画布按 DPR 缩放，字体按 CSS 像素，基线在格内 baseline 处。
        let _ = context.set_transform(dpr, 0.0, 0.0, dpr, 0.0, 0.0);
        let italic = if style.italic() { "italic " } else { "" };
        let bold = if style.bold() { "bold " } else { "" };
        context.set_font(&format!(
            "{italic}{bold}{}px {}",
            self.font_size, self.font_family
        ));
        context.set_text_baseline("alphabetic");
        context.set_text_align("left");
        context.set_fill_style_str("#ffffff");
        context
            .fill_text(text, 0.0, f64::from(self.baseline))
            .ok()?;
        let image = context
            .get_image_data(0.0, 0.0, f64::from(w), f64::from(h))
            .ok()?;
        let mut rgba = image.data().0;
        let color = is_colored(&rgba);
        let data = if color {
            premultiply(&mut rgba);
            rgba
        } else {
            rgba.as_chunks::<4>()
                .0
                .iter()
                .map(|pixel| pixel[3])
                .collect()
        };
        if !color && data.iter().all(|alpha| *alpha == 0) {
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

/// Worker 里的一个窗格渲染器。
#[wasm_bindgen]
pub struct WebRenderer {
    target: CanvasTarget,
    format_name: &'static str,
    gpu: GpuRenderer,
    grid: Grid,
    scene: Scene,
    atlas: Atlas,
    fonts: FontStack,
    rasterizer: CanvasRasterizer,
    theme: Theme,
    metrics: Metrics,
    cursor: CursorLook,
}

#[wasm_bindgen]
impl WebRenderer {
    /// 在 OffscreenCanvas 上建 WebGPU 设备与管线；没有 WebGPU 适配器时拒绝（调用方回退到现有渲染器）。
    pub async fn create(canvas: OffscreenCanvas) -> Result<WebRenderer, JsError> {
        static HOOK: std::sync::Once = std::sync::Once::new();
        HOOK.call_once(|| {
            std::panic::set_hook(Box::new(|info| {
                web_sys::console::error_1(&format!("渲染器 panic：{info}").into());
            }));
        });
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::BROWSER_WEBGPU,
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        });
        let (format, format_name) = preferred_format()?;
        let (device, queue) = request_device(&instance).await.map_err(js_error)?;
        let gpu = GpuRenderer::new(device, queue, format);
        let target = CanvasTarget::new(canvas, gpu.device(), format_name)?;
        let metrics = Metrics::default();
        let (atlas_initial, atlas_limit) = gpu.atlas_sizes();
        Ok(WebRenderer {
            target,
            format_name,
            gpu,
            grid: Grid::default(),
            scene: Scene::default(),
            atlas: Atlas::new(atlas_initial, atlas_limit),
            fonts: FontStack::new(),
            rasterizer: CanvasRasterizer::new().map_err(|error| js_error(format!("{error:?}")))?,
            theme: Theme::default(),
            metrics,
            cursor: CursorLook::default(),
        })
    }

    /// 字体与格子度量（CSS 像素，取自主线程 CanvasRenderer.getMetrics）与 DPR。变了就清空图集、整屏重画。
    #[wasm_bindgen(js_name = setMetrics)]
    pub fn set_metrics(
        &mut self,
        cell_width: f32,
        cell_height: f32,
        baseline: f32,
        dpr: f32,
        font_size: f32,
        font_family: String,
    ) {
        let metrics = Metrics {
            cell_width,
            cell_height,
            baseline,
            dpr,
        };
        let raster = &self.rasterizer;
        if metrics == self.metrics
            && font_size == raster.font_size
            && font_family == raster.font_family
        {
            return;
        }
        self.metrics = metrics;
        self.rasterizer.font_size = font_size;
        self.rasterizer.font_family = font_family;
        self.rasterizer.baseline = baseline;
        self.rasterizer.dpr = dpr;
        self.fonts.set_size(font_size * dpr);
        self.fonts.set_families(&self.rasterizer.font_family);
        self.atlas.reset();
        self.grid.invalidate();
    }

    /// 登记一个本机字体文件（主线程经 `queryLocalFonts` 读出的字节）。`style`：1 粗体、2 斜体。
    /// 字节不是可用字体时抛错（调用方跳过这一个）。
    #[wasm_bindgen(js_name = addFont)]
    pub fn add_font(&mut self, bytes: Vec<u8>, family: &str, style: u8) -> Result<(), JsError> {
        self.fonts
            .add_face(bytes, family, style)
            .map_err(js_error)?;
        self.atlas.reset();
        self.grid.invalidate();
        Ok(())
    }

    /// 去掉全部本机字体（换字体设置时由主线程重新登记）。
    #[wasm_bindgen(js_name = clearFonts)]
    pub fn clear_fonts(&mut self) {
        self.fonts.clear_local();
        self.atlas.reset();
        self.grid.invalidate();
    }

    /// 主题色（0xRRGGBB）：默认前景、窗格底色、光标色与 16 色调色板。与渲染端镜像相同，前景与调色板的
    /// 0 表示「主题没给」，用默认值（前景 0xcccccc、xterm 16 色）。
    #[wasm_bindgen(js_name = setTheme)]
    pub fn set_theme(&mut self, foreground: u32, background: u32, cursor: u32, palette: &[u32]) {
        let mut theme = Theme {
            foreground: Rgb::from_u32(if foreground == 0 {
                0xcccccc
            } else {
                foreground
            }),
            background: Rgb::from_u32(background),
            cursor: Rgb::from_u32(cursor),
            ..Theme::default()
        };
        for (slot, value) in theme.palette.iter_mut().zip(palette) {
            if *value != 0 {
                *slot = Rgb::from_u32(*value);
            }
        }
        if theme != self.theme {
            self.theme = theme;
            self.grid.invalidate();
        }
    }

    /// 字体加载完成等字形会变的场合：清空图集，整屏重新光栅。
    #[wasm_bindgen(js_name = resetGlyphs)]
    pub fn reset_glyphs(&mut self) {
        self.atlas.reset();
        self.grid.invalidate();
    }

    /// 光标外观：0 实心块、1 竖线、2 下划线；失焦画空心框。
    #[wasm_bindgen(js_name = setCursor)]
    pub fn set_cursor(&mut self, style: u8, focused: bool) {
        let style = match style {
            1 => CursorStyle::Bar,
            2 => CursorStyle::Underline,
            _ => CursorStyle::Block,
        };
        self.cursor = CursorLook { style, focused };
    }

    /// 应用一份差分帧，返回帧类型（1 快照、2 增量、3 尺寸）。坏帧抛错，调用方结束订阅。
    #[wasm_bindgen(js_name = applyFrame)]
    pub fn apply_frame(&mut self, bytes: &[u8]) -> Result<u8, JsError> {
        Ok(match self.grid.apply(bytes).map_err(js_error)? {
            Applied::Snapshot => 1,
            Applied::Delta => 2,
            Applied::Size => 3,
        })
    }

    pub fn cols(&self) -> u16 {
        self.grid.cols()
    }

    pub fn rows(&self) -> u16 {
        self.grid.rows()
    }

    /// 换画布：主线程按新尺寸建好画布再交过来（Worker 不改画布尺寸，见 [`CanvasTarget`]）。
    #[wasm_bindgen(js_name = setCanvas)]
    pub fn set_canvas(&mut self, canvas: OffscreenCanvas) -> Result<(), JsError> {
        self.target = CanvasTarget::new(canvas, self.gpu.device(), self.format_name)?;
        Ok(())
    }

    /// 画一帧：重建脏行，只上传变了的实例与新字形，画到画布的当前纹理并提交（Worker 任务结束时上屏）。
    /// 画布尺寸由主线程定，格子超出画布的部分被裁掉。
    pub fn render(&mut self) -> Result<(), JsError> {
        let update = self.scene.update(
            &mut self.grid,
            &mut Inputs {
                theme: &self.theme,
                metrics: self.metrics,
                cursor: self.cursor,
                atlas: &mut self.atlas,
                fonts: &mut self.fonts,
                rasterizer: &mut self.rasterizer,
            },
        );
        self.gpu.upload_glyphs(&mut self.atlas);
        self.gpu.upload_instances(&self.scene, &update);
        let texture = self.target.current(self.gpu.device(), self.gpu.format())?;
        self.gpu
            .draw(&texture, self.theme.background, &self.metrics);
        Ok(())
    }

    /// 取走 GPU 设备报上来的错误（校验错误、设备丢失）；没有就是 undefined。
    #[wasm_bindgen(js_name = takeError)]
    pub fn take_error(&self) -> Option<String> {
        self.gpu.take_error()
    }

    /// 已提交的 GPU 工作全部完成时兑现（测量每帧真实耗时用）。
    #[wasm_bindgen(js_name = gpuIdle)]
    pub fn gpu_idle(&self) -> Promise {
        match self.gpu.queue().as_webgpu() {
            Some(queue) => queue.on_submitted_work_done().unchecked_into(),
            None => Promise::resolve(&JsValue::UNDEFINED),
        }
    }
}
