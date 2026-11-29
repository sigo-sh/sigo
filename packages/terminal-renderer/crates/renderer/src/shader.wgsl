// 每格一个实例：一个四边形同时画底色、字形（图集覆盖度）、下划线与删除线；光标是 SOLID 实例。
// 混色在 gamma 空间里做（mix(底, 字, 覆盖度)），与 Canvas 2D 的合成一致；画布格式取非 sRGB。

const GLYPH: u32 = 1u;
const SOLID: u32 = 2u;
const UNDERLINE: u32 = 4u;
const STRIKE: u32 = 8u;

struct Uniforms {
    viewport: vec2<f32>,
    underline: vec2<f32>,
    strike: vec2<f32>,
    pad: vec2<f32>,
}

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var atlas: texture_2d<f32>;

struct Instance {
    @location(0) rect: vec4<f32>,
    @location(1) glyph: vec2<u32>,
    @location(2) fg: u32,
    @location(3) bg: u32,
    @location(4) flags: u32,
}

struct Varyings {
    @builtin(position) position: vec4<f32>,
    @location(0) local: vec2<f32>,
    @location(1) @interpolate(flat) glyph: vec2<u32>,
    @location(2) @interpolate(flat) fg: vec4<f32>,
    @location(3) @interpolate(flat) bg: vec4<f32>,
    @location(4) @interpolate(flat) flags: u32,
}

@vertex
fn vs_main(@builtin(vertex_index) index: u32, instance: Instance) -> Varyings {
    let corner = vec2<f32>(f32(index & 1u), f32(index >> 1u));
    let local = corner * instance.rect.zw;
    let pixel = instance.rect.xy + local;
    var out: Varyings;
    out.position = vec4<f32>(pixel.x / u.viewport.x * 2.0 - 1.0, 1.0 - pixel.y / u.viewport.y * 2.0, 0.0, 1.0);
    out.local = local;
    out.glyph = instance.glyph;
    out.fg = unpack4x8unorm(instance.fg);
    out.bg = unpack4x8unorm(instance.bg);
    out.flags = instance.flags;
    return out;
}

/// 像素行 [row, row+1) 与带 [band.x, band.y) 的重叠比例：1px 线落在半像素上时与 Canvas 一样分到两行。
fn band_coverage(row: f32, band: vec2<f32>) -> f32 {
    return clamp(min(row + 1.0, band.y) - max(row, band.x), 0.0, 1.0);
}

@fragment
fn fs_main(in: Varyings) -> @location(0) vec4<f32> {
    if (in.flags & SOLID) != 0u {
        return vec4<f32>(in.fg.rgb, 1.0);
    }
    var coverage = 0.0;
    if (in.flags & GLYPH) != 0u {
        let size = vec2<u32>(in.glyph.y & 0xffffu, in.glyph.y >> 16u);
        let texel = vec2<u32>(floor(in.local));
        if texel.x < size.x && texel.y < size.y {
            let origin = vec2<u32>(in.glyph.x & 0xffffu, in.glyph.x >> 16u);
            coverage = textureLoad(atlas, origin + texel, 0).r;
        }
    }
    let row = floor(in.local.y);
    if (in.flags & UNDERLINE) != 0u {
        coverage = max(coverage, band_coverage(row, u.underline));
    }
    if (in.flags & STRIKE) != 0u {
        coverage = max(coverage, band_coverage(row, u.strike));
    }
    return vec4<f32>(mix(in.bg.rgb, in.fg.rgb, coverage * in.fg.a), 1.0);
}
