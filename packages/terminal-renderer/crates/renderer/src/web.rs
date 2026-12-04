//! wasm 形态：在主线程里用 WebGPU 画页面的 `<canvas>`（ADR-0018/0028，主线程提交）。JS 侧见 `src/worker-core.ts`。
//!
//! 一个渲染模块一个 [`WebDevice`]（一个 GPUDevice、一套管线），窗格（[`WebRenderer`]）都开在单画布
//! （[`WebSurface`]，ADR-0028，SIGO-286）上，画进同一块画布。没有 WebGPU 时回退 WebGL2：GL 上下文跟画布绑定，
//! 一块单画布一个 GL 上下文（[`WebSurface::create_webgl2`]，SIGO-292），全部窗格与共用图集都在上面。
//!
//! 字形由 Rust 字体栈整形、光栅（[`crate::font`]，SIGO-184：内置 JetBrains Mono + 主线程经 `queryLocalFonts`
//! 交来的本机字体，几何字形按格子画）；字体栈里没有的字素簇（中日韩、彩色 emoji、读不到字节的本机字体）
//! 由一块 OffscreenCanvas 2D 用浏览器字体栈光栅，读回后进图集（彩色的进彩色页）。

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
use crate::grid::Grid;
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

/// 浏览器偏好的画布格式（`navigator.gpu.getPreferredCanvasFormat()`）。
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
/// 宽高，而单画布要求拖窗口、拖分隔线时画布像素尺寸不变（不出现拉伸帧），尺寸只在建画布时定，变大时换一块。
///
/// 画布是页面里的 `<canvas>`（主线程提交，ADR-0028）。
struct CanvasTarget {
    canvas: JsValue,
    context: JsValue,
    get_current_texture: Function,
}

