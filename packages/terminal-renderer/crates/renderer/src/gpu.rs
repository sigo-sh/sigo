//! wgpu 绘制：格子一条实例化管线（底色、下划线、删除线、光标），字形另一趟（[`crate::gpu_glyphs`]，两页图集）。
//! 顺序：格子 → 字形 → 光标（实心块光标盖住字形，与现有渲染器一致）。与平台无关：画到调用方给的纹理上——wasm 上
//! 是 WebGPU 画布的当前纹理（`web.rs`），原生上是 CAMetalLayer 的 drawable（SIGO-190）。
//!
//! 一个设备画多个窗格（SIGO-187）：[`GpuShared`] 持有设备、队列、两条管线与错误槽，建一次；每个窗格一个
//! [`GpuRenderer`]，只持有自己的 uniform、实例缓冲与图集纹理。窗格释放时这些随之释放，设备与管线留给其余窗格。

use std::fmt;
use std::sync::{Arc, Mutex};

use crate::atlas::Atlas;
use crate::color::Rgb;
use crate::gpu_glyphs::{GlyphPages, GlyphPass, GlyphPipeline, Layer};
use crate::scene::{Instance, Metrics, Scene, Update};
use crate::scene::{
    flags::{PINNED, SOLID},
    pack,
};

#[derive(Debug)]
pub struct RenderError(pub String);

impl fmt::Display for RenderError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for RenderError {}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Uniforms {
    viewport: [f32; 2],
    underline: [f32; 2],
    strike: [f32; 2],
    /// `[0]` 是亚行滚动的下移量（设备像素，SIGO-192）。
    scroll: [f32; 2],
    /// 格子原点在视口里的位置（设备像素）：单画布上窗格的视口是整块裁剪区，格子从留白之后画起（SIGO-286）。
    origin: [f32; 2],
    pad: [f32; 2],
}

const INSTANCE_ATTRIBUTES: [wgpu::VertexAttribute; 4] = wgpu::vertex_attr_array![
    0 => Float32x4,
    1 => Uint32,
    2 => Uint32,
    3 => Uint32,
];

/// 图集页的初始边长：ASCII 四种样式在 2x DPR 下一页就够，CJK / emoji 多了再翻倍。
const ATLAS_INITIAL: u32 = 512;
/// 图集页边长上限（再受设备限制）：单通道 4096² = 16 MiB、彩色 64 MiB；装满就回收。
const ATLAS_LIMIT: u32 = 4096;

/// 一个设备上全部窗格共用的部分：设备、队列、画面格式、两条管线与设备错误槽。克隆只加引用计数。
#[derive(Clone)]
pub struct GpuShared {
    device: wgpu::Device,
    queue: wgpu::Queue,
    format: wgpu::TextureFormat,
    pipeline: wgpu::RenderPipeline,
    bind_layout: wgpu::BindGroupLayout,
    glyphs: GlyphPipeline,
    /// 设备报上来的第一个未捕获错误（校验错误、设备丢失等），由调用方取走上报。
    error: Arc<Mutex<Option<String>>>,
}

/// 一个窗格的 GPU 资源：uniform（视口尺寸随画布变）、格子实例缓冲与字形实例缓冲（图集纹理见 [`GlyphPages`]）。
pub struct GpuRenderer {
    shared: GpuShared,
    uniforms: wgpu::Buffer,
    bind_group: wgpu::BindGroup,
    glyphs: GlyphPass,
    /// 单画布上铺满窗格裁剪区的底色（一个实例，SIGO-286）。
    backdrop: wgpu::Buffer,
    instances: wgpu::Buffer,
    instance_count: u32,
    /// 格子实例数：之后的光标与图层实例画在字形之上。
    cell_count: u32,
    /// 视口之上那一行的格子实例（SIGO-192），与格子一起画在字形之前。
    above: std::ops::Range<u32>,
    /// 亚行滚动的下移量（CSS 像素，SIGO-192）。
    scroll: f32,
}

/// 请求一个高性能适配器与设备。WebGPU 与原生不绑定 surface（画布由各形态自己管）；WebGL2 的适配器
/// 跟一块画布的 GL 上下文绑定，要给 `surface`（SIGO-187 回退）。
pub async fn request_device(
    instance: &wgpu::Instance,
    surface: Option<&wgpu::Surface<'_>>,
) -> Result<(wgpu::Adapter, wgpu::Device, wgpu::Queue), RenderError> {
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            force_fallback_adapter: false,
            compatible_surface: surface,
            apply_limit_buckets: false,
        })
        .await
        .map_err(|error| RenderError(format!("没有可用的 GPU 适配器：{error}")))?;
    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor {
            label: Some("sigo-terminal"),
            required_limits: wgpu::Limits::downlevel_webgl2_defaults()
                .using_resolution(adapter.limits()),
            ..Default::default()
        })
        .await
        .map_err(|error| RenderError(format!("建 GPU 设备失败：{error}")))?;
    Ok((adapter, device, queue))
}

