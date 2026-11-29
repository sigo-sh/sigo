//! 字形这一趟绘制（SIGO-184）：两页图集纹理（R8 覆盖度、RGBA8 预乘彩色）、字形实例缓冲与管线。
//! 图集页变大时建新纹理并把旧内容拷过去（槽位不动），之后照常写入新字形。

use crate::atlas::{Atlas, Upload};
use crate::glyphs::GlyphInstance;

const ATTRIBUTES: [wgpu::VertexAttribute; 4] = wgpu::vertex_attr_array![
    0 => Float32x4,
    1 => Uint32x2,
    2 => Uint32,
    3 => Uint32,
];

struct Page {
    texture: wgpu::Texture,
    format: wgpu::TextureFormat,
}

impl Page {
    fn new(device: &wgpu::Device, size: u32, format: wgpu::TextureFormat) -> Self {
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("glyph atlas"),
            size: wgpu::Extent3d {
                width: size,
                height: size,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::TEXTURE_BINDING
                | wgpu::TextureUsages::COPY_DST
                | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        Self { texture, format }
    }

    /// 长到 `size`：新纹理，旧内容拷进左上角。返回是否换了纹理（要重建绑定组）。
    fn grow(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, size: u32) -> bool {
        let old = self.texture.width();
        if size <= old {
            return false;
        }
        let next = Self::new(device, size, self.format);
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("grow glyph atlas"),
        });
        encoder.copy_texture_to_texture(
            self.texture.as_image_copy(),
            next.texture.as_image_copy(),
            wgpu::Extent3d {
                width: old,
                height: old,
                depth_or_array_layers: 1,
            },
        );
        queue.submit([encoder.finish()]);
        *self = next;
        true
    }

    fn write(&self, queue: &wgpu::Queue, upload: &Upload, bytes_per_pixel: u32) {
        let slot = upload.slot;
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.texture,
                mip_level: 0,
                origin: wgpu::Origin3d {
                    x: u32::from(slot.x),
                    y: u32::from(slot.y),
                    z: 0,
                },
                aspect: wgpu::TextureAspect::All,
            },
            &upload.data,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(u32::from(slot.width) * bytes_per_pixel),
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

/// 一组字形实例的 GPU 缓冲。
struct Batch {
    buffer: wgpu::Buffer,
    count: u32,
}

impl Batch {
    fn new(device: &wgpu::Device) -> Self {
        Self {
            buffer: GlyphPass::buffer(device, 1),
            count: 0,
        }
    }

    /// 整组上传（容量不够就换更大的缓冲，按 1.5 倍留余量）。
    fn upload(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, glyphs: &[GlyphInstance]) {
        let needed = size_of_val(glyphs) as u64;
        if needed > self.buffer.size() {
            self.buffer = GlyphPass::buffer(device, glyphs.len() + glyphs.len() / 2);
        }
        if !glyphs.is_empty() {
            queue.write_buffer(&self.buffer, 0, bytemuck::cast_slice(glyphs));
        }
        self.count = u32::try_from(glyphs.len()).unwrap_or(u32::MAX);
    }
}

/// 画哪一组字形。
#[derive(Clone, Copy)]
pub enum Layer {
    /// 屏幕格子的字形（格子之后、光标之前）。
    Cells,
    /// 交互图层之上的字形（预编辑串）。
    Overlay,
}

/// 字形管线与绑定组布局：一个设备建一次，全部窗格共用（SIGO-187）。
#[derive(Clone)]
pub struct GlyphPipeline {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
}

/// 一个窗格的字形资源：图集两页纹理、绑定组与两组实例缓冲。
pub struct GlyphPass {
    pipeline: GlyphPipeline,
    coverage: Page,
    color: Page,
    bind_group: wgpu::BindGroup,
    cells: Batch,
    overlay: Batch,
}

