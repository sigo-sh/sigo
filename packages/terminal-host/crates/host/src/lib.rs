//! Sigo 终端 Host 的 Node 绑定（napi-rs）。
//!
//! 报版本（SIGO-178）；订阅终端：core 客户端 + 每终端一份原生 VT + 屏幕差分（SIGO-179，帧格式见 ADR-0017）。

mod clipboard_image;
mod control;
mod core;
mod differ;
mod frame;
mod gesture;
mod input;
mod session;

pub use clipboard_image::validate_clipboard_image;

use std::sync::{Arc, Mutex};
use std::time::Instant;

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
    /// 原生回调和请求实现的端口契约，须和加载器一致。
    pub protocol: u32,
    pub legacy_editing: bool,
    pub ghostty: GhosttyInfo,
    /// 只读搜索扩展的锁定身份。
    pub search_extension_sha256: String,
    /// 分页搜索支持每批帧后的画面代次标记。
    pub search_paging: bool,
}

/// 读 Host 与链接进来的 Ghostty 的版本；Ghostty 的库版本与优化档在运行时从库里读。
#[napi]
pub fn host_info() -> HostInfo {
    let build = vt::build_info();
    HostInfo {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        protocol: 2,
        legacy_editing: true,
        search_extension_sha256: vt::SEARCH_EXTENSION_SHA256.to_owned(),
        search_paging: true,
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
        self.inner
            .frames(false)
            .into_iter()
            .map(Buffer::from)
            .collect()
    }

    /// 下一批发整屏快照与历史重来（SIGO-181）。
    #[napi]
    pub fn request_snapshot(&mut self) {
        self.inner.request_snapshot();
    }

    /// 拉取序号 `first` 起的 `count` 行历史，下一批以页帧回（SIGO-181）。
    #[napi]
    pub fn request_history(&mut self, first: f64, count: u32) {
        self.inner.request_history(sequence(first), count as usize);
    }

    /// 打开附加内容（SIGO-193）：链接区段、kitty 图片的放置 / 图片帧、剪贴板帧与 kitty 应答。
    #[napi]
    pub fn enable_extras(&mut self) {
        self.inner.enable_extras();
    }

    /// 渲染端的格子像素（SIGO-193，kitty 图片按它换算）。
    #[napi]
    pub fn set_cell(&mut self, width: u32, height: u32) {
        self.inner.set_cell(width, height);
    }

    /// 取走要交给 core 的终端应答（只有 kitty 图片应答，SIGO-193）。
    #[napi]
    pub fn take_replies(&mut self) -> Buffer {
        self.inner.take_replies().into()
    }

    /// 按当前模式编码一次按键（SIGO-186）；不认识的事件或不产生输出时为空。
    #[napi]
    pub fn encode_key(&mut self, event: input::KeyEvent) -> Buffer {
        input::key(&event)
            .map(|key| match input::LegacyEdit::parse(&event) {
                Some(edit) if self.inner.legacy_editing_available() => {
                    if key.action == vt::KeyAction::Release {
                        Vec::new()
                    } else {
                        edit.bytes().to_vec()
                    }
                }
                _ => self.inner.encode_key(&key),
            })
            .unwrap_or_default()
            .into()
    }

    /// 按当前上报模式编码一次鼠标事件（SIGO-186）；程序没开上报或事件不合规时为空。
    #[napi]
    pub fn encode_mouse(&mut self, event: input::MouseEvent) -> Buffer {
        input::mouse(&event)
            .map(|mouse| self.inner.encode_mouse(&mouse))
            .unwrap_or_default()
            .into()
    }
}

/// JS 数字转历史序号：负数、非数字按 0（序号在 2^53 以内，JS 数字精确表示）。
fn sequence(value: f64) -> u64 {
    if value.is_finite() && value > 0.0 {
        value as u64
    } else {
        0
    }
}