impl GpuShared {
    /// 在给定设备上建管线。`format` 是画面纹理格式（应取非 sRGB：着色器在 gamma 空间混色，与 Canvas 2D
    /// 合成一致）。设备的未捕获错误由这里接管（一个设备只能有一个接收者）。
    pub fn new(device: wgpu::Device, queue: wgpu::Queue, format: wgpu::TextureFormat) -> Self {
        let error: Arc<Mutex<Option<String>>> = Arc::default();
        let sink = Arc::clone(&error);
        device.on_uncaptured_error(Arc::new(move |reported: wgpu::Error| {
            if let Ok(mut slot) = sink.lock() {
                slot.get_or_insert_with(|| reported.to_string());
            }
        }));
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("terminal"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shader.wgsl").into()),
        });
        let bind_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("terminal"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("terminal"),
            bind_group_layouts: &[Some(&bind_layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("terminal"),
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                compilation_options: Default::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: size_of::<Instance>() as u64,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &INSTANCE_ATTRIBUTES,
                })],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleStrip,
                ..Default::default()
            },
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let glyphs = GlyphPipeline::new(&device, format);
        Self {
            device,
            queue,
            format,
            pipeline,
            bind_layout,
            glyphs,
            error,
        }
    }

    /// 取走设备报上来的错误（有的话）。
    pub fn take_error(&self) -> Option<String> {
        self.error.lock().ok().and_then(|mut slot| slot.take())
    }

    pub fn device(&self) -> &wgpu::Device {
        &self.device
    }

    pub fn queue(&self) -> &wgpu::Queue {
        &self.queue
    }

    pub fn format(&self) -> wgpu::TextureFormat {
        self.format
    }

    fn limit(&self) -> u32 {
        ATLAS_LIMIT.min(self.device.limits().max_texture_dimension_2d)
    }

    /// 图集页的 (初始边长, 上限)：CPU 侧 [`Atlas`] 按这两个数建。
    pub fn atlas_sizes(&self) -> (u16, u16) {
        let limit = self.limit();
        let clamp = |value: u32| u16::try_from(value).unwrap_or(u16::MAX);
        (clamp(ATLAS_INITIAL.min(limit)), clamp(limit))
    }

    /// 一份新的图集纹理（两页，初始边长）。
    pub fn glyph_pages(&self) -> GlyphPages {
        GlyphPages::new(&self.device, ATLAS_INITIAL.min(self.limit()))
    }
}

