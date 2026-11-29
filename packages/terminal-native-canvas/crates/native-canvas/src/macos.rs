//! napi 导出（只在 macOS）：`NativeCanvas` 类。所有方法都在 Electron 主进程的 JS 线程（= Cocoa 主线程）上调用。

use napi::bindgen_prelude::Buffer;
use napi::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
use napi::{Error, Result, Status};
use napi_derive::napi;
use objc2::MainThreadMarker;
use objc2::rc::Retained;

use crate::layout::CssRect;
use crate::view::{Pacing, TerminalView, ViewEvent, parent_view};

/// 画布推给 JS 的一件事（每件只带一项）：`input` 一段 PTY 字节、`focus` 焦点变化、`error` 绘制错误。
#[napi(object)]
pub struct NativeCanvasEvent {
    pub input: Option<Buffer>,
    /// 按键事件时刻（秒，同 [`native_canvas_uptime`]）。
    pub at: Option<f64>,
    /// 视图开始处理这次按键的时刻（秒）。
    pub handled: Option<f64>,
    pub focus: Option<bool>,
    pub error: Option<String>,
}

#[napi(object)]
pub struct NativeCanvasOptions {
    /// true：画布在网页之上；false：在网页之下（网页对应区域透明挖洞）。
    pub above: bool,
    pub font_size: f64,
    /// `display-link`（默认）或 `immediate`（差分帧一到就画）。
    pub pacing: Option<String>,
    /// true：关掉 CAMetalLayer 的垂直同步（PresentMode::Immediate）。
    pub immediate_present: Option<bool>,
}

#[napi(object)]
pub struct NativeCanvasStats {
    pub frames: f64,
    pub applied: f64,
    pub last_ms: f64,
    pub mean_ms: f64,
    /// 最近一次 present 的时刻（秒，同 [`native_canvas_uptime`]）。
    pub presented_at: f64,
}

#[napi(object)]
pub struct NativeCanvasGrid {
    pub cols: u32,
    pub rows: u32,
}

fn main_thread() -> Result<MainThreadMarker> {
    MainThreadMarker::new().ok_or_else(|| {
        Error::new(
            Status::GenericFailure,
            "原生画布只能在 Electron 主进程（Cocoa 主线程）里用",
        )
    })
}

#[napi]
pub struct NativeCanvas {
    view: Retained<TerminalView>,
}

#[napi]
impl NativeCanvas {
    /// `handle` 是 `BrowserWindow.getNativeWindowHandle()`（内容视图 NSView 指针）。
    #[napi(constructor)]
    pub fn new(
        handle: Buffer,
        options: NativeCanvasOptions,
        on_event: ThreadsafeFunction<NativeCanvasEvent, (), NativeCanvasEvent, Status, false>,
    ) -> Result<Self> {
        let mtm = main_thread()?;
        let bytes: [u8; 8] = handle
            .as_ref()
            .try_into()
            .map_err(|_| Error::new(Status::InvalidArg, "窗口句柄应为 8 字节指针"))?;
        let pointer = u64::from_ne_bytes(bytes) as usize as *mut std::ffi::c_void;
        // SAFETY: Electron 的 getNativeWindowHandle 在 macOS 上给的是窗口内容视图的 NSView*，窗口此刻活着。
        let parent = unsafe { parent_view(pointer) }
            .ok_or_else(|| Error::new(Status::InvalidArg, "窗口句柄为空"))?;
        let pacing = match options.pacing.as_deref() {
            Some("immediate") => Pacing::Immediate,
            _ => Pacing::DisplayLink,
        };
        let view = TerminalView::new(mtm, pacing);
        let sink = Box::new(move |event: ViewEvent| {
            let message = match event {
                ViewEvent::Input(bytes, at, handled) => NativeCanvasEvent {
                    input: Some(Buffer::from(bytes)),
                    at: Some(at),
                    handled: Some(handled),
                    focus: None,
                    error: None,
                },
                ViewEvent::Focus(focused) => NativeCanvasEvent {
                    input: None,
                    at: None,
                    handled: None,
                    focus: Some(focused),
                    error: None,
                },
                ViewEvent::Error(error) => NativeCanvasEvent {
                    input: None,
                    at: None,
                    handled: None,
                    focus: None,
                    error: Some(error),
                },
            };
            on_event.call(message, ThreadsafeFunctionCallMode::NonBlocking);
        });
        view.attach(
            parent,
            options.above,
            options.font_size as f32,
            options.immediate_present.unwrap_or(false),
            sink,
        )
        .map_err(|error| Error::new(Status::GenericFailure, error))?;
        Ok(Self { view })
    }

    /// 按网页里窗格的矩形（CSS 像素）摆放；返回能放下的行列。
    #[napi]
    pub fn place(&self, x: f64, y: f64, width: f64, height: f64, zoom: f64) -> NativeCanvasGrid {
        let (cols, rows) = self.view.place(
            CssRect {
                x,
                y,
                width,
                height,
            },
            zoom,
        );
        NativeCanvasGrid {
            cols: u32::from(cols),
            rows: u32::from(rows),
        }
    }

    /// 应用一份差分帧（ADR-0017 帧格式），返回帧类型。坏帧抛错。
    #[napi]
    pub fn apply_frame(&self, frame: Buffer) -> Result<u32> {
        self.view
            .apply(frame.as_ref())
            .map(u32::from)
            .map_err(|error| Error::new(Status::InvalidArg, error))
    }

    /// 让画布成为第一响应者（接收按键与输入法）。
    #[napi]
    pub fn focus(&self) {
        self.view.focus();
    }

    #[napi]
    pub fn stats(&self) -> NativeCanvasStats {
        let stats = self.view.stats().unwrap_or_default();
        NativeCanvasStats {
            frames: stats.frames as f64,
            applied: stats.applied as f64,
            last_ms: stats.last_ms,
            presented_at: stats.presented_at,
            mean_ms: if stats.frames == 0 {
                0.0
            } else {
                stats.total_ms / stats.frames as f64
            },
        }
    }

    /// 停显示帧回调、释放 GPU 资源、从窗口摘下。之后不再可用。
    #[napi]
    pub fn destroy(&self) {
        self.view.detach();
    }
}

/// 系统启动以来的秒数（NSEvent.timestamp 的时钟），原型做按键分段计时用。
#[napi]
pub fn native_canvas_uptime() -> f64 {
    crate::canvas::uptime()
}
