//! Sigo 终端 Host 的 Node 绑定（napi-rs）。
//!
//! 报版本（SIGO-178）；订阅终端：core 客户端 + 每终端一份原生 VT + 屏幕差分（SIGO-179，帧格式见 ADR-0017）。

mod core;
mod differ;
mod frame;

use std::sync::Arc;

use napi::Status;
use napi::bindgen_prelude::Buffer;
use napi::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
use napi_derive::napi;
use sigo_ghostty_vt as vt;

/// 链接进来的 Ghostty。
#[napi(object)]
pub struct GhosttyInfo {
    /// Ghostty 版本（锁定提交的 `build.zig.zon`）。
    pub version: String,
    /// 锁定的 Ghostty 提交（与 herdr-core 一致）。
    pub commit: String,
    /// libghostty-vt 在运行时自报的库版本。
    pub lib_version: String,
    /// libghostty-vt 在运行时自报的编译优化档。
    pub optimize: String,
}

/// Host 自报的版本信息。
#[napi(object)]
pub struct HostInfo {
    /// Host 的版本（Cargo 工作区版本）。
    pub version: String,
    pub ghostty: GhosttyInfo,
}

/// 读 Host 与链接进来的 Ghostty 的版本；Ghostty 的库版本与优化档在运行时从库里读。
#[napi]
pub fn host_info() -> HostInfo {
    let build = vt::build_info();
    HostInfo {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        ghostty: GhosttyInfo {
            version: vt::GHOSTTY_VERSION.to_owned(),
            commit: vt::COMMIT.to_owned(),
            lib_version: build.version,
            optimize: build.optimize.as_str().to_owned(),
        },
    }
}

/// 不接 core 的差分器：直接喂 VT 字节、取差分帧。契约测试与录制差分序列用；线上订阅走 [`observe_terminal`]。
#[napi]
pub struct ScreenDiffer {
    inner: differ::Differ,
}

#[napi]
impl ScreenDiffer {
    #[napi(constructor)]
    pub fn new(cols: u16, rows: u16) -> ScreenDiffer {
        ScreenDiffer {
            inner: differ::Differ::new(cols, rows),
        }
    }

    /// 喂一段 VT 字节。
    #[napi]
    pub fn write(&mut self, bytes: &[u8]) {
        self.inner.write(bytes);
    }

    /// 改网格尺寸；下一次 `frames` 先给尺寸帧和整屏快照。
    #[napi]
    pub fn resize(&mut self, cols: u16, rows: u16) {
        self.inner.resize(cols, rows);
    }

    /// 取出自上次以来的差分帧（可能为空）。
    #[napi]
    pub fn frames(&mut self) -> Vec<Buffer> {
        self.inner.frames().into_iter().map(Buffer::from).collect()
    }
}

/// 订阅推给 JS 的一件事：一份差分帧，或结束（`unavailable` | `closed` | `lost` | `cancelled`）。
#[napi(object)]
pub struct TerminalHostEvent {
    pub frame: Option<Buffer>,
    pub end: Option<String>,
}

/// 一条进行中的订阅。
#[napi]
pub struct Observation {
    cancel: Arc<core::Cancel>,
}

#[napi]
impl Observation {
    /// 取消订阅：断开 core 连接，随后收到一次 `end: "cancelled"`。
    #[napi]
    pub fn close(&self) {
        self.cancel.cancel();
    }
}

/// 订阅一个终端（observe）：依次连 `sockets`，取 core id 为 `core_id` 的那个，attach `address`。
/// 每份差分帧与最后的结束原因按顺序经 `on_event` 交回 JS 线程；连接在独立线程上读。
#[napi]
pub fn observe_terminal(
    sockets: Vec<String>,
    core_id: String,
    address: String,
    on_event: ThreadsafeFunction<TerminalHostEvent, (), TerminalHostEvent, Status, false>,
) -> Observation {
    let cancel = Arc::new(core::Cancel::default());
    let worker = Arc::clone(&cancel);
    let target = core::Target {
        sockets,
        core_id,
        address,
    };
    std::thread::spawn(move || {
        let mut emit = |frame: Vec<u8>| {
            on_event.call(
                TerminalHostEvent {
                    frame: Some(Buffer::from(frame)),
                    end: None,
                },
                ThreadsafeFunctionCallMode::NonBlocking,
            );
        };
        let end = core::observe(&target, &worker, &mut emit);
        on_event.call(
            TerminalHostEvent {
                frame: None,
                end: Some(end.as_str().to_owned()),
            },
            ThreadsafeFunctionCallMode::NonBlocking,
        );
    });
    Observation { cancel }
}
