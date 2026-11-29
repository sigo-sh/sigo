//! wgpu 绘制：一条实例化管线、一张单通道字形图集、一个实例缓冲。与平台无关：画到调用方给的纹理上——wasm 上
//! 是 WebGPU 画布的当前纹理（`web.rs`），原生上是 CAMetalLayer 的 drawable（SIGO-190）。

use std::fmt;
use std::sync::{Arc, Mutex};

use crate::atlas::Upload;
use crate::color::Rgb;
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

const INSTANCE_ATTRIBUTES: [wgpu::VertexAttribute; 5] = wgpu::vertex_attr_array![
    0 => Float32x4,
    1 => Uint32x2,
    2 => Uint32,
    3 => Uint32,
    4 => Uint32,
];

pub struct GpuRenderer {
    device: wgpu::Device,
    queue: wgpu::Queue,
    format: wgpu::TextureFormat,
    pipeline: wgpu::RenderPipeline,
    uniforms: wgpu::Buffer,
    atlas: wgpu::Texture,
    bind_group: wgpu::BindGroup,
    instances: wgpu::Buffer,
    instance_count: u32,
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
    /// 合成一致），`atlas_size` 是图集边长。
    pub fn new(
        device: wgpu::Device,
        queue: wgpu::Queue,
        format: wgpu::TextureFormat,
        atlas_size: u32,
    ) -> Self {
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
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
            ],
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
        let atlas_size = atlas_size.min(device.limits().max_texture_dimension_2d);
        let atlas = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("glyph atlas"),
            size: wgpu::Extent3d {
                width: atlas_size,
                height: atlas_size,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::R8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let atlas_view = atlas.create_view(&wgpu::TextureViewDescriptor::default());
        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("terminal"),
            layout: &bind_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniforms.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&atlas_view),
                },
            ],
        });
        let instances = Self::instance_buffer(&device, 1);
        Self {
            device,
            queue,
            format,
            pipeline,
            uniforms,
            atlas,
            bind_group,
            instances,
            instance_count: 0,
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

    pub fn atlas_size(&self) -> u32 {
        self.atlas.width()
    }

    pub fn device(&self) -> &wgpu::Device {
        &self.device
    }

    pub fn format(&self) -> wgpu::TextureFormat {
        self.format
    }

    pub fn upload_glyphs(&self, uploads: &[Upload]) {
        for upload in uploads {
            let slot = upload.slot;
            self.queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &self.atlas,
                    mip_level: 0,
                    origin: wgpu::Origin3d {
                        x: u32::from(slot.x),
                        y: u32::from(slot.y),
                        z: 0,
                    },
                    aspect: wgpu::TextureAspect::All,
                },
                &upload.coverage,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(u32::from(slot.width)),
                    rows_per_image: Some(u32::from(slot.height)),
                },
                wgpu::Extent3d {
                    width: u32::from(slot.width),
                    height: u32::from(slot.height),
                    depth_or_array_layers: 1,
                },
            );
        }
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
    }

    /// 画一帧到 `target`（画面纹理，格式须是建管线时的 `format`）：清成主题底色，一次实例化绘制全部格子与光标，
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
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &self.bind_group, &[]);
            pass.set_vertex_buffer(0, self.instances.slice(..));
            pass.draw(0..4, 0..self.instance_count);
        }
        self.queue.submit([encoder.finish()]);
    }
}