/// 画布的像素宽高。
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
    /// premultiplied：单画布在窗格之外透明，露出页面。
    fn new(canvas: JsValue, device: &wgpu::Device, format: &str) -> Result<Self, JsError> {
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
        Reflect::set(&configuration, &"alphaMode".into(), &"premultiplied".into())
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
        // `-webkit-font-smoothing: antialiased` 关掉它。离屏画布没有样式，geometricPrecision 得到同样的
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

/// 渲染模块的 WebGPU 设备：全部窗格共用设备、队列与管线（SIGO-187）。
#[wasm_bindgen]
pub struct WebDevice {
    shared: GpuShared,
    format_name: &'static str,
    /// 同批次多画布合并为单次 `queue.submit` 的暂存队列（非批处理态为 None）。
    pending_submits: Rc<RefCell<Option<Vec<wgpu::CommandBuffer>>>>,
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
            pending_submits: Rc::new(RefCell::new(None)),
        })
    }

    /// 单画布（SIGO-286）：在这个设备上给一块 `<canvas>` 建共用画面，全部窗格画在上面。
    pub fn surface(&self, canvas: JsValue) -> Result<WebSurface, JsError> {
        let target = CanvasTarget::new(canvas, self.shared.device(), self.format_name)?;
        Ok(WebSurface {
            shared: self.shared.clone(),
            target: SurfaceTarget::Canvas {
                target,
                format_name: self.format_name,
            },
            registry: Rc::default(),
            frame: None,
            pending_submits: Some(Rc::clone(&self.pending_submits)),
        })
    }

    /// 开启一次绘制批次：该设备上多个单画布的 `finish()` 将暂存命令缓冲，至 [`Self::end_batch`] 合并提交。
    #[wasm_bindgen(js_name = beginBatch)]
    pub fn begin_batch(&self) {
        let mut slot = self.pending_submits.borrow_mut();
        if slot.is_none() {
            *slot = Some(Vec::new());
        }
    }

    /// 结束绘制批次并一次性提交全部暂存命令缓冲。
    #[wasm_bindgen(js_name = endBatch)]
    pub fn end_batch(&self) {
        if let Some(buffers) = self.pending_submits.borrow_mut().take()
            && !buffers.is_empty()
        {
            self.shared.queue().submit(buffers);
        }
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

/// 一本机字体文件（主线程经 `queryLocalFonts` 读出），渲染模块里登记一次，各窗格共用同一份字节。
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

/// 单画布上的一个窗格：自己不持有画布，由 [`WebSurface::draw_pane`] 画进共用画面。
#[wasm_bindgen]
pub struct WebRenderer {
    gpu: Rc<RefCell<GpuRenderer>>,
    grid: Grid,
    scene: Scene,
    /// 字形图集、字体栈与浏览器字形光栅：单画布上同一字形度量的窗格共用（SIGO-286）。
    glyphs: Rc<RefCell<GlyphCache>>,
    /// 单画布的图集登记表：同一字形度量的窗格共用一份图集。
    registry: Rc<RefCell<Registry>>,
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
    fn new(shared: &GpuShared, registry: Rc<RefCell<Registry>>) -> Result<WebRenderer, JsError> {
        let glyphs = Rc::new(RefCell::new(GlyphCache::new(shared, None)?));
        let gpu = Rc::new(RefCell::new(GpuRenderer::new(
            shared,
            &glyphs.borrow().pages,
        )));
        Ok(WebRenderer {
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
    /// 字体与格子度量（CSS 像素，终端视图量的）与 DPR。变了就换到同一度量的共用图集（没有就新建一份）、整屏重画。
    /// 返回 true 表示换到了一份新建的图集，调用方要给它登记本机字体。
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
        let shared = self.gpu.borrow().shared().clone();
        let (glyphs, fresh) = self.registry.borrow_mut().glyphs(key, &shared)?;
        self.glyphs = glyphs;
        self.glyphs_switched = true;
        Ok(fresh)
    }

    /// 登记一个本机字体（渲染模块里建一次的 [`LocalFont`]，字节各窗格共用）。不是可用字体时抛错（调用方跳过）。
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

    /// 主题色（0xRRGGBB）：默认前景、窗格底色、光标色与 16 色调色板。与视图的屏幕模型相同，前景与调色板的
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
        self.gpu.borrow_mut().set_scroll(self.overlay.scroll());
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

    /// 批量写多行打包格子，减少整屏滚动时的 JS → wasm 跨界调用与附加区拷贝；不合规时抛错。
    #[wasm_bindgen(js_name = applyRows)]
    pub fn apply_rows(
        &mut self,
        rows: &[u16],
        cells: &[u32],
        extras: &[u32],
        extra_spans: &[u32],
    ) -> Result<(), JsError> {
        crate::packed::apply_packed_rows(&mut self.grid, rows, cells, extras, extra_spans)
            .map_err(js_error)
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

    /// 建这一帧的场景：重建脏行，只上传变了的实例与新字形（不画）。单画布上先给全部窗格建场景，再统一画。
    /// 返回 true 表示本窗格在建场景期间装满并清空了共用图集（同画布其余窗格须检查 `glyphsStale`）。
    pub fn prepare(&mut self) -> bool {
        let mut glyphs = self.glyphs.borrow_mut();
        let before_generation = glyphs.atlas.generation();
        if before_generation != self.glyph_generation {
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
        let mut gpu = self.gpu.borrow_mut();
        gpu.upload_glyphs(pages, atlas, std::mem::take(&mut self.glyphs_switched));
        gpu.upload_instances(&self.scene, &update);
        let after_generation = atlas.generation();
        self.glyph_generation = after_generation;
        after_generation != before_generation
    }

    /// 建场景之后共用图集又被清空过（同一帧里别的窗格装满了图集）：要再建一次。
    #[wasm_bindgen(js_name = glyphsStale)]
    pub fn glyphs_stale(&self) -> bool {
        self.glyphs.borrow().atlas.generation() != self.glyph_generation
    }

    /// 取走这个窗格所在设备报上来的错误；没有就是 undefined。
    #[wasm_bindgen(js_name = takeError)]
    pub fn take_error(&self) -> Option<String> {
        self.gpu.borrow().shared().take_error()
    }

    /// 这个窗格所在设备已提交的 GPU 工作全部完成时兑现。
    #[wasm_bindgen(js_name = gpuIdle)]
    pub fn gpu_idle(&self) -> Promise {
        gpu_idle(self.gpu.borrow().shared())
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

/// 待录制进同一个 RenderPass 的窗格绘制项。
struct PendingDraw {
    gpu: Rc<RefCell<GpuRenderer>>,
    clip: [u32; 4],
}

/// 画到一半的一帧：画面纹理、命令编码器与待合并录制的窗格列表。
struct SurfaceFrame {
    view: wgpu::TextureView,
    encoder: wgpu::CommandEncoder,
    size: (u32, u32),
    /// WebGL2：画完要 present；WebGPU 画布在任务结束时自动上屏。
    present: Option<wgpu::SurfaceTexture>,
    draws: Vec<PendingDraw>,
    cleared: bool,
}

impl SurfaceFrame {
    /// 把暂存窗格合并录制进单次 RenderPass（首次自动清透明，后续仅极罕见同窗格重复绘制才 Load）。
    fn flush(&mut self) {
        let load = if self.cleared {
            wgpu::LoadOp::Load
        } else {
            self.cleared = true;
            wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT)
        };
        let mut pass = self.encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("terminal surface"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &self.view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load,
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        for draw in self.draws.drain(..) {
            draw.gpu.borrow().record_pane(&mut pass, draw.clip);
        }
    }

    /// 录制当前待绘项并立即提交命令缓冲、换用新编码器：仅同帧重复绘制同一窗格时触发，
    /// 避免后续 `queue.write_buffer` 在提交前覆写第一次绘制引用的 uniform/backdrop。
    fn submit_partial(&mut self, shared: &GpuShared) {
        self.flush();
        let next = shared
            .device()
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("terminal surface"),
            });
        let completed = std::mem::replace(&mut self.encoder, next).finish();
        shared.queue().submit([completed]);
    }
}

/// 单画布（ADR-0028，SIGO-286）：主区全部窗格画在同一块画布、同一个 GPU 上下文上，同一字形度量的窗格共用图集。
/// 一帧：[`Self::begin`] 取帧纹理 → 各窗格先 [`WebRenderer::prepare`]，再 [`Self::draw_pane`] 写入变更的 uniform
/// 与底色并登记裁剪区 → [`Self::finish`] 在单次 RenderPass 内清成透明并绘制全部窗格、一次提交。
#[wasm_bindgen]
pub struct WebSurface {
    shared: GpuShared,
    target: SurfaceTarget,
    registry: Rc<RefCell<Registry>>,
    frame: Option<SurfaceFrame>,
    pending_submits: Option<Rc<RefCell<Option<Vec<wgpu::CommandBuffer>>>>>,
}

#[wasm_bindgen]
impl WebSurface {
    /// WebGL2 回退：在这块 `<canvas>` 上建一个 GL 设备，全部窗格共用这一个上下文。
    #[wasm_bindgen(js_name = createWebgl2)]
    pub async fn create_webgl2(canvas: JsValue) -> Result<WebSurface, JsError> {
        install_panic_hook();
        let (width, height) = canvas_size(&canvas);
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::GL,
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        });
        let target = wgpu::SurfaceTarget::Canvas(
            canvas
                .dyn_into::<HtmlCanvasElement>()
                .map_err(|_| js_error("须为 <canvas>"))?,
        );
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
            pending_submits: None,
        })
    }

    /// 后端名：`webgpu` 或 `webgl2`。
    pub fn backend(&self) -> String {
        match self.target {
            SurfaceTarget::Canvas { .. } => "webgpu",
            SurfaceTarget::Gl { .. } => "webgl2",
        }
        .into()
    }

    /// 在这块画面上开一个窗格（共用设备、管线与图集登记表）。
    pub fn pane(&self) -> Result<WebRenderer, JsError> {
        WebRenderer::new(&self.shared, Rc::clone(&self.registry))
    }

    /// 换画布（WebGPU）：画布像素尺寸变了由主线程按新尺寸建好再交过来。
    #[wasm_bindgen(js_name = setCanvas)]
    pub fn set_canvas(&mut self, canvas: JsValue) -> Result<(), JsError> {
        match &mut self.target {
            SurfaceTarget::Canvas {
                target,
                format_name,
            } => {
                *target = CanvasTarget::new(canvas, self.shared.device(), format_name)?;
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

    /// 开始一帧：取画面纹理并建命令编码器（清屏合并到 [`Self::finish`] 的唯一 RenderPass）。
    /// WebGL2 画布过期时返回 false（这一帧跳过，下一帧再画）。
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
        let encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("terminal surface"),
        });
        self.frame = Some(SurfaceFrame {
            view,
            encoder,
            size: (texture.width(), texture.height()),
            present,
            draws: Vec::new(),
            cleared: false,
        });
        Ok(true)
    }

    /// 把一个窗格登记进本帧的裁剪区（`x, y, width, height`，设备像素；超出画面的部分裁掉），格子原点在裁剪区里的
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
        let Some(frame) = &mut self.frame else {
            return Err(js_error("画面还没开始这一帧"));
        };
        let (limit_x, limit_y) = (i64::from(frame.size.0), i64::from(frame.size.1));
        let x0 = i64::from(x).clamp(0, limit_x);
        let y0 = i64::from(y).clamp(0, limit_y);
        let x1 = (i64::from(x) + i64::from(width)).clamp(0, limit_x);
        let y1 = (i64::from(y) + i64::from(height)).clamp(0, limit_y);
        let clip_val = |value: i64| u32::try_from(value).unwrap_or(0);
        let clip = [
            clip_val(x0),
            clip_val(y0),
            clip_val(x1 - x0),
            clip_val(y1 - y0),
        ];
        if clip[2] == 0 || clip[3] == 0 {
            return Ok(());
        }
        // 裁剪区左上被画面边裁掉时，格子原点跟着平移，画面内的部分仍在原位。
        let origin = [
            origin_x - (x0 - i64::from(x)) as f32,
            origin_y - (y0 - i64::from(y)) as f32,
        ];
        // 防御：若同一帧内重复绘制同一窗格，须真正提交当前编码器并新建编码器后再覆盖其 uniform/backdrop。
        if frame
            .draws
            .iter()
            .any(|draw| Rc::ptr_eq(&draw.gpu, &pane.gpu))
        {
            frame.submit_partial(&self.shared);
        }
        if pane
            .gpu
            .borrow_mut()
            .prepare_draw(clip, origin, pane.theme.background, &pane.metrics)
        {
            frame.draws.push(PendingDraw {
                gpu: Rc::clone(&pane.gpu),
                clip,
            });
        }
        Ok(())
    }

    /// 录制合并后的单次 RenderPass 并提交这一帧（WebGPU 批处理态暂存至 `endBatch` 统一提交；WebGL2 立即提交并 present）。
    pub fn finish(&mut self) {
        let Some(mut frame) = self.frame.take() else {
            return;
        };
        if !frame.cleared || !frame.draws.is_empty() {
            frame.flush();
        }
        let command = frame.encoder.finish();
        if frame.present.is_none()
            && let Some(pending) = &self.pending_submits
            && let Some(buffers) = pending.borrow_mut().as_mut()
        {
            buffers.push(command);
            return;
        }
        self.shared.queue().submit([command]);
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
