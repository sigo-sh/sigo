//! wasm 形态：在 Worker 里用 WebGPU 画 OffscreenCanvas（ADR-0018）。JS 侧见 `src/worker.ts`。
//!
//! 一个 Worker 一个 [`WebDevice`]（一个 GPUDevice、一套管线），每个窗格一个 [`WebRenderer`]，各自一块画布
//! （SIGO-187）。没有 WebGPU 时回退 WebGL2：GL 上下文跟画布绑定，所以回退时每个窗格自己一个设备
//! （[`WebRenderer::create_webgl2`]），画布尺寸由 wgpu 的 Surface 设定。
//!
//! 字形由 Rust 字体栈整形、光栅（[`crate::font`]，SIGO-184：内置 JetBrains Mono + 主线程经 `queryLocalFonts`
//! 交来的本机字体，几何字形按格子画）；字体栈里没有的字素簇（中日韩、彩色 emoji、读不到字节的本机字体）
//! 由同一 Worker 里的 OffscreenCanvas 2D 用浏览器字体栈光栅，读回后进图集（彩色的进彩色页）。

use std::sync::Arc;

use js_sys::{Function, Object, Promise, Reflect};
use wasm_bindgen::prelude::*;
use web_sys::{OffscreenCanvas, OffscreenCanvasRenderingContext2d};

use crate::atlas::{Atlas, Bitmap, GlyphStyle, Rasterizer};
use crate::color::{Rgb, Theme};
use crate::font::{FontStack, premultiply};
use crate::gpu::{GpuRenderer, GpuShared, request_device};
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
        let target = CanvasTarget::new(canvas, self.shared.device(), self.format_name)?;
        WebRenderer::new(
            Target::Canvas {
                target,
                format_name: self.format_name,
            },
            &self.shared,
        )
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
    atlas: Atlas,
    fonts: FontStack,
    rasterizer: CanvasRasterizer,
    theme: Theme,
    metrics: Metrics,
    cursor: CursorLook,
    overlay: Overlay,
}

impl WebRenderer {
    fn new(target: Target, shared: &GpuShared) -> Result<WebRenderer, JsError> {
        let gpu = GpuRenderer::new(shared);
        let (atlas_initial, atlas_limit) = shared.atlas_sizes();
        Ok(WebRenderer {
            target,
            gpu,
            grid: Grid::default(),
            scene: Scene::default(),
            atlas: Atlas::new(atlas_initial, atlas_limit),
            fonts: FontStack::new(),
            rasterizer: CanvasRasterizer::new().map_err(|error| js_error(format!("{error:?}")))?,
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
        WebRenderer::new(Target::Surface { surface, config }, &shared)
    }

    /// 后端名：`webgpu` 或 `webgl2`。
    pub fn backend(&self) -> String {
        match self.target {
            Target::Canvas { .. } => "webgpu".into(),
            Target::Surface { .. } => "webgl2".into(),
        }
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

    /// 登记一个本机字体（Worker 里建一次的 [`LocalFont`]，字节各窗格共用）。不是可用字体时抛错（调用方跳过）。
    #[wasm_bindgen(js_name = addFont)]
    pub fn add_font(&mut self, font: &LocalFont) -> Result<(), JsError> {
        self.fonts
            .add_shared_face(Arc::clone(&font.bytes), &font.family, font.style)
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
                *target = CanvasTarget::new(canvas, self.gpu.shared().device(), format_name)?;
                Ok(())
            }
            Target::Surface { .. } => Err(js_error("WebGL2 窗格不换画布，改用 resize")),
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
        }
    }

    /// 画一帧：重建脏行，只上传变了的实例与新字形，画到画布的当前纹理并提交（Worker 任务结束时上屏）。
    /// 画布尺寸由主线程定，格子超出画布的部分被裁掉。
    pub fn render(&mut self) -> Result<bool, JsError> {
        let update = self.scene.update(
            &mut self.grid,
            &mut Inputs {
                theme: &self.theme,
                metrics: self.metrics,
                cursor: self.cursor,
                atlas: &mut self.atlas,
                fonts: &mut self.fonts,
                rasterizer: &mut self.rasterizer,
                overlay: &self.overlay,
            },
        );
        self.gpu.upload_glyphs(&mut self.atlas);
        self.gpu.upload_instances(&self.scene, &update);
        let shared = self.gpu.shared().clone();
        match &mut self.target {
            Target::Canvas { target, .. } => {
                let texture = target.current(shared.device(), shared.format())?;
                self.gpu
                    .draw(&texture, self.theme.background, &self.metrics);
            }
            Target::Surface { surface, config } => {
                let frame = match surface.get_current_texture() {
                    wgpu::CurrentSurfaceTexture::Success(frame)
                    | wgpu::CurrentSurfaceTexture::Suboptimal(frame) => frame,
                    wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost => {
                        surface.configure(shared.device(), config);
                        return Ok(false);
                    }
                    wgpu::CurrentSurfaceTexture::Timeout
                    | wgpu::CurrentSurfaceTexture::Occluded => {
                        return Ok(false);
                    }
                    wgpu::CurrentSurfaceTexture::Validation => {
                        return Err(js_error("画布纹理校验失败"));
                    }
                };
                self.gpu
                    .draw(&frame.texture, self.theme.background, &self.metrics);
                shared.queue().present(frame);
            }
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
