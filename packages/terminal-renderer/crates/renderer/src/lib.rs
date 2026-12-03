//! Sigo 终端渲染器（SIGO-182，ADR-0018）。
//!
//! 输入是 @sigo/terminal-vt 解析 worker 写的屏幕 SAB（ADR-0028），按行经 [`packed`] 写进 [`grid::Grid`]；[`scene`]
//! 把脏行换成实例数据（字形经 [`font`] 字体栈整形光栅、[`glyphs`] 摆放，SIGO-184），[`gpu::GpuRenderer`] 用 wgpu 一次实例化绘制整屏。同一份代码两种形态：wasm + WebGPU
//! （[`web`]，单画布：Worker 或主线程里画）与原生 Metal（SIGO-190 原型再接）。

pub mod atlas;
pub mod color;
pub mod font;
pub mod glyphs;
pub mod gpu;
mod gpu_glyphs;
pub mod grid;
pub mod overlay;
pub mod packed;
pub mod scene;
#[cfg(test)]
mod test_screen;
#[cfg(target_arch = "wasm32")]
pub mod web;
