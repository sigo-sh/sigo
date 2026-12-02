// 字形实例（SIGO-184）：每个字形一个四边形，按整数纹素从图集取样（字形位置已取整到设备像素）。
// 覆盖度页出预乘的 (字色 × a, a)，彩色页本身是预乘 RGBA；管线按预乘 alpha 混合，在 gamma 空间里与底色合成，
// 与 Canvas 2D 一致（画面格式非 sRGB）。字色的 alpha 是覆盖度乘数（暗淡 = 一半）。

const COLOR: u32 = 1u;

// `scroll.x`：亚行滚动的下移量（设备像素，SIGO-192），字形随格子一起下移。
struct Uniforms {
    viewport: vec2<f32>,
    underline: vec2<f32>,
    strike: vec2<f32>,
    scroll: vec2<f32>,
    // 格子原点在视口里的位置（设备像素，SIGO-286 单画布的留白）。
    origin: vec2<f32>,
    pad: vec2<f32>,
}

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var coverage_atlas: texture_2d<f32>;
@group(0) @binding(2) var color_atlas: texture_2d<f32>;

struct Instance {
    @location(0) rect: vec4<f32>,
    @location(1) slot: vec2<u32>,
    @location(2) color: u32,
    @location(3) flags: u32,
}

struct Varyings {
    @builtin(position) position: vec4<f32>,
    @location(0) local: vec2<f32>,
    @location(1) @interpolate(flat) slot: vec2<u32>,
    @location(2) @interpolate(flat) color: vec4<f32>,
    @location(3) @interpolate(flat) flags: u32,
}

@vertex
fn vs_main(@builtin(vertex_index) index: u32, instance: Instance) -> Varyings {
    let corner = vec2<f32>(f32(index & 1u), f32(index >> 1u));
    let local = corner * instance.rect.zw;
    var pixel = instance.rect.xy + local + u.origin;
    pixel.y = pixel.y + u.scroll.x;
    var out: Varyings;
    out.position = vec4<f32>(pixel.x / u.viewport.x * 2.0 - 1.0, 1.0 - pixel.y / u.viewport.y * 2.0, 0.0, 1.0);
    out.local = local;
    out.slot = instance.slot;
    out.color = unpack4x8unorm(instance.color);
    out.flags = instance.flags;
    return out;
}

@fragment
fn fs_main(in: Varyings) -> @location(0) vec4<f32> {
    let size = vec2<u32>(in.slot.y & 0xffffu, in.slot.y >> 16u);
    let texel = min(vec2<u32>(floor(in.local)), size - vec2<u32>(1u));
    let origin = vec2<u32>(in.slot.x & 0xffffu, in.slot.x >> 16u);
    if (in.flags & COLOR) != 0u {
        return textureLoad(color_atlas, origin + texel, 0) * in.color.a;
    }
    let alpha = textureLoad(coverage_atlas, origin + texel, 0).r * in.color.a;
    return vec4<f32>(in.color.rgb * alpha, alpha);
}
