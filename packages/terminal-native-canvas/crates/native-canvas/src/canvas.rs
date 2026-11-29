//! 一块原生画布的渲染状态：终端渲染器的平台无关部分（grid / scene / atlas / font / gpu）原样复用，
//! 只把目标换成 CAMetalLayer 的 drawable（wgpu Metal 后端的 Surface），光栅器换成 CoreText（[`crate::raster`]）。

use std::time::Instant;

use sigo_terminal_renderer::atlas::Atlas;
use sigo_terminal_renderer::color::{Rgb, Theme};
use sigo_terminal_renderer::font::FontStack;
use sigo_terminal_renderer::gpu::{GpuRenderer, GpuShared, RenderError, request_device};
use sigo_terminal_renderer::grid::{Applied, Grid};
use sigo_terminal_renderer::overlay::Overlay;
use sigo_terminal_renderer::scene::{CursorLook, Inputs, Metrics, Scene};

use crate::preedit;
use crate::raster::CoreTextRasterizer;

/// 原型固定用内置 JetBrains Mono；格子度量按字体的 em 比例算（advance 0.6em，行高 1.2em 取整）。
pub fn metrics_for(font_size: f32, dpr: f32) -> Metrics {
    let cell_height = (font_size * 1.2).round();
    // 基线放在「升部 1.02em、降部 0.3em」这一盒子在格内垂直居中的位置。
    let baseline = ((cell_height + font_size * (1.02 - 0.3)) / 2.0).round();
    Metrics {
        cell_width: font_size * 0.6,
        cell_height,
        baseline,
        dpr,
    }
}

/// 系统启动以来的秒数（与 NSEvent.timestamp 同一时钟）。
pub fn uptime() -> f64 {
    objc2_foundation::NSProcessInfo::processInfo().systemUptime()
}

/// 每帧计时（给原型面板与结论用）。
#[derive(Clone, Copy, Debug, Default)]
pub struct Stats {
    pub frames: u64,
    pub last_ms: f64,
    pub total_ms: f64,
    pub applied: u64,
    /// 最近一次 present 的时刻（系统启动以来的秒数）。
    pub presented_at: f64,
}

pub struct Canvas {
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    gpu: GpuRenderer,
    grid: Grid,
    scene: Scene,
    atlas: Atlas,
    fonts: FontStack,
    rasterizer: CoreTextRasterizer,
    theme: Theme,
    metrics: Metrics,
    font_size: f32,
    cursor: CursorLook,
    overlay: Overlay,
    dirty: bool,
    pub stats: Stats,
}