/// 订阅推给 JS 的一件事：一份差分帧，或结束（`unavailable` | `closed` | `lost` | `cancelled`）；
/// SIGO-180 起还有接管通道的变化（`control`：`active` | `unavailable` | `lost`）与每段输入的结果
/// （`written` + `at` 写进 core 的墙钟毫秒，或 `unsent`）。每件事只带其中一项。
#[napi(object)]
pub struct TerminalHostEvent {
    pub direct: Option<bool>,
    pub socket: Option<String>,
    pub host_core_id: Option<String>,
    pub machine_name: Option<String>,
    pub instance_pid: Option<u32>,
    pub instance_created_ms: Option<f64>,
    pub frame: Option<Buffer>,
    pub end: Option<String>,
    pub control: Option<String>,
    pub take_id: Option<u32>,
    pub automatic_input: Option<bool>,
    pub written: Option<u32>,
    pub at: Option<f64>,
    pub unsent: Option<u32>,
    pub unknown: Option<u32>,
    pub search_revision: Option<u32>,
    pub search_frames: Option<f64>,
    pub search_resume_id: Option<u32>,
}

impl TerminalHostEvent {
    fn empty() -> TerminalHostEvent {
        TerminalHostEvent {
            direct: None,
            socket: None,
            host_core_id: None,
            machine_name: None,
            instance_pid: None,
            instance_created_ms: None,
            frame: None,
            end: None,
            control: None,
            take_id: None,
            automatic_input: None,
            written: None,
            at: None,
            unsent: None,
            unknown: None,
            search_revision: None,
            search_frames: None,
            search_resume_id: None,
        }
    }

    fn of_control(event: control::ControlEvent) -> TerminalHostEvent {
        use control::ControlEvent;
        let mut message = TerminalHostEvent::empty();
        match event {
            ControlEvent::Active {
                automatic_input,
                take_id,
            } => {
                message.control = Some("active".to_owned());
                message.automatic_input = Some(automatic_input);
                message.take_id = Some(take_id);
            }
            ControlEvent::Ended { end, take_id } => {
                message.control = Some(end.as_str().to_owned());
                message.take_id = Some(take_id);
            }
            ControlEvent::Written { seq, at } => {
                message.written = Some(seq);
                message.at = Some(at);
            }
            ControlEvent::Unsent { seq } => message.unsent = Some(seq),
            ControlEvent::Unknown { seq } => message.unknown = Some(seq),
        }
        message
    }
}

/// 一条进行中的订阅。
#[napi]
pub struct Observation {
    cancel: Arc<core::Cancel>,
    session: Arc<Mutex<session::Session>>,
    control: Arc<control::Control>,
}

/// 订阅的出帧统计（SIGO-181）：收到的终端字节、出的批数 / 帧数 / 字节、单帧与单批的最大字节数。
#[napi(object)]
pub struct ObservationStats {
    pub bytes_in: f64,
    pub batches: f64,
    pub frames: f64,
    pub bytes_out: f64,
    pub max_frame: f64,
    pub max_batch: f64,
}

#[napi]
impl Observation {
    /// 取消订阅：断开 core 连接，随后收到一次 `end: "cancelled"`。
    #[napi]
    pub fn close(&self) {
        self.cancel.cancel();
    }

    /// 渲染端画完一个显示帧（节拍）：有变化就出下一批（SIGO-181）。
    #[napi]
    pub fn ready(&self) {
        core::lock(&self.session).ready(Instant::now());
    }

    /// 暂停出帧（窗格隐藏）；Host 照常维护状态（SIGO-181）。
    #[napi]
    pub fn pause(&self) {
        core::lock(&self.session).pause();
    }

    /// 恢复出帧：下一批是整屏快照加历史重来（SIGO-181）。
    #[napi]
    pub fn resume(&self, resume_id: Option<u16>) {
        core::lock(&self.session).resume(Instant::now(), resume_id);
    }

    /// 拉取序号 `first` 起的 `count` 行历史，随下一批以页帧回（SIGO-181）。
    #[napi]
    pub fn request_history(&self, first: f64, count: u32) {
        core::lock(&self.session).request_history(sequence(first), count as usize, Instant::now());
    }

    /// 接管（SIGO-180）：在同一条 core 连接上以本窗格网格 attach active 通道（已接管时只改尺寸）。
    #[napi]
    pub fn take(&self, cols: u16, rows: u16, take_id: u32) {
        self.control.take(cols, rows, take_id);
    }

