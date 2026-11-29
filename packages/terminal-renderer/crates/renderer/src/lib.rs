//! Sigo 终端渲染器（SIGO-182，ADR-0018）。
//!
//! 输入是终端 Host 的屏幕差分帧 v1（ADR-0017），在 [`grid::Grid`] 里维护一份屏幕镜像；[`scene`] 把脏行
//! 换成实例数据，[`gpu::GpuRenderer`] 用 wgpu 一次实例化绘制整屏。同一份代码两种形态：wasm + WebGPU
//! （[`web`]，Worker 里画 OffscreenCanvas）与原生 Metal（SIGO-190 原型再接）。

pub mod atlas;
pub mod color;
pub mod frame;
pub mod gpu;
pub mod grid;
pub mod overlay;
pub mod scene;
#[cfg(test)]
mod test_frames;
#[cfg(target_arch = "wasm32")]
pub mod web;