impl Canvas {
    /// 在 CAMetalLayer 上建 Metal 设备与 Surface。
    ///
    /// # Safety
    /// `layer` 必须是活着的 CAMetalLayer，且活得比返回的 Canvas 久（由持有它的 NSView 保证）。
    pub unsafe fn new(
        layer: *mut std::ffi::c_void,
        font_size: f32,
        dpr: f32,
        immediate: bool,
    ) -> Result<Self, RenderError> {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::METAL,
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        });
        // SAFETY: 调用方保证 layer 是活着的 CAMetalLayer。
        let surface = unsafe {
            instance.create_surface_unsafe(wgpu::SurfaceTargetUnsafe::CoreAnimationLayer(layer))
        }
        .map_err(|error| RenderError(format!("建 Metal Surface 失败：{error}")))?;
        let (_adapter, device, queue) =
            pollster::block_on(request_device(&instance, Some(&surface)))?;
        // 非 sRGB：着色器在 gamma 空间混色（ADR-0018）。
        let format = wgpu::TextureFormat::Bgra8Unorm;
        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            width: 1,
            height: 1,
            // Fifo = CAMetalLayer.displaySyncEnabled；Immediate 关掉它（交给合成器下一次就上屏，可能撕裂）。
            present_mode: if immediate {
                wgpu::PresentMode::Immediate
            } else {
                wgpu::PresentMode::Fifo
            },
            // 最少的 drawable 排队（maximumDrawableCount = 2），换最短的上屏延迟。
            desired_maximum_frame_latency: 1,
            alpha_mode: wgpu::CompositeAlphaMode::Opaque,
            view_formats: vec![],
            color_space: wgpu::SurfaceColorSpace::Auto,
        };
        let shared = GpuShared::new(device, queue, format);
        let (initial, limit) = shared.atlas_sizes();
        let gpu = GpuRenderer::new(&shared);
        let mut fonts = FontStack::new();
        fonts.set_size(font_size * dpr);
        Ok(Self {
            surface,
            config,
            gpu,
            grid: Grid::default(),
            scene: Scene::default(),
            atlas: Atlas::new(initial, limit),
            fonts,
            rasterizer: CoreTextRasterizer::new(
                font_size,
                dpr,
                metrics_for(font_size, dpr).baseline,
            ),
            theme: Theme {
                foreground: Rgb::from_u32(0xcccccc),
                background: Rgb::from_u32(0x101010),
                cursor: Rgb::from_u32(0xcccccc),
                ..Theme::default()
            },
            metrics: metrics_for(font_size, dpr),
            font_size,
            cursor: CursorLook::default(),
            overlay: Overlay::default(),
            dirty: true,
            stats: Stats::default(),
        })
    }

    pub fn metrics(&self) -> Metrics {
        self.metrics
    }

    pub fn grid(&self) -> &Grid {
        &self.grid
    }

    /// 画面像素尺寸或 DPR 变了：重配 Surface；DPR 变了还要清图集重光栅。
    pub fn resize(&mut self, width: u32, height: u32, dpr: f32) {
        if dpr != self.metrics.dpr {
            self.metrics = metrics_for(self.font_size, dpr);
            self.fonts.set_size(self.font_size * dpr);
            self.rasterizer = CoreTextRasterizer::new(self.font_size, dpr, self.metrics.baseline);
            self.atlas.reset();
            self.grid.invalidate();
        }
        let (width, height) = (width.max(1), height.max(1));
        if (width, height) != (self.config.width, self.config.height) {
            self.config.width = width;
            self.config.height = height;
            self.surface
                .configure(self.gpu.shared().device(), &self.config);
            self.grid.invalidate();
        }
        self.dirty = true;
    }

    pub fn set_focused(&mut self, focused: bool) {
        if self.cursor.focused != focused {
            self.cursor.focused = focused;
            self.dirty = true;
        }
    }

    /// 输入法的预编辑串（空串 = 结束组合），画在光标处。
    pub fn set_preedit(&mut self, text: &str) {
        let cursor = self.grid.cursor();
        let (words, joined) = preedit::encode(text, cursor.x, cursor.y, self.grid.cols());
        if self
            .overlay
            .set_preedit(&mut self.grid, &words, &joined)
            .is_ok()
        {
            self.dirty = true;
        }
    }

    /// 应用一份差分帧（1 快照、2 增量、3 尺寸、4 历史——原型不画历史，直接忽略）。
    pub fn apply(&mut self, bytes: &[u8]) -> Result<u8, String> {
        if bytes.get(1) == Some(&4) {
            return Ok(4);
        }
        let kind = match self.grid.apply(bytes).map_err(|error| error.to_string())? {
            Applied::Snapshot => 1,
            Applied::Delta => 2,
            Applied::Size => 3,
        };
        self.stats.applied += 1;
        self.dirty = true;
        Ok(kind)
    }

    /// 有变化才画：重建脏行、上传、取 drawable、画、present。
    pub fn render(&mut self) -> Result<bool, String> {
        if !self.dirty || self.config.width <= 1 {
            return Ok(false);
        }
        let started = Instant::now();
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
        let frame = match self.surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(frame)
            | wgpu::CurrentSurfaceTexture::Suboptimal(frame) => frame,
            other => {
                self.surface
                    .configure(self.gpu.shared().device(), &self.config);
                return Err(format!("取不到 drawable：{other:?}"));
            }
        };
        self.gpu
            .draw(&frame.texture, self.theme.background, &self.metrics);
        self.gpu.shared().queue().present(frame);
        self.dirty = false;
        let elapsed = started.elapsed().as_secs_f64() * 1000.0;
        self.stats.frames += 1;
        self.stats.presented_at = uptime();
        self.stats.last_ms = elapsed;
        self.stats.total_ms += elapsed;
        if let Some(error) = self.gpu.shared().take_error() {
            return Err(error);
        }
        Ok(true)
    }
}