    /// 写一段输入（SIGO-180）；结果以 `written` / `unsent` 事件按 `seq` 报回。
    #[napi]
    pub fn input(&self, seq: u32, bytes: &[u8]) {
        self.control.input(seq, bytes);
    }

    /// 写入前核对 Host 终端模式。普通输入继续沿旧协议处理。
    #[napi]
    pub fn guarded_paste(&self, seq: u32, bytes: &[u8], take_id: u32, bracketed: bool) {
        let session = core::lock(&self.session);
        self.control
            .guarded_paste(seq, bytes, take_id, bracketed, session.bracketed_paste());
    }

    /// 写一次按键（SIGO-186）：按 Host 镜像此刻的模式编码后与 `input` 同样写给 core，结果按 `seq` 报回。
    /// 不产生输出的按键（如 legacy 模式下的松开）报 `written`；事件不合规或还不知道终端状态时报 `unsent`。
    #[napi]
    pub fn key(&self, seq: u32, event: input::KeyEvent) {
        let Some(key) = input::key(&event) else {
            return self.control.refuse(seq);
        };
        let mut session = core::lock(&self.session);
        self.control
            .key_input(seq, key, input::LegacyEdit::parse(&event), &mut session);
    }

    /// 写一次鼠标上报（SIGO-186），规则同 [`Observation::key`]。
    #[napi]
    pub fn mouse(&self, seq: u32, event: input::MouseEvent) {
        let bytes =
            input::mouse(&event).and_then(|mouse| core::lock(&self.session).encode_mouse(&mouse));
        self.write_encoded(seq, bytes);
    }

    /// 接管中改 PTY 尺寸（SIGO-180）。
    #[napi]
    pub fn resize(&self, cols: u16, rows: u16) {
        self.control.resize(cols, rows);
    }

    /// 接管中报焦点（SIGO-180）。
    #[napi]
    pub fn focus(&self, focused: bool) {
        self.control.focus(focused);
    }

    /// 渲染端的格子像素（设备像素，SIGO-193）：Host 的 VT 按它换算 kitty 图片占几格，并经 FACTS 告诉 core
    /// （core 据此回答程序的像素尺寸查询）。
    #[napi]
    pub fn cell(&self, width: u32, height: u32) {
        if width == 0 || height == 0 || width > 1024 || height > 1024 {
            return;
        }
        core::lock(&self.session).set_cell(width, height, Instant::now());
        self.control.facts(width, height);
    }

    /// 放开接管（SIGO-180）：关掉 active 通道。
    #[napi]
    pub fn release(&self) {
        self.control.release();
    }

    /// 出帧统计（SIGO-181）。
    #[napi]
    pub fn stats(&self) -> ObservationStats {
        let stats = core::lock(&self.session).stats();
        ObservationStats {
            bytes_in: stats.bytes_in as f64,
            batches: stats.batches as f64,
            frames: stats.frames as f64,
            bytes_out: stats.bytes_out as f64,
            max_frame: stats.max_frame as f64,
            max_batch: stats.max_batch as f64,
        }
    }
}

impl Observation {
    /// 编码结果写给 core：锁已放开（编码在 Session 锁里，写在 Control 锁里，两把锁不嵌套）。
    fn write_encoded(&self, seq: u32, bytes: Option<Vec<u8>>) {
        match bytes {
            Some(bytes) => self.control.input(seq, &bytes),
            None => self.control.refuse(seq),
        }
    }
}

/// 订阅选项（SIGO-181，可省）。
#[napi(object)]
pub struct ObserveOptions {
    pub report_route: Option<bool>,
    pub expected_pid: Option<u32>,
    pub expected_created_ms: Option<f64>,
    /// 渲染端会发节拍（每画完一个显示帧调一次 `ready`），Host 每个节拍最多出一批帧。省略时按固定间隔合并。
    pub paced: Option<bool>,
    /// 附加内容（SIGO-193）：链接区段、kitty 图片、剪贴板帧，并把 kitty 应答交给 core。省略时不开（旧渲染端）。
    pub extras: Option<bool>,
    pub search_display: Option<bool>,
}

