//! macOS 原生画布原型（SIGO-190）：在 Electron 窗口里嵌一块 NSView + CAMetalLayer，用终端渲染器
//! （`sigo-terminal-renderer`）的原生 Metal 形态画屏幕差分，CADisplayLink 驱动绘制，NSTextInputClient 直接收键。
//! 平台无关的部分（按键编码、布局换算、预编辑编码）在所有平台编译并测试；AppKit / Metal 部分只在 macOS 且开了
//! `native` feature 时编（`SIGO_NATIVE_CANVAS_BUILD=1 pnpm build`）。
pub mod keys;
pub mod layout;
pub mod preedit;

#[cfg(all(target_os = "macos", feature = "native"))]
mod canvas;
#[cfg(all(target_os = "macos", feature = "native"))]
pub mod macos;
#[cfg(all(target_os = "macos", feature = "native"))]
mod raster;
#[cfg(all(target_os = "macos", feature = "native"))]
mod view;

/// 本平台能不能用原生画布（只有 macOS 14+：`NSView.displayLink` 从 14 起才有）。
#[napi_derive::napi]
pub fn native_canvas_supported() -> bool {
    #[cfg(all(target_os = "macos", feature = "native"))]
    {
        let version = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
        version.majorVersion >= 14
    }
    #[cfg(not(all(target_os = "macos", feature = "native")))]
    {
        false
    }
}