impl GpuRenderer {
    /// 在共用设备上给一个窗格建资源；字形从 `pages` 取样。
    pub fn new(shared: &GpuShared, pages: &GlyphPages) -> Self {
        let device = &shared.device;
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("terminal uniforms"),
            size: size_of::<Uniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("terminal"),
            layout: &shared.bind_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: uniforms.as_entire_binding(),
            }],
        });
        let glyphs = GlyphPass::new(device, &shared.glyphs, &uniforms, pages);
        let instances = Self::instance_buffer(device, 1);
        let backdrop = Self::instance_buffer(device, 1);
        Self {
            shared: shared.clone(),
            uniforms,
            bind_group,
            glyphs,
            backdrop,
            instances,
            instance_count: 0,
            cell_count: 0,
            above: 0..0,
            scroll: 0.0,
        }
    }

    /// 共用部分（设备、队列、管线）。
    pub fn shared(&self) -> &GpuShared {
        &self.shared
    }

    fn instance_buffer(device: &wgpu::Device, count: usize) -> wgpu::Buffer {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("terminal instances"),
            size: (count.max(1) * size_of::<Instance>()) as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        })
    }

    /// 新字形写进图集纹理（图集页变大时先扩纹理），绑定组跟上图集页。`switched`：这个窗格刚换到另一份图集。
    pub fn upload_glyphs(&mut self, pages: &mut GlyphPages, atlas: &mut Atlas, switched: bool) {
        pages.upload_atlas(&self.shared.device, &self.shared.queue, atlas);
        self.glyphs
            .bind_pages(&self.shared.device, &self.uniforms, pages, switched);
    }

    /// 只上传变了的实例区间；网格尺寸变了就重建缓冲整体上传。
    pub fn upload_instances(&mut self, scene: &Scene, update: &Update) {
        let instances = scene.instances();
        if update.resized {
            self.instances = Self::instance_buffer(&self.shared.device, instances.len());
            self.shared
                .queue
                .write_buffer(&self.instances, 0, bytemuck::cast_slice(instances));
        } else {
            for range in &update.ranges {
                let offset = (range.start * size_of::<Instance>()) as u64;
                self.shared.queue.write_buffer(
                    &self.instances,
                    offset,
                    bytemuck::cast_slice(&instances[range.clone()]),
                );
            }
        }
        self.instance_count = u32::try_from(instances.len()).unwrap_or(u32::MAX);
        self.cell_count = u32::try_from(scene.cell_count()).unwrap_or(u32::MAX);
        let above = scene.above_range();
        self.above = u32::try_from(above.start).unwrap_or(u32::MAX)
            ..u32::try_from(above.end).unwrap_or(u32::MAX);
        if update.glyphs {
            self.glyphs.upload_instances(
                &self.shared.device,
                &self.shared.queue,
                Layer::Cells,
                scene.glyphs(),
            );
        }
        self.glyphs.upload_instances(
            &self.shared.device,
            &self.shared.queue,
            Layer::Overlay,
            scene.overlay_glyphs(),
        );
    }

    /// 亚行滚动（SIGO-192）：格子与字形整体下移 `pixels` CSS 像素（滚动条不动），下一次 [`Self::draw`] 生效。
    pub fn set_scroll(&mut self, pixels: f32) {
        self.scroll = pixels;
    }

    fn write_uniforms(&self, viewport: [f32; 2], origin: [f32; 2], metrics: &Metrics) {
        let uniforms = Uniforms {
            viewport,
            underline: metrics.underline().into(),
            strike: metrics.strike().into(),
            // 取整到设备像素：格子边与字形纹素都对齐像素格，滚动中不糊。
            scroll: [(self.scroll * metrics.dpr).round(), 0.0],
            origin,
            pad: [0.0; 2],
        };
        self.shared
            .queue
            .write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&uniforms));
    }

    /// 格子 → 字形 → 光标与交互图层 → 图层上的字形（预编辑串）。视口之上那一行（SIGO-192）排在实例末尾，
    /// 与格子一起先画。
    fn record(&self, pass: &mut wgpu::RenderPass<'_>) {
        let cells = self.cell_count.min(self.instance_count);
        let above =
            self.above.start.min(self.instance_count)..self.above.end.min(self.instance_count);
        pass.set_pipeline(&self.shared.pipeline);
        pass.set_bind_group(0, &self.bind_group, &[]);
        pass.set_vertex_buffer(0, self.instances.slice(..));
        pass.draw(0..4, 0..cells);
        pass.draw(0..4, above.clone());
        self.glyphs.draw(pass, Layer::Cells);
        pass.set_pipeline(&self.shared.pipeline);
        pass.set_bind_group(0, &self.bind_group, &[]);
        pass.set_vertex_buffer(0, self.instances.slice(..));
        pass.draw(0..4, cells..above.start.max(cells));
        self.glyphs.draw(pass, Layer::Overlay);
    }

    /// 画一帧到 `target`（画面纹理，格式须是建管线时的 `format`）：清成主题底色，实例化绘制格子、字形、光标，
    /// 提交。上屏由各形态负责（WebGPU 画布在任务结束时自动上屏）。
    pub fn draw(&mut self, target: &wgpu::Texture, background: Rgb, metrics: &Metrics) {
        self.write_uniforms(
            [target.width() as f32, target.height() as f32],
            [0.0; 2],
            metrics,
        );
        let view = target.create_view(&wgpu::TextureViewDescriptor::default());
        let mut encoder =
            self.shared
                .device
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("terminal"),
                });
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("terminal"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: f64::from(background.0) / 255.0,
                            g: f64::from(background.1) / 255.0,
                            b: f64::from(background.2) / 255.0,
                            a: 1.0,
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            self.record(&mut pass);
        }
        self.shared.queue.submit([encoder.finish()]);
    }

    /// 单画布（SIGO-286）：把这个窗格画进共用画面的一块裁剪区。`clip` 是裁剪区 `[x, y, 宽, 高]`（设备像素，
    /// 已落在画面内），`origin` 是格子原点相对裁剪区的位置（设备像素）。先铺底色，再画格子、字形与图层；
    /// 由调用方统一提交。
    pub fn encode(
        &mut self,
        encoder: &mut wgpu::CommandEncoder,
        view: &wgpu::TextureView,
        clip: [u32; 4],
        origin: [f32; 2],
        background: Rgb,
        metrics: &Metrics,
    ) {
        let [x, y, width, height] = clip;
        if width == 0 || height == 0 {
            return;
        }
        let (w, h) = (width as f32, height as f32);
        self.write_uniforms([w, h], origin, metrics);
        let backdrop = Instance {
            rect: [-origin[0], -origin[1], w, h],
            fg: pack(background, 255),
            bg: pack(background, 255),
            flags: SOLID | PINNED,
            pad: 0,
        };
        self.shared
            .queue
            .write_buffer(&self.backdrop, 0, bytemuck::bytes_of(&backdrop));
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("terminal pane"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Load,
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_viewport(x as f32, y as f32, w, h, 0.0, 1.0);
        pass.set_scissor_rect(x, y, width, height);
        pass.set_pipeline(&self.shared.pipeline);
        pass.set_bind_group(0, &self.bind_group, &[]);
        pass.set_vertex_buffer(0, self.backdrop.slice(..));
        pass.draw(0..4, 0..1);
        self.record(&mut pass);
    }
}