/// 订阅一个终端（observe）：依次连 `sockets`，取 core id 为 `core_id` 的那个，attach `address`。
/// 每份差分帧与最后的结束原因按顺序经 `on_event` 交回 JS 线程；连接在独立线程上读。
#[napi]
pub fn observe_terminal(
    sockets: Vec<String>,
    core_id: String,
    address: String,
    on_event: ThreadsafeFunction<TerminalHostEvent, (), TerminalHostEvent, Status, false>,
    options: Option<ObserveOptions>,
) -> Observation {
    let paced = options
        .as_ref()
        .and_then(|options| options.paced)
        .unwrap_or(false);
    let extras = options
        .as_ref()
        .and_then(|options| options.extras)
        .unwrap_or(false);
    let report_route = options.as_ref().and_then(|options| options.report_route) == Some(true);
    let expected = options.as_ref().and_then(|options| {
        Some(core::Instance {
            pid: options.expected_pid?,
            created_ms: options.expected_created_ms? as u64,
        })
    });
    let on_event = Arc::new(on_event);
    let frames = Arc::clone(&on_event);
    let session = Arc::new(Mutex::new(session::Session::new(
        paced,
        Box::new(move |frame: Vec<u8>| {
            frames.call(
                TerminalHostEvent {
                    frame: Some(Buffer::from(frame)),
                    ..TerminalHostEvent::empty()
                },
                ThreadsafeFunctionCallMode::NonBlocking,
            );
        }),
    )));
    if extras {
        core::lock(&session).enable_extras();
    }
    if options.as_ref().and_then(|options| options.search_display) == Some(true) {
        let displays = Arc::clone(&on_event);
        core::lock(&session).publish_search_displays(Box::new(
            move |revision, frames, resume_id| {
                displays.call(
                    TerminalHostEvent {
                        search_revision: Some(revision),
                        search_frames: Some(frames as f64),
                        search_resume_id: Some(u32::from(resume_id)),
                        ..TerminalHostEvent::empty()
                    },
                    ThreadsafeFunctionCallMode::NonBlocking,
                );
            },
        ));
    }
    // 接管与输入的结果（SIGO-180）：写在 JS 线程或读线程上，事件经同一个回调按发生顺序交回。
    let on_control = Arc::clone(&on_event);
    let control = control::Control::new(move |event| {
        on_control.call(
            TerminalHostEvent::of_control(event),
            ThreadsafeFunctionCallMode::NonBlocking,
        );
    });
    let reader = Arc::clone(&control);
    let cancel = Arc::new(core::Cancel::default());
    let worker = Arc::clone(&cancel);
    let shared = Arc::clone(&session);
    let target = core::Target {
        sockets,
        core_id,
        address,
    };
    std::thread::spawn(move || {
        let end = core::observe(
            &target,
            &worker,
            &shared,
            &reader,
            expected,
            |socket, host_core_id, machine_name, instance| {
                if !report_route {
                    return;
                }
                on_event.call(
                    TerminalHostEvent {
                        direct: Some(machine_name.is_none()),
                        socket: Some(socket.to_owned()),
                        host_core_id: Some(host_core_id.to_owned()),
                        machine_name: machine_name.map(str::to_owned),
                        instance_pid: instance.map(|instance| instance.pid),
                        instance_created_ms: instance.map(|instance| instance.created_ms as f64),
                        ..TerminalHostEvent::empty()
                    },
                    ThreadsafeFunctionCallMode::NonBlocking,
                );
            },
        );
        // 在锁里结束：JS 线程（节拍、恢复）此后不会再出帧，结束事件排在所有帧之后。
        let mut session = core::lock(&shared);
        session.end();
        on_event.call(
            TerminalHostEvent {
                end: Some(end.as_str().to_owned()),
                ..TerminalHostEvent::empty()
            },
            ThreadsafeFunctionCallMode::NonBlocking,
        );
        drop(session);
    });
    Observation {
        cancel,
        session,
        control,
    }
}
