//! macOS 原生画布原型（SIGO-190）：在 Electron 窗口里嵌一块 NSView + CAMetalLayer，用终端渲染器
//! （`sigo-terminal-renderer`）的原生 Metal 形态画屏幕差分，CADisplayLink 驱动绘制，NSTextInputClient 直接收键。
//! 平台无关的部分（按键编码、布局换算、预编辑编码）在所有平台编译并测试；AppKit / Metal 部分只在 macOS。
pub mod keys;
pub mod layout;
pub mod preedit;

#[cfg(target_os = "macos")]
mod canvas;
#[cfg(target_os = "macos")]
pub mod macos;
#[cfg(target_os = "macos")]
mod raster;
#[cfg(target_os = "macos")]
mod view;

/// 本平台能不能用原生画布（只有 macOS 14+：`NSView.displayLink` 从 14 起才有）。
#[napi_derive::napi]
pub fn native_canvas_supported() -> bool {
    #[cfg(target_os = "macos")]
    {
        let version = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
        version.majorVersion >= 14
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}
