// 每格一个实例：一个四边形同时画底色、字形（图集覆盖度）、下划线与删除线；光标是 SOLID 实例。
// 混色在 gamma 空间里做（mix(底, 字, 覆盖度)），与 Canvas 2D 的合成一致；画布格式取非 sRGB。

const GLYPH: u32 = 1u;
const SOLID: u32 = 2u;
const UNDERLINE: u32 = 4u;
const STRIKE: u32 = 8u;
// 不随亚行滚动平移（滚动条，SIGO-192）。
const PINNED: u32 = 16u;
// 下划线样式（bit 8–10，ghostty 同值）：0/1 单线、2 双线、3 波浪、4 点线、5 虚线。
const UNDERLINE_STYLE_SHIFT: u32 = 8u;
const TAU: f32 = 6.2831853;

// `scroll.x`：亚行滚动的下移量（设备像素，SIGO-192）；`scroll.y` 未用。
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

struct Instance {
    @location(0) rect: vec4<f32>,
    @location(1) fg: u32,
    @location(2) bg: u32,
    @location(3) flags: u32,
}

struct Varyings {
    @builtin(position) position: vec4<f32>,
    @location(0) local: vec2<f32>,
    @location(1) @interpolate(flat) fg: vec4<f32>,
    @location(2) @interpolate(flat) bg: vec4<f32>,
    @location(3) @interpolate(flat) flags: u32,
}

@vertex
fn vs_main(@builtin(vertex_index) index: u32, instance: Instance) -> Varyings {
    let corner = vec2<f32>(f32(index & 1u), f32(index >> 1u));
    let local = corner * instance.rect.zw;
    var pixel = instance.rect.xy + local + u.origin;
    if (instance.flags & PINNED) == 0u {
        pixel.y = pixel.y + u.scroll.x;
    }
    var out: Varyings;
    out.position = vec4<f32>(pixel.x / u.viewport.x * 2.0 - 1.0, 1.0 - pixel.y / u.viewport.y * 2.0, 0.0, 1.0);
    out.local = local;
    out.fg = unpack4x8unorm(instance.fg);
    out.bg = unpack4x8unorm(instance.bg);
    out.flags = instance.flags;
    return out;
}

/// 像素行 [row, row+1) 与带 [band.x, band.y) 的重叠比例：1px 线落在半像素上时与 Canvas 一样分到两行。
fn band_coverage(row: f32, band: vec2<f32>) -> f32 {
    return clamp(min(row + 1.0, band.y) - max(row, band.x), 0.0, 1.0);
}

/// 下划线在这个像素上的覆盖度：`row` 是格内像素行，`x` 是画布像素列（点线、虚线、波浪按它排，相邻格接得上）。
fn underline_coverage(row: f32, x: f32, style: u32) -> f32 {
    let band = u.underline;
    let thickness = max(band.y - band.x, 1.0);
    if style == 2u {
        // 双线：原位一条，上方隔两线宽再一条（往下会出格；线落在半像素上会糊成两行，隔一线宽会连成一片）。
        let upper = band - vec2<f32>(3.0 * thickness);
        return max(band_coverage(row, band), band_coverage(row, upper));
    }
    if style == 3u {
        // 波浪：以原线为中心上下摆一线宽，一个周期八线宽；按像素中心到曲线的竖向距离抗锯齿。
        let center = (band.x + band.y) * 0.5;
        let wave = center + thickness * sin(x / (8.0 * thickness) * TAU);
        let distance = abs(row + 0.5 - wave);
        return clamp(thickness * 0.5 + 0.5 - distance, 0.0, 1.0);
    }
    if style == 4u {
        // 点线：一线宽的点、一线宽的空。
        let on = fract(floor(x / thickness) * 0.5) < 0.25;
        return select(0.0, band_coverage(row, band), on);
    }
    if style == 5u {
        // 虚线：三线宽的段、两线宽的空。
        let on = fract(x / (5.0 * thickness)) < 0.6;
        return select(0.0, band_coverage(row, band), on);
    }
    return band_coverage(row, band);
}

@fragment
fn fs_main(in: Varyings) -> @location(0) vec4<f32> {
    if (in.flags & SOLID) != 0u {
        return vec4<f32>(in.fg.rgb, 1.0);
    }
    var coverage = 0.0;
    let row = floor(in.local.y);
    if (in.flags & UNDERLINE) != 0u {
        let style = (in.flags >> UNDERLINE_STYLE_SHIFT) & 7u;
        coverage = max(coverage, underline_coverage(row, floor(in.position.x), style));
    }
    if (in.flags & STRIKE) != 0u {
        coverage = max(coverage, band_coverage(row, u.strike));
    }
    return vec4<f32>(mix(in.bg.rgb, in.fg.rgb, coverage * in.fg.a), 1.0);
}
