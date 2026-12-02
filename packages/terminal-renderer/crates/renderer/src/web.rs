//! wasm 形态：在 Worker 里用 WebGPU 画 OffscreenCanvas（ADR-0018）。JS 侧见 `src/worker.ts`。
//!
//! 一个 Worker 一个 [`WebDevice`]（一个 GPUDevice、一套管线），每个窗格一个 [`WebRenderer`]，各自一块画布
//! （SIGO-187）。没有 WebGPU 时回退 WebGL2：GL 上下文跟画布绑定。主区单画布（[`WebSurface::create_webgl2`]，
//! SIGO-286/292）一块画布一个 GL 上下文，全部窗格与共用图集都在上面；独立画布的窗格（Host 路径、单个终端页）
//! 仍各自一个设备（[`WebRenderer::create_webgl2`]），随 Host 路径在 SIGO-295 收口。画布尺寸由 wgpu 的 Surface 设定。
//!
//! 字形由 Rust 字体栈整形、光栅（[`crate::font`]，SIGO-184：内置 JetBrains Mono + 主线程经 `queryLocalFonts`
//! 交来的本机字体，几何字形按格子画）；字体栈里没有的字素簇（中日韩、彩色 emoji、读不到字节的本机字体）
//! 由同一 Worker 里的 OffscreenCanvas 2D 用浏览器字体栈光栅，读回后进图集（彩色的进彩色页）。

use std::cell::RefCell;
use std::rc::{Rc, Weak};
use std::sync::Arc;

use js_sys::{Function, Object, Promise, Reflect};
use wasm_bindgen::prelude::*;
use web_sys::{HtmlCanvasElement, OffscreenCanvas, OffscreenCanvasRenderingContext2d};

use crate::atlas::{Atlas, Bitmap, GlyphStyle, Rasterizer};
use crate::color::{Rgb, Theme};
use crate::font::{FontStack, premultiply};
use crate::gpu::{GpuRenderer, GpuShared, request_device};
use crate::gpu_glyphs::GlyphPages;
use crate::grid::{Applied, Grid};
use crate::overlay::{LinkSpan, Overlay, Scrollbar, SelectionColors, Span};
use crate::scene::{CursorLook, CursorStyle, Inputs, Metrics, Scene};

fn js_error(message: impl std::fmt::Display) -> JsError {
    JsError::new(&message.to_string())
}

fn js_value_error(value: JsValue) -> JsError {
    js_error(value.as_string().unwrap_or_else(|| format!("{value:?}")))
}

