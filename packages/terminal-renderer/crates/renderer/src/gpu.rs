//! wgpu 绘制：格子一条实例化管线（底色、下划线、删除线、光标），字形另一趟（[`crate::gpu_glyphs`]，两页图集）。
//! 顺序：格子 → 字形 → 光标（实心块光标盖住字形，与现有渲染器一致）。与平台无关：画到调用方给的纹理上——wasm 上
//! 是 WebGPU 画布的当前纹理（`web.rs`），原生上是 CAMetalLayer 的 drawable（SIGO-190）。

use std::fmt;
use std::sync::{Arc, Mutex};

use crate::atlas::Atlas;
use crate::color::Rgb;
use crate::gpu_glyphs::{GlyphPass, Layer};
use crate::scene::{Instance, Metrics, Scene, Update};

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

pub struct GpuRenderer {
    device: wgpu::Device,
    queue: wgpu::Queue,
    format: wgpu::TextureFormat,
    pipeline: wgpu::RenderPipeline,
    uniforms: wgpu::Buffer,
    bind_group: wgpu::BindGroup,
    glyphs: GlyphPass,
    instances: wgpu::Buffer,
    instance_count: u32,
    /// 格子实例数：之后的光标与图层实例画在字形之上。
    cell_count: u32,
    /// 设备报上来的第一个未捕获错误（校验错误、设备丢失等），由调用方取走上报。
    error: Arc<Mutex<Option<String>>>,
}

/// 请求一个高性能适配器与设备（不绑定 surface：画布由各形态自己管）。
pub async fn request_device(
    instance: &wgpu::Instance,
) -> Result<(wgpu::Device, wgpu::Queue), RenderError> {
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            force_fallback_adapter: false,
            compatible_surface: None,
            apply_limit_buckets: false,
        })
        .await
        .map_err(|error| RenderError(format!("没有可用的 GPU 适配器：{error}")))?;
    adapter
        .request_device(&wgpu::DeviceDescriptor {
            label: Some("sigo-terminal"),
            required_limits: wgpu::Limits::downlevel_webgl2_defaults()
                .using_resolution(adapter.limits()),
            ..Default::default()
        })
        .await
        .map_err(|error| RenderError(format!("建 GPU 设备失败：{error}")))
}

impl GpuRenderer {
    /// 在给定设备上建管线。`format` 是画面纹理格式（应取非 sRGB：着色器在 gamma 空间混色，与 Canvas 2D
    /// 合成一致）。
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
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("terminal uniforms"),
            size: size_of::<Uniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("terminal"),
            layout: &bind_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: uniforms.as_entire_binding(),
            }],
        });
        let glyphs = GlyphPass::new(
            &device,
            format,
            &uniforms,
            ATLAS_INITIAL.min(Self::limit(&device)),
        );
        let instances = Self::instance_buffer(&device, 1);
        Self {
            device,
            queue,
            format,
            pipeline,
            uniforms,
            bind_group,
            glyphs,
            instances,
            instance_count: 0,
            cell_count: 0,
            error,
        }
    }

    fn instance_buffer(device: &wgpu::Device, count: usize) -> wgpu::Buffer {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("terminal instances"),
            size: (count.max(1) * size_of::<Instance>()) as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        })
    }

    /// 取走设备报上来的错误（有的话）。
    pub fn take_error(&self) -> Option<String> {
        self.error.lock().ok().and_then(|mut slot| slot.take())
    }

    pub fn queue(&self) -> &wgpu::Queue {
        &self.queue
    }

    fn limit(device: &wgpu::Device) -> u32 {
        ATLAS_LIMIT.min(device.limits().max_texture_dimension_2d)
    }

    /// 图集页的 (初始边长, 上限)：CPU 侧 [`Atlas`] 按这两个数建。
    pub fn atlas_sizes(&self) -> (u16, u16) {
        let limit = Self::limit(&self.device);
        let clamp = |value: u32| u16::try_from(value).unwrap_or(u16::MAX);
        (clamp(ATLAS_INITIAL.min(limit)), clamp(limit))
    }

    pub fn device(&self) -> &wgpu::Device {
        &self.device
    }

    pub fn format(&self) -> wgpu::TextureFormat {
        self.format
    }

    /// 新字形写进图集纹理（图集页变大时先扩纹理）。
    pub fn upload_glyphs(&mut self, atlas: &mut Atlas) {
        self.glyphs
            .upload_atlas(&self.device, &self.queue, &self.uniforms, atlas);
    }

    /// 只上传变了的实例区间；网格尺寸变了就重建缓冲整体上传。
    pub fn upload_instances(&mut self, scene: &Scene, update: &Update) {
        let instances = scene.instances();
        if update.resized {
            self.instances = Self::instance_buffer(&self.device, instances.len());
            self.queue
                .write_buffer(&self.instances, 0, bytemuck::cast_slice(instances));
        } else {
            for range in &update.ranges {
                let offset = (range.start * size_of::<Instance>()) as u64;
                self.queue.write_buffer(
                    &self.instances,
                    offset,
                    bytemuck::cast_slice(&instances[range.clone()]),
                );
            }
        }
        self.instance_count = u32::try_from(instances.len()).unwrap_or(u32::MAX);
        self.cell_count = u32::try_from(scene.cell_count()).unwrap_or(u32::MAX);
        if update.glyphs {
            self.glyphs
                .upload_instances(&self.device, &self.queue, Layer::Cells, scene.glyphs());
        }
        self.glyphs.upload_instances(
            &self.device,
            &self.queue,
            Layer::Overlay,
            scene.overlay_glyphs(),
        );
    }

    /// 画一帧到 `target`（画面纹理，格式须是建管线时的 `format`）：清成主题底色，实例化绘制格子、字形、光标，
    /// 提交。上屏由各形态负责（WebGPU 画布在任务结束时自动上屏）。
    pub fn draw(&mut self, target: &wgpu::Texture, background: Rgb, metrics: &Metrics) {
        let uniforms = Uniforms {
            viewport: [target.width() as f32, target.height() as f32],
            underline: metrics.underline().into(),
            strike: metrics.strike().into(),
            pad: [0.0, 0.0],
        };
        self.queue
            .write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&uniforms));
        let view = target.create_view(&wgpu::TextureViewDescriptor::default());
        let mut encoder = self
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
            // 格子 → 字形 → 光标与交互图层 → 图层上的字形（预编辑串）。
            let cells = self.cell_count.min(self.instance_count);
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &self.bind_group, &[]);
            pass.set_vertex_buffer(0, self.instances.slice(..));
            pass.draw(0..4, 0..cells);
            self.glyphs.draw(&mut pass, Layer::Cells);
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &self.bind_group, &[]);
            pass.set_vertex_buffer(0, self.instances.slice(..));
            pass.draw(0..4, cells..self.instance_count);
            self.glyphs.draw(&mut pass, Layer::Overlay);
        }
        self.queue.submit([encoder.finish()]);
    }
}