impl GlyphPipeline {
    pub fn new(device: &wgpu::Device, format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("glyphs"),
            source: wgpu::ShaderSource::Wgsl(include_str!("glyph.wgsl").into()),
        });
        let texture_entry = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: false },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("glyphs"),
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
                texture_entry(1),
                texture_entry(2),
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("glyphs"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        // 预乘 alpha：out = 源 + 底 × (1 − 源 alpha)。覆盖度字形在着色器里出 (字色 × a, a)，与 Canvas 2D 的
        // gamma 空间合成一致（画面格式非 sRGB）。
        let blend = wgpu::BlendComponent {
            src_factor: wgpu::BlendFactor::One,
            dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
            operation: wgpu::BlendOperation::Add,
        };
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("glyphs"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                compilation_options: Default::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: size_of::<GlyphInstance>() as u64,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &ATTRIBUTES,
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
                    blend: Some(wgpu::BlendState {
                        color: blend,
                        alpha: blend,
                    }),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });
        Self { pipeline, layout }
    }
}

impl GlyphPass {
    pub fn new(
        device: &wgpu::Device,
        pipeline: &GlyphPipeline,
        uniforms: &wgpu::Buffer,
        initial: u32,
    ) -> Self {
        let coverage = Page::new(device, initial, wgpu::TextureFormat::R8Unorm);
        let color = Page::new(device, initial, wgpu::TextureFormat::Rgba8Unorm);
        let bind_group = Self::bind(device, &pipeline.layout, uniforms, &coverage, &color);
        Self {
            pipeline: pipeline.clone(),
            coverage,
            color,
            bind_group,
            cells: Batch::new(device),
            overlay: Batch::new(device),
        }
    }

    fn bind(
        device: &wgpu::Device,
        layout: &wgpu::BindGroupLayout,
        uniforms: &wgpu::Buffer,
        coverage: &Page,
        color: &Page,
    ) -> wgpu::BindGroup {
        let coverage_view = coverage
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        let color_view = color
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("glyphs"),
            layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniforms.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&coverage_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(&color_view),
                },
            ],
        })
    }

    fn buffer(device: &wgpu::Device, count: usize) -> wgpu::Buffer {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("glyph instances"),
            size: (count.max(1) * size_of::<GlyphInstance>()) as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        })
    }

    /// 图集页跟上 CPU 侧的边长（必要时拷贝增长），再写入新字形。
    pub fn upload_atlas(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        uniforms: &wgpu::Buffer,
        atlas: &mut Atlas,
    ) {
        let grew_coverage = self
            .coverage
            .grow(device, queue, u32::from(atlas.page_size(false)));
        let grew_color = self
            .color
            .grow(device, queue, u32::from(atlas.page_size(true)));
        if grew_coverage || grew_color {
            self.bind_group = Self::bind(
                device,
                &self.pipeline.layout,
                uniforms,
                &self.coverage,
                &self.color,
            );
        }
        for upload in atlas.take_uploads() {
            if upload.color {
                self.color.write(queue, &upload, 4);
            } else {
                self.coverage.write(queue, &upload, 1);
            }
        }
    }

    /// 整组上传一层的字形实例。
    pub fn upload_instances(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        layer: Layer,
        glyphs: &[GlyphInstance],
    ) {
        match layer {
            Layer::Cells => self.cells.upload(device, queue, glyphs),
            Layer::Overlay => self.overlay.upload(device, queue, glyphs),
        }
    }

    pub fn draw(&self, pass: &mut wgpu::RenderPass<'_>, layer: Layer) {
        let batch = match layer {
            Layer::Cells => &self.cells,
            Layer::Overlay => &self.overlay,
        };
        if batch.count == 0 {
            return;
        }
        pass.set_pipeline(&self.pipeline.pipeline);
        pass.set_bind_group(0, &self.bind_group, &[]);
        pass.set_vertex_buffer(0, batch.buffer.slice(..));
        pass.draw(0..4, 0..batch.count);
    }
}