fn clamp_u16(value: u32) -> u16 {
    u16::try_from(value).unwrap_or(u16::MAX)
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
///
/// 画布可以是 OffscreenCanvas（Worker 里，或主线程转出来的），也可以是页面里的 `<canvas>`（主线程提交，SIGO-286）。
struct CanvasTarget {
    canvas: JsValue,
    context: JsValue,
    get_current_texture: Function,
}

/// 画布的像素宽高（OffscreenCanvas 与 `<canvas>` 都有 width / height）。
fn canvas_size(canvas: &JsValue) -> (u32, u32) {
    let read = |name: &str| {
        Reflect::get(canvas, &name.into())
            .ok()
            .and_then(|value| value.as_f64())
            .map_or(1, |value| value.max(1.0) as u32)
    };
    (read("width"), read("height"))
}

impl CanvasTarget {
    fn new(canvas: JsValue, device: &wgpu::Device, format: &str) -> Result<Self, JsError> {
        Self::with_alpha(canvas, device, format, "opaque")
    }

    /// `alpha`：`opaque`（一窗格一块画布）或 `premultiplied`（单画布：窗格之外透明，露出页面）。
    fn with_alpha(
        canvas: JsValue,
        device: &wgpu::Device,
        format: &str,
        alpha: &str,
    ) -> Result<Self, JsError> {
        let get_context = method(&canvas, "getContext")?;
        let context = get_context
            .call1(&canvas, &"webgpu".into())
            .map_err(js_value_error)?;
        if context.is_null() || context.is_undefined() {
            return Err(js_error("画布取不到 webgpu 上下文"));
        }
        let raw_device = device
            .as_webgpu()
            .ok_or_else(|| js_error("设备不在 WebGPU 后端上"))?;
        let configuration = Object::new();
        Reflect::set(&configuration, &"device".into(), raw_device).map_err(js_value_error)?;
        Reflect::set(&configuration, &"format".into(), &format.into()).map_err(js_value_error)?;
        Reflect::set(&configuration, &"alphaMode".into(), &alpha.into()).map_err(js_value_error)?;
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
            context,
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
        let (width, height) = canvas_size(&self.canvas);
        Ok(device.create_texture_from_webgpu_handle(
            texture,
            &wgpu::TextureDescriptor {
                label: Some("canvas"),
                size: wgpu::Extent3d {
                    width,
                    height,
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

fn install_panic_hook() {
    static HOOK: std::sync::Once = std::sync::Once::new();
    HOOK.call_once(|| {
        std::panic::set_hook(Box::new(|info| {
            web_sys::console::error_1(&format!("渲染器 panic：{info}").into());
        }));
    });
}

/// 一个 Worker 的 WebGPU 设备：全部窗格共用设备、队列与管线（SIGO-187）。
#[wasm_bindgen]
pub struct WebDevice {
    shared: GpuShared,
    format_name: &'static str,
}

#[wasm_bindgen]
impl WebDevice {
    /// 建 WebGPU 设备与管线；没有 WebGPU 适配器时拒绝（调用方回退 WebGL2）。
    pub async fn create() -> Result<WebDevice, JsError> {
        install_panic_hook();
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::BROWSER_WEBGPU,
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        });
        let (format, format_name) = preferred_format()?;
        let (_adapter, device, queue) = request_device(&instance, None).await.map_err(js_error)?;
        Ok(WebDevice {
            shared: GpuShared::new(device, queue, format),
            format_name,
        })
    }

    /// 在这个设备上给一块画布建窗格渲染器。
    pub fn pane(&self, canvas: OffscreenCanvas) -> Result<WebRenderer, JsError> {
        let target = CanvasTarget::new(canvas.into(), self.shared.device(), self.format_name)?;
        WebRenderer::new(
            Target::Canvas {
                target,
                format_name: self.format_name,
            },
            &self.shared,
            None,
        )
    }

    /// 单画布（SIGO-286）：在这个设备上给一块画布（OffscreenCanvas 或 `<canvas>`）建共用画面，全部窗格画在上面。
    pub fn surface(&self, canvas: JsValue) -> Result<WebSurface, JsError> {
        let target = CanvasTarget::with_alpha(
            canvas,
            self.shared.device(),
            self.format_name,
            "premultiplied",
        )?;
        Ok(WebSurface {
            shared: self.shared.clone(),
            target: SurfaceTarget::Canvas {
                target,
                format_name: self.format_name,
            },
            registry: Rc::default(),
            frame: None,
        })
    }

    /// 取走设备报上来的错误（校验错误、设备丢失）；没有就是 undefined。设备共用，错误归全部窗格。
    #[wasm_bindgen(js_name = takeError)]
    pub fn take_error(&self) -> Option<String> {
        self.shared.take_error()
    }

    /// 已提交的 GPU 工作全部完成时兑现（测量每帧真实耗时用）。
    #[wasm_bindgen(js_name = gpuIdle)]
    pub fn gpu_idle(&self) -> Promise {
        gpu_idle(&self.shared)
    }
}

fn gpu_idle(shared: &GpuShared) -> Promise {
    match shared.queue().as_webgpu() {
        Some(queue) => queue.on_submitted_work_done().unchecked_into(),
        // WebGL2：提交即同步执行到 GL 命令流，没有可等的完成信号。
        None => Promise::resolve(&JsValue::UNDEFINED),
    }
}

/// 一个窗格画到哪里。
enum Target {
    /// WebGPU：自己管 GPUCanvasContext（见 [`CanvasTarget`]），画布尺寸由主线程定，换尺寸就换画布。
    Canvas {
        target: CanvasTarget,
        format_name: &'static str,
    },
    /// WebGL2 回退：wgpu 的 Surface 管画布，尺寸由 [`WebRenderer::resize`] 设定。
    Surface {
        surface: wgpu::Surface<'static>,
        config: wgpu::SurfaceConfiguration,
    },
    /// 单画布上的窗格（SIGO-286）：自己不持有画布，由 [`WebSurface::draw_pane`] 画进共用画面。
    Shared { backend: &'static str },
}

/// 一本机字体文件（主线程经 `queryLocalFonts` 读出），Worker 里登记一次，各窗格共用同一份字节。
#[wasm_bindgen]
pub struct LocalFont {
    bytes: Arc<[u8]>,
    family: String,
    style: u8,
}

#[wasm_bindgen]
impl LocalFont {
    #[wasm_bindgen(constructor)]
    pub fn new(bytes: Vec<u8>, family: String, style: u8) -> LocalFont {
        LocalFont {
            bytes: Arc::from(bytes),
            family,
            style,
        }
    }
}

/// Worker 里的一个窗格渲染器。
#[wasm_bindgen]
pub struct WebRenderer {
    target: Target,
    gpu: GpuRenderer,
    grid: Grid,
    scene: Scene,
    /// 字形图集、字体栈与浏览器字形光栅：单画布上同一字形度量的窗格共用（SIGO-286）。
    glyphs: Rc<RefCell<GlyphCache>>,
    /// 单画布的图集登记表；独立画布的窗格为 None（自己一份图集）。
    registry: Option<Rc<RefCell<Registry>>>,
    /// 上次建场景时图集的清空次数：别的窗格清空过图集就整屏重建。
    glyph_generation: u64,
    /// 刚换到另一份图集：下一帧重建字形绑定组。
    glyphs_switched: bool,
    theme: Theme,
    metrics: Metrics,
    cursor: CursorLook,
    overlay: Overlay,
}

impl WebRenderer {
    fn new(
        target: Target,
        shared: &GpuShared,
        registry: Option<Rc<RefCell<Registry>>>,
    ) -> Result<WebRenderer, JsError> {
        let glyphs = Rc::new(RefCell::new(GlyphCache::new(shared, None)?));
        let gpu = GpuRenderer::new(shared, &glyphs.borrow().pages);
        Ok(WebRenderer {
            target,
            gpu,
            grid: Grid::default(),
            scene: Scene::default(),
            glyphs,
            registry,
            glyph_generation: 0,
            glyphs_switched: false,
            theme: Theme::default(),
            metrics: Metrics::default(),
            cursor: CursorLook::default(),
            overlay: Overlay::default(),
        })
    }
}

#[wasm_bindgen]
impl WebRenderer {
    /// WebGL2 回退：在这块画布上建自己的 GL 设备与管线（GL 上下文跟画布绑定，不能跨窗格共用）。
    #[wasm_bindgen(js_name = createWebgl2)]
    pub async fn create_webgl2(canvas: OffscreenCanvas) -> Result<WebRenderer, JsError> {
        install_panic_hook();
        let (width, height) = (canvas.width().max(1), canvas.height().max(1));
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::GL,
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        });
        let surface = instance
            .create_surface(wgpu::SurfaceTarget::OffscreenCanvas(canvas))
            .map_err(|error| js_error(format!("取不到 WebGL2 画布：{error}")))?;
        let (adapter, device, queue) = request_device(&instance, Some(&surface))
            .await
            .map_err(js_error)?;
        let capabilities = surface.get_capabilities(&adapter);
        // 着色器在 gamma 空间混色：取非 sRGB 格式（与 WebGPU 路径、Canvas 2D 合成一致）。
        let format = capabilities
            .formats
            .iter()
            .copied()
            .find(|format| !format.is_srgb())
            .or_else(|| capabilities.formats.first().copied())
            .ok_or_else(|| js_error("WebGL2 画布没有可用格式"))?;
        let mut config = surface
            .get_default_config(&adapter, width, height)
            .ok_or_else(|| js_error("WebGL2 画布不能配置"))?;
        config.format = format;
        config.view_formats = vec![];
        if capabilities
            .alpha_modes
            .contains(&wgpu::CompositeAlphaMode::Opaque)
        {
            config.alpha_mode = wgpu::CompositeAlphaMode::Opaque;
        }
        surface.configure(&device, &config);
        let shared = GpuShared::new(device, queue, format);
        WebRenderer::new(Target::Surface { surface, config }, &shared, None)
    }

    /// 后端名：`webgpu` 或 `webgl2`。
    pub fn backend(&self) -> String {
        match self.target {
            Target::Canvas { .. } => "webgpu".into(),
            Target::Surface { .. } => "webgl2".into(),
            Target::Shared { backend } => backend.into(),
        }
    }

    /// 字体与格子度量（CSS 像素，取自主线程 CanvasRenderer.getMetrics）与 DPR。变了就换图集、整屏重画：独立画布
    /// 的窗格清空自己的图集；单画布上的窗格换到同一度量的共用图集（没有就新建一份）。返回 true 表示换到了一份
    /// 新建的图集，调用方要给它登记本机字体。
    #[wasm_bindgen(js_name = setMetrics)]
    pub fn set_metrics(
        &mut self,
        cell_width: f32,
        cell_height: f32,
        baseline: f32,
        dpr: f32,
        font_size: f32,
        font_family: String,
    ) -> Result<bool, JsError> {
        let metrics = Metrics {
            cell_width,
            cell_height,
            baseline,
            dpr,
        };
        let key = GlyphSetKey {
            metrics,
            font_size,
            font_family,
        };
        if metrics == self.metrics && self.glyphs.borrow().key.as_ref() == Some(&key) {
            return Ok(false);
        }
        self.metrics = metrics;
        self.grid.invalidate();
        let Some(registry) = &self.registry else {
            self.glyphs.borrow_mut().configure(key);
            return Ok(false);
        };
        let (glyphs, fresh) = registry.borrow_mut().glyphs(key, self.gpu.shared())?;
        self.glyphs = glyphs;
        self.glyphs_switched = true;
        Ok(fresh)
    }

    /// 登记一个本机字体（Worker 里建一次的 [`LocalFont`]，字节各窗格共用）。不是可用字体时抛错（调用方跳过）。
    #[wasm_bindgen(js_name = addFont)]
    pub fn add_font(&mut self, font: &LocalFont) -> Result<(), JsError> {
        let mut glyphs = self.glyphs.borrow_mut();
        glyphs
            .fonts
            .add_shared_face(Arc::clone(&font.bytes), &font.family, font.style)
            .map_err(js_error)?;
        glyphs.atlas.reset();
        self.grid.invalidate();
        Ok(())
    }

    /// 去掉全部本机字体（换字体设置时由主线程重新登记）。
    #[wasm_bindgen(js_name = clearFonts)]
    pub fn clear_fonts(&mut self) {
        let mut glyphs = self.glyphs.borrow_mut();
        glyphs.fonts.clear_local();
        glyphs.atlas.reset();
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
        self.glyphs.borrow_mut().atlas.reset();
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

    /// 选区底色与字色（0xRRGGBB，主题的 selectionBackground / selectionForeground）。
    #[wasm_bindgen(js_name = setSelectionColors)]
    pub fn set_selection_colors(&mut self, background: u32, foreground: u32) {
        let colors = SelectionColors {
            background: Rgb::from_u32(background),
            foreground: Rgb::from_u32(foreground),
        };
        if colors != self.overlay.selection_colors {
            self.overlay.selection_colors = colors;
            self.grid.invalidate();
        }
    }

    /// 光标闪烁的亮暗相：只改光标实例，格子不重建（光标实例独立于格子，见 scene.rs）。
    #[wasm_bindgen(js_name = setCursorBlink)]
    pub fn set_cursor_blink(&mut self, on: bool) {
        self.overlay.cursor_on = on;
    }

    /// 交互图层（SIGO-185，主线程终端视图整份推来）：回看历史（`history_rows` 行，格子编码见
    /// [`Overlay::set_history`]）、选区 `[起行, 起列, 止行, 止列]`、悬停链接 `[行, 起列, 止列]`、
    /// 滚动条 `[左, 轨道顶, 轨道高, 滑块顶, 滑块高, 不透明度, 回看中 0/1]`（CSS 像素）与预编辑串
    /// （编码见 [`Overlay::set_preedit`]）。空数组表示没有这一项。不合规时整份拒绝。
    #[wasm_bindgen(js_name = setOverlay)]
    #[allow(clippy::too_many_arguments)]
    pub fn set_overlay(
        &mut self,
        history_rows: u16,
        history: &[u32],
        history_text: String,
        selection: &[u32],
        link: &[u32],
        scrollbar: &[f32],
        preedit: &[u32],
        preedit_text: String,
    ) -> Result<(), JsError> {
        // 第 5 个数（可省）是矩形选区（SIGO-192）。
        let span = |start_row, start_col, end_row, end_col, rectangle| Span {
            start_row: clamp_u16(start_row),
            start_col: clamp_u16(start_col),
            end_row: clamp_u16(end_row),
            end_col: clamp_u16(end_col),
            rectangle,
        };
        let selection = match *selection {
            [] => None,
            [start_row, start_col, end_row, end_col] => {
                Some(span(start_row, start_col, end_row, end_col, false))
            }
            [start_row, start_col, end_row, end_col, rectangle] => {
                Some(span(start_row, start_col, end_row, end_col, rectangle != 0))
            }
            _ => return Err(js_error("选区须为 4 或 5 个数")),
        };
        let link = match *link {
            [] => None,
            [row, start_col, end_col] => Some(LinkSpan {
                row: clamp_u16(row),
                start_col: clamp_u16(start_col),
                end_col: clamp_u16(end_col),
            }),
            _ => return Err(js_error("链接须为 3 个数")),
        };
        let scrollbar = match *scrollbar {
            [] => None,
            [
                left,
                track_top,
                track_height,
                thumb_top,
                thumb_height,
                opacity,
                scrolled,
            ] => Some(Scrollbar {
                left,
                track_top,
                track_height,
                thumb_top,
                thumb_height,
                opacity: opacity.clamp(0.0, 1.0),
                scrolled: scrolled > 0.0,
            }),
            _ => return Err(js_error("滚动条须为 7 个数")),
        };
        let mut next = self.overlay.clone();
        next.set_history(&mut self.grid, history_rows, history, &history_text)
            .map_err(js_error)?;
        next.set_preedit(&mut self.grid, preedit, &preedit_text)
            .map_err(js_error)?;
        next.selection = selection;
        next.link = link;
        next.scrollbar = scrollbar;
        // 历史与选区改的是格子本身的样子，整屏重建；链接、滚动条、预编辑在图层里，每帧都重写。
        // 历史内容没变（只是亚行滚动、链接、滚动条变了，SIGO-192）时不重建：滚动中多数帧只改着色器里的平移。
        if !next.same_cells(&self.overlay) {
            self.grid.invalidate();
        }
        self.overlay = next;
        Ok(())
    }

    /// 亚行滚动（SIGO-192）：视口在当前历史之上再往上滚 `pixels` CSS 像素（不足一行；没有顶上那一行时不滚）。
    /// 在 [`Self::set_overlay`] 之后调。只改着色器里的平移，进出「停在两行之间」时整屏重建。
    #[wasm_bindgen(js_name = setScroll)]
    pub fn set_scroll(&mut self, pixels: f32) {
        let before = self.overlay.between_rows();
        self.overlay.set_scroll(pixels, self.metrics.cell_height);
        if before != self.overlay.between_rows() {
            self.grid.invalidate();
        }
        self.gpu.set_scroll(self.overlay.scroll());
    }

    /// 搜索匹配（SIGO-192）：每个 `[起行, 起列, 止行, 止列]`（视口坐标），`active` 是当前项下标（负数 = 没有）。
    /// 匹配改的是格子颜色，变了就整屏重建。不合规时保持原样并报错。
    #[wasm_bindgen(js_name = setMatches)]
    pub fn set_matches(&mut self, matches: &[u32], active: i32) -> Result<(), JsError> {
        let mut next = self.overlay.clone();
        next.set_matches(matches, usize::try_from(active).ok())
            .map_err(js_error)?;
        if !next.same_cells(&self.overlay) {
            self.grid.invalidate();
        }
        self.overlay = next;
        Ok(())
    }

    /// 预测回显（SIGO-191，主线程终端视图随图层推来）：每个字 `[列, 行, 宽度 | 字数 << 16]`、文字拼接，
    /// `cursor` 为 `[列, 行]`（空 = 不挪光标）。只改图层与光标实例，格子不重建。不合规时保持原样并报错。
    #[wasm_bindgen(js_name = setPrediction)]
    pub fn set_prediction(
        &mut self,
        cells: &[u32],
        text: String,
        cursor: &[u32],
    ) -> Result<(), JsError> {
        let cursor = match *cursor {
            [] => None,
            [col, row] => Some((clamp_u16(col), clamp_u16(row))),
            _ => return Err(js_error("预测光标须为 2 个数")),
        };
        self.overlay
            .set_prediction(&mut self.grid, cells, &text, cursor)
            .map_err(js_error)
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

    /// 屏幕 SAB 的头部（SIGO-285）：网格尺寸（变了就清空等整屏）、光标、模式位。之后逐行 `applyRow`。
    #[wasm_bindgen(js_name = setScreen)]
    #[allow(clippy::too_many_arguments)]
    pub fn set_screen(
        &mut self,
        cols: u16,
        rows: u16,
        cursor_x: u16,
        cursor_y: u16,
        cursor_flags: u32,
        cursor_style: u32,
        modes: u32,
    ) {
        crate::packed::set_screen(
            &mut self.grid,
            &crate::packed::Screen {
                cols,
                rows,
                cursor_x,
                cursor_y,
                cursor_flags,
                cursor_style,
                modes,
            },
        );
    }

    /// 屏幕 SAB 的一行打包格子（cols × 4 个 u32）与这一行的附加区；不合规时抛错。
    #[wasm_bindgen(js_name = applyRow)]
    pub fn apply_row(&mut self, y: u16, cells: &[u32], extras: &[u32]) -> Result<(), JsError> {
        crate::packed::apply_packed_row(&mut self.grid, y, cells, extras).map_err(js_error)
    }

    pub fn cols(&self) -> u16 {
        self.grid.cols()
    }

    /// 视口上画的文字（回看时顶部是历史行；每行去尾空白、去末尾空行）：验收与开发埋点读「画上了什么」。
    pub fn text(&self) -> String {
        self.overlay.viewport_text(&self.grid)
    }

    pub fn rows(&self) -> u16 {
        self.grid.rows()
    }

    /// 换画布（WebGPU）：主线程按新尺寸建好画布再交过来（Worker 不改画布尺寸，见 [`CanvasTarget`]）。
    #[wasm_bindgen(js_name = setCanvas)]
    pub fn set_canvas(&mut self, canvas: OffscreenCanvas) -> Result<(), JsError> {
        match &mut self.target {
            Target::Canvas {
                target,
                format_name,
            } => {
                *target =
                    CanvasTarget::new(canvas.into(), self.gpu.shared().device(), format_name)?;
                Ok(())
            }
            Target::Surface { .. } => Err(js_error("WebGL2 窗格不换画布，改用 resize")),
            Target::Shared { .. } => Err(js_error("单画布上的窗格没有自己的画布")),
        }
    }

    /// 改画布像素尺寸（WebGL2）：重新配置 Surface（它会改画布宽高）。
    pub fn resize(&mut self, width: u32, height: u32) -> Result<(), JsError> {
        match &mut self.target {
            Target::Surface { surface, config } => {
                let (width, height) = (width.max(1), height.max(1));
                if config.width != width || config.height != height {
                    config.width = width;
                    config.height = height;
                    surface.configure(self.gpu.shared().device(), config);
                }
                Ok(())
            }
            Target::Canvas { .. } => Err(js_error("WebGPU 窗格换尺寸要换画布")),
            Target::Shared { .. } => Err(js_error("单画布上的窗格没有自己的画布")),
        }
    }

    /// 建这一帧的场景：重建脏行，只上传变了的实例与新字形（不画）。单画布上先给全部窗格建场景，再统一画。
    pub fn prepare(&mut self) {
        let mut glyphs = self.glyphs.borrow_mut();
        if glyphs.atlas.generation() != self.glyph_generation {
            // 共用图集被别的窗格清空过：本窗格的格子引用的槽位已作废。
            self.grid.invalidate();
        }
        let GlyphCache {
            atlas,
            fonts,
            rasterizer,
            pages,
            ..
        } = &mut *glyphs;
        let update = self.scene.update(
            &mut self.grid,
            &mut Inputs {
                theme: &self.theme,
                metrics: self.metrics,
                cursor: self.cursor,
                atlas,
                fonts,
                rasterizer,
                overlay: &self.overlay,
            },
        );
        self.gpu
            .upload_glyphs(pages, atlas, std::mem::take(&mut self.glyphs_switched));
        self.gpu.upload_instances(&self.scene, &update);
        self.glyph_generation = atlas.generation();
    }

    /// 建场景之后共用图集又被清空过（同一帧里别的窗格装满了图集）：要再建一次。
    #[wasm_bindgen(js_name = glyphsStale)]
    pub fn glyphs_stale(&self) -> bool {
        self.glyphs.borrow().atlas.generation() != self.glyph_generation
    }

    /// 画一帧：重建脏行，只上传变了的实例与新字形，画到画布的当前纹理并提交（Worker 任务结束时上屏）。
    /// 画布尺寸由主线程定，格子超出画布的部分被裁掉。单画布上的窗格不走这里（见 [`WebSurface`]）。
    pub fn render(&mut self) -> Result<bool, JsError> {
        self.prepare();
        let shared = self.gpu.shared().clone();
        match &mut self.target {
            Target::Canvas { target, .. } => {
                let texture = target.current(shared.device(), shared.format())?;
                self.gpu
                    .draw(&texture, self.theme.background, &self.metrics);
            }
            Target::Surface { surface, config } => {
                let Some(frame) = acquire(surface, config, shared.device())? else {
                    return Ok(false);
                };
                self.gpu
                    .draw(&frame.texture, self.theme.background, &self.metrics);
                shared.queue().present(frame);
            }
            Target::Shared { .. } => return Err(js_error("单画布上的窗格由画面统一画")),
        }
        Ok(true)
    }

    /// 取走这个窗格所在设备报上来的错误（WebGL2 窗格各自一个设备）；没有就是 undefined。
    #[wasm_bindgen(js_name = takeError)]
    pub fn take_error(&self) -> Option<String> {
        self.gpu.shared().take_error()
    }

    /// 这个窗格所在设备已提交的 GPU 工作全部完成时兑现。
    #[wasm_bindgen(js_name = gpuIdle)]
    pub fn gpu_idle(&self) -> Promise {
        gpu_idle(self.gpu.shared())
    }
}

/// 取 WebGL2 画布这一帧的纹理；画布过期就重新配置、跳过这一帧（返回 None）。
fn acquire(
    surface: &wgpu::Surface<'static>,
    config: &wgpu::SurfaceConfiguration,
    device: &wgpu::Device,
) -> Result<Option<wgpu::SurfaceTexture>, JsError> {
    match surface.get_current_texture() {
        wgpu::CurrentSurfaceTexture::Success(frame)
        | wgpu::CurrentSurfaceTexture::Suboptimal(frame) => Ok(Some(frame)),
        wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost => {
            surface.configure(device, config);
            Ok(None)
        }
        wgpu::CurrentSurfaceTexture::Timeout | wgpu::CurrentSurfaceTexture::Occluded => Ok(None),
        wgpu::CurrentSurfaceTexture::Validation => Err(js_error("画布纹理校验失败")),
    }
}

/// 一份字形图集的身份：格子度量、字号与字体设置都相同的窗格才能共用。
#[derive(Clone, PartialEq)]
struct GlyphSetKey {
    metrics: Metrics,
    font_size: f32,
    font_family: String,
}

/// 字形图集（CPU 槽位 + GPU 两页纹理）、字体栈与浏览器字形光栅。
struct GlyphCache {
    key: Option<GlyphSetKey>,
    atlas: Atlas,
    fonts: FontStack,
    rasterizer: CanvasRasterizer,
    pages: GlyphPages,
}

impl GlyphCache {
    fn new(shared: &GpuShared, key: Option<GlyphSetKey>) -> Result<Self, JsError> {
        let (atlas_initial, atlas_limit) = shared.atlas_sizes();
        let mut cache = Self {
            key: None,
            atlas: Atlas::new(atlas_initial, atlas_limit),
            fonts: FontStack::new(),
            rasterizer: CanvasRasterizer::new().map_err(|error| js_error(format!("{error:?}")))?,
            pages: shared.glyph_pages(),
        };
        if let Some(key) = key {
            cache.configure(key);
        }
        Ok(cache)
    }

    /// 按新的度量与字体设置重配，清空图集。
    fn configure(&mut self, key: GlyphSetKey) {
        let raster = &mut self.rasterizer;
        raster.font_size = key.font_size;
        raster.font_family.clone_from(&key.font_family);
        raster.baseline = key.metrics.baseline;
        raster.dpr = key.metrics.dpr;
        self.fonts.set_size(key.font_size * key.metrics.dpr);
        self.fonts.set_families(&key.font_family);
        self.atlas.reset();
        self.key = Some(key);
    }
}

/// 单画布上的图集登记表：按 [`GlyphSetKey`] 找共用的那份；没有窗格再用的自然释放（弱引用）。
#[derive(Default)]
struct Registry {
    caches: Vec<Weak<RefCell<GlyphCache>>>,
}

impl Registry {
    /// 这个身份的共用图集；没有就新建一份（第二个值为 true）。
    fn glyphs(
        &mut self,
        key: GlyphSetKey,
        shared: &GpuShared,
    ) -> Result<(Rc<RefCell<GlyphCache>>, bool), JsError> {
        self.caches.retain(|cache| cache.strong_count() > 0);
        for cache in &self.caches {
            if let Some(cache) = cache.upgrade()
                && cache.borrow().key.as_ref() == Some(&key)
            {
                return Ok((cache, false));
            }
        }
        let cache = Rc::new(RefCell::new(GlyphCache::new(shared, Some(key))?));
        self.caches.push(Rc::downgrade(&cache));
        Ok((cache, true))
    }
}

/// 单画布画到哪里。
enum SurfaceTarget {
    /// WebGPU：自己管 GPUCanvasContext（premultiplied，窗格之外透明），换尺寸就换画布。
    Canvas {
        target: CanvasTarget,
        format_name: &'static str,
    },
    /// WebGL2 回退：一个 GL 上下文画全部窗格，尺寸由 [`WebSurface::resize`] 设定。
    Gl {
        surface: wgpu::Surface<'static>,
        config: wgpu::SurfaceConfiguration,
    },
}

/// 画到一半的一帧：画面纹理与命令编码器。
struct SurfaceFrame {
    view: wgpu::TextureView,
    encoder: wgpu::CommandEncoder,
    size: (u32, u32),
    /// WebGL2：画完要 present；WebGPU 画布在任务结束时自动上屏。
    present: Option<wgpu::SurfaceTexture>,
}

/// 单画布（ADR-0028，SIGO-286）：主区全部窗格画在同一块画布、同一个 GPU 上下文上，同一字形度量的窗格共用图集。
/// 一帧：[`Self::begin`] 清成透明 → 各窗格先 [`WebRenderer::prepare`]，再 [`Self::draw_pane`] 画进自己的
/// 裁剪区 → [`Self::finish`] 一次提交。
#[wasm_bindgen]
pub struct WebSurface {
    shared: GpuShared,
    target: SurfaceTarget,
    registry: Rc<RefCell<Registry>>,
    frame: Option<SurfaceFrame>,
}

#[wasm_bindgen]
impl WebSurface {
    /// WebGL2 回退：在这块画布（OffscreenCanvas 或 `<canvas>`）上建一个 GL 设备，全部窗格共用这一个上下文。
    #[wasm_bindgen(js_name = createWebgl2)]
    pub async fn create_webgl2(canvas: JsValue) -> Result<WebSurface, JsError> {
        install_panic_hook();
        let (width, height) = canvas_size(&canvas);
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::GL,
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        });
        let target = match canvas.dyn_into::<OffscreenCanvas>() {
            Ok(offscreen) => wgpu::SurfaceTarget::OffscreenCanvas(offscreen),
            Err(other) => wgpu::SurfaceTarget::Canvas(
                other
                    .dyn_into::<HtmlCanvasElement>()
                    .map_err(|_| js_error("须为 OffscreenCanvas 或 <canvas>"))?,
            ),
        };
        let surface = instance
            .create_surface(target)
            .map_err(|error| js_error(format!("取不到 WebGL2 画布：{error}")))?;
        let (adapter, device, queue) = request_device(&instance, Some(&surface))
            .await
            .map_err(js_error)?;
        let capabilities = surface.get_capabilities(&adapter);
        let format = capabilities
            .formats
            .iter()
            .copied()
            .find(|format| !format.is_srgb())
            .or_else(|| capabilities.formats.first().copied())
            .ok_or_else(|| js_error("WebGL2 画布没有可用格式"))?;
        let mut config = surface
            .get_default_config(&adapter, width, height)
            .ok_or_else(|| js_error("WebGL2 画布不能配置"))?;
        config.format = format;
        config.view_formats = vec![];
        if capabilities
            .alpha_modes
            .contains(&wgpu::CompositeAlphaMode::PreMultiplied)
        {
            config.alpha_mode = wgpu::CompositeAlphaMode::PreMultiplied;
        }
        surface.configure(&device, &config);
        Ok(WebSurface {
            shared: GpuShared::new(device, queue, format),
            target: SurfaceTarget::Gl { surface, config },
            registry: Rc::default(),
            frame: None,
        })
    }

    /// 后端名：`webgpu` 或 `webgl2`。
    pub fn backend(&self) -> String {
        self.backend_name().into()
    }

    fn backend_name(&self) -> &'static str {
        match self.target {
            SurfaceTarget::Canvas { .. } => "webgpu",
            SurfaceTarget::Gl { .. } => "webgl2",
        }
    }

    /// 在这块画面上开一个窗格（共用设备、管线与图集登记表）。
    pub fn pane(&self) -> Result<WebRenderer, JsError> {
        WebRenderer::new(
            Target::Shared {
                backend: self.backend_name(),
            },
            &self.shared,
            Some(Rc::clone(&self.registry)),
        )
    }

    /// 换画布（WebGPU）：画布像素尺寸变了由主线程按新尺寸建好再交过来。
    #[wasm_bindgen(js_name = setCanvas)]
    pub fn set_canvas(&mut self, canvas: JsValue) -> Result<(), JsError> {
        match &mut self.target {
            SurfaceTarget::Canvas {
                target,
                format_name,
            } => {
                *target = CanvasTarget::with_alpha(
                    canvas,
                    self.shared.device(),
                    format_name,
                    "premultiplied",
                )?;
                Ok(())
            }
            SurfaceTarget::Gl { .. } => Err(js_error("WebGL2 画面不换画布，改用 resize")),
        }
    }

    /// 改画布像素尺寸（WebGL2）：重新配置 Surface。
    pub fn resize(&mut self, width: u32, height: u32) -> Result<(), JsError> {
        match &mut self.target {
            SurfaceTarget::Gl { surface, config } => {
                let (width, height) = (width.max(1), height.max(1));
                if config.width != width || config.height != height {
                    config.width = width;
                    config.height = height;
                    surface.configure(self.shared.device(), config);
                }
                Ok(())
            }
            SurfaceTarget::Canvas { .. } => Err(js_error("WebGPU 画面换尺寸要换画布")),
        }
    }

    /// 开始一帧：取画面纹理、清成透明。WebGL2 画布过期时返回 false（这一帧跳过，下一帧再画）。
    pub fn begin(&mut self) -> Result<bool, JsError> {
        let device = self.shared.device();
        let (texture, present) = match &mut self.target {
            SurfaceTarget::Canvas { target, .. } => {
                (target.current(device, self.shared.format())?, None)
            }
            SurfaceTarget::Gl { surface, config } => {
                let Some(frame) = acquire(surface, config, device)? else {
                    return Ok(false);
                };
                (frame.texture.clone(), Some(frame))
            }
        };
        let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("terminal surface"),
        });
        encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("terminal surface clear"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        self.frame = Some(SurfaceFrame {
            view,
            encoder,
            size: (texture.width(), texture.height()),
            present,
        });
        Ok(true)
    }

    /// 把一个窗格画进它的裁剪区（`x, y, width, height`，设备像素；超出画面的部分裁掉），格子原点在裁剪区里的
    /// `origin_x, origin_y`（设备像素）。窗格须已 [`WebRenderer::prepare`]，且开在这块画面上。
    #[wasm_bindgen(js_name = drawPane)]
    #[allow(clippy::too_many_arguments)]
    pub fn draw_pane(
        &mut self,
        pane: &mut WebRenderer,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        origin_x: f32,
        origin_y: f32,
    ) -> Result<(), JsError> {
        if !matches!(pane.target, Target::Shared { .. }) {
            return Err(js_error("窗格不在单画布上"));
        }
        let Some(frame) = &mut self.frame else {
            return Err(js_error("画面还没开始这一帧"));
        };
        let (limit_x, limit_y) = (i64::from(frame.size.0), i64::from(frame.size.1));
        let x0 = i64::from(x).clamp(0, limit_x);
        let y0 = i64::from(y).clamp(0, limit_y);
        let x1 = (i64::from(x) + i64::from(width)).clamp(0, limit_x);
        let y1 = (i64::from(y) + i64::from(height)).clamp(0, limit_y);
        let clip = |value: i64| u32::try_from(value).unwrap_or(0);
        // 裁剪区左上被画面边裁掉时，格子原点跟着平移，画面内的部分仍在原位。
        let origin = [
            origin_x - (x0 - i64::from(x)) as f32,
            origin_y - (y0 - i64::from(y)) as f32,
        ];
        pane.gpu.encode(
            &mut frame.encoder,
            &frame.view,
            [clip(x0), clip(y0), clip(x1 - x0), clip(y1 - y0)],
            origin,
            pane.theme.background,
            &pane.metrics,
        );
        Ok(())
    }

    /// 提交这一帧（WebGL2 同时 present）。
    pub fn finish(&mut self) {
        let Some(frame) = self.frame.take() else {
            return;
        };
        self.shared.queue().submit([frame.encoder.finish()]);
        if let Some(present) = frame.present {
            self.shared.queue().present(present);
        }
    }

    /// 取走设备报上来的错误；没有就是 undefined。
    #[wasm_bindgen(js_name = takeError)]
    pub fn take_error(&self) -> Option<String> {
        self.shared.take_error()
    }

    /// 已提交的 GPU 工作全部完成时兑现。
    #[wasm_bindgen(js_name = gpuIdle)]
    pub fn gpu_idle(&self) -> Promise {
        gpu_idle(&self.shared)
    }
}
