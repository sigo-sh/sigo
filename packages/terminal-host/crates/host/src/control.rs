//! 输入与接管（SIGO-180）：在订阅的同一条 core 连接上另开一个 active 通道，写按键、粘贴、尺寸与焦点。
//!
//! 订阅本身是 observe 通道（画面只从那里来）；接管时在同一条连接的 channel 0 上发 `terminal.attach`
//! （`observe:false` + 本窗格网格，core 据此调整 PTY 尺寸），拿到通道号前的输入按序排队，回复一到原样冲出，
//! 所以「接管 + 这次按键」可以连着发，不必等任何回执。写由调用方（JS 线程）直接做，读线程只处理回复、
//! 归还 active 通道的 credit 和关流；两边写同一个 socket，经 [`Control`] 里的锁串行，帧不会交错。
//!
//! 自动应答（AUTOMATIC_INPUT）：core 自己应答终端查询并从输出里去掉，本机 VT 的应答一律丢弃，与改造前
//! 渲染端不回写应答一致；协商结果只随 `Active` 事件报给上层。已写出但结果未知的输入不重放：连接断开时
//! 排队中的输入报 `Unsent`，已写出的不再管。

use crate::{input::LegacyEdit, session::Session};
use sigo_ghostty_vt::{KeyAction, KeyInput, mods};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

pub const DATA: u8 = 0;
pub const CREDIT: u8 = 1;
pub const CLOSE: u8 = 2;
pub const RESIZE: u8 = 3;
pub const FOCUS: u8 = 4;
pub const FACTS: u8 = 5;
pub const AUTOMATIC_INPUT: u8 = 6;
const HEADER: usize = 9;

/// 接管通道的状态变化与每段输入的结果，按发生顺序交给上层（同一个回调里与差分帧同序）。
#[derive(Debug, Clone, PartialEq)]
pub enum ControlEvent {
    /// active 通道已建立；`automatic_input` 是 core 对 AUTOMATIC_INPUT 的协商结果。
    Active { automatic_input: bool, take_id: u32 },
    /// active 通道没了：`unavailable` 是 core 拒绝 attach，`lost` 是 core 关了通道或连接断开。
    Ended { end: ControlEnd, take_id: u32 },
    /// 这段输入已写进 core 的 socket；`at` 是写完时的墙钟毫秒（按键延迟追踪的 `core` 点位）。
    Written { seq: u32, at: f64 },
    /// 这段输入没有发出（没在接管、接管失败或连接已断）。
    Unsent { seq: u32 },
    /// 已尝试写入 socket，无法确认写入了多少。
    Unknown { seq: u32 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ControlEnd {
    Unavailable,
    Lost,
}

impl ControlEnd {
    pub fn as_str(self) -> &'static str {
        match self {
            ControlEnd::Unavailable => "unavailable",
            ControlEnd::Lost => "lost",
        }
    }
}

enum Pending {
    Input(u32, Vec<u8>),
    Key(KeyWrite),
    GuardedPaste(PasteWrite),
    Resize(u16, u16),
    Focus(bool),
}

struct PasteWrite {
    seq: u32,
    bytes: Vec<u8>,
    take_id: u32,
    bracketed: bool,
}

impl Pending {
    /// attach 尚未返回时只保留连续 resize 的最后一个，输入和焦点仍按原顺序执行。
    fn enqueue(self, queue: &mut Vec<Self>) {
        if matches!(self, Self::Resize(..)) && matches!(queue.last(), Some(Self::Resize(..))) {
            queue.pop();
        }
        queue.push(self);
    }

    fn input_seq(&self) -> Option<u32> {
        match self {
            Self::Input(seq, _) => Some(*seq),
            Self::Key(key) => Some(key.seq),
            Self::GuardedPaste(paste) => Some(paste.seq),
            _ => None,
        }
    }
}

struct KeyWrite {
    seq: u32,
    take_id: u32,
    input: KeyInput,
    legacy_edit: Option<LegacyEdit>,
}

#[derive(Clone, Copy)]
enum KeyEncoding {
    Raw,
    LegacyEdit { edit: LegacyEdit, modifiers: u16 },
}

enum Active {
    None,
    /// 已发 attach，等 channel 0 上 `id` 的回复；`release` 表示期间被放开，回复到了立刻关掉。
    Attaching {
        id: u64,
        queue: Vec<Pending>,
        release: bool,
    },
    Live {
        channel: u32,
        /// core 接受 AUTOMATIC_INPUT：终端应答按它发（不算人的活动）。
        automatic: bool,
    },
}

struct State {
    #[cfg(unix)]
    writer: Option<Box<dyn std::io::Write + Send>>,
    /// observe 通道已建立：之后才接受接管。
    streaming: bool,
    address: String,
    expected_instance: Option<crate::core::Instance>,
    active: Active,
    take_id: u32,
    /// 本端关掉、core 还可能发来尾帧的通道。
    closing: Vec<u32>,
    next_id: u64,
    /// 最近一次的显示信息（FACTS，SIGO-193：格子像素）；接管建立时补发。
    facts: Option<Vec<u8>>,
    /// 当前 active 通道确实写出过、还没有松开的物理键。
    pressed: HashMap<String, KeyEncoding>,
}

type Emit = Box<dyn Fn(ControlEvent) + Send + Sync>;

/// 一条订阅的接管通道。JS 线程调 `take` / `input` / `resize` / `focus` / `release`，读线程调 `on_*`。
pub struct Control {
    state: Mutex<State>,
    emit: Emit,
}

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

fn frame(channel: u32, kind: u8, payload: &[u8]) -> Vec<u8> {
    let mut message = Vec::with_capacity(HEADER + payload.len());
    message.extend_from_slice(&channel.to_le_bytes());
    message.push(kind);
    message.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    message.extend_from_slice(payload);
    message
}

fn grid(cols: u16, rows: u16) -> [u8; 4] {
    let [c0, c1] = cols.to_le_bytes();
    let [r0, r1] = rows.to_le_bytes();
    [c0, c1, r0, r1]
}

impl Control {
    pub fn new(emit: impl Fn(ControlEvent) + Send + Sync + 'static) -> Arc<Control> {
        Arc::new(Control {
            state: Mutex::new(State {
                #[cfg(unix)]
                writer: None,
                streaming: false,
                address: String::new(),
                expected_instance: None,
                active: Active::None,
                take_id: 0,
                closing: Vec::new(),
                // 1、2 是 hello 与 observe 的 attach。
                next_id: 3,
                facts: None,
                pressed: HashMap::new(),
            }),
            emit: Box::new(emit),
        })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// 读线程连上一个 core socket 时登记写端（换 socket 时覆盖）。
    #[cfg(unix)]
    pub fn connect(&self, writer: std::os::unix::net::UnixStream) {
        let mut state = self.lock();
        state.writer = Some(Box::new(writer));
        state.streaming = false;
    }

    /// observe 通道已建立，开始接受接管。
    pub fn streaming(&self, address: &str) {
        let mut state = self.lock();
        state.streaming = true;
        state.address = address.to_owned();
    }

    /// 专用图片写入通道的 active 附着也必须对应观察到的实例。
    pub fn expect_instance(&self, instance: crate::core::Instance) {
        self.lock().expected_instance = Some(instance);
    }

    /// 写一帧（读线程归还 credit 也走这里，与输入串行）。
    pub fn write(&self, channel: u32, kind: u8, payload: &[u8]) -> std::io::Result<()> {
        let mut state = self.lock();
        write_locked(&mut state, channel, kind, payload)
    }

    /// 接管：没有 active 通道时按 `cols`×`rows` attach（core 调整 PTY 尺寸）；已有时只改尺寸。
    pub fn take(&self, cols: u16, rows: u16, take_id: u32) {
        if cols == 0 || rows == 0 {
            return;
        }
        let mut state = self.lock();
        let previous_take = std::mem::replace(&mut state.take_id, take_id);
        if previous_take != take_id {
            state.pressed.clear();
        }
        match &mut state.active {
            Active::Live { channel, automatic } => {
                let channel = *channel;
                let automatic_input = *automatic;
                if write_locked(&mut state, channel, RESIZE, &grid(cols, rows)).is_err() {
                    self.lost(&mut state);
                } else if previous_take != take_id {
                    (self.emit)(ControlEvent::Active {
                        automatic_input,
                        take_id,
                    });
                }
            }
            Active::Attaching { queue, release, .. } => {
                *release = false;
                Pending::Resize(cols, rows).enqueue(queue);
            }
            Active::None => {
                if !state.streaming {
                    drop(state);
                    return (self.emit)(ControlEvent::Ended {
                        end: ControlEnd::Unavailable,
                        take_id,
                    });
                }
                let id = state.next_id;
                state.next_id += 1;
                let request = serde_json::json!({
                    "jsonrpc": "2.0", "id": id, "method": "terminal.attach",
                    "params": { "terminal": state.address, "cols": cols, "rows": rows, "observe": false },
                });
                if write_locked(&mut state, 0, DATA, request.to_string().as_bytes()).is_err() {
                    drop(state);
                    return (self.emit)(ControlEvent::Ended {
                        end: ControlEnd::Lost,
                        take_id,
                    });
                }
                state.active = Active::Attaching {
                    id,
                    queue: Vec::new(),
                    release: false,
                };
            }
        }
    }

    /// 一段输入（按键、粘贴、草稿）。接管中直接写；attach 回复前排队；没在接管就报 `Unsent`。
    pub fn input(&self, seq: u32, bytes: &[u8]) {
        let mut state = self.lock();
        match &mut state.active {
            Active::Live { channel, .. } => {
                let channel = *channel;
                self.send_input(&mut state, channel, seq, bytes);
            }
            Active::Attaching {
                queue,
                release: false,
                ..
            } => {
                queue.push(Pending::Input(seq, bytes.to_vec()));
            }
            _ => self.refuse(seq),
        }
    }

    /// 带接管代次及 DEC 2004 守卫的粘贴。排队时保留守卫，到写入点再验证。
    pub fn guarded_paste(
        &self,
        seq: u32,
        bytes: &[u8],
        take_id: u32,
        bracketed: bool,
        current_mode: Option<bool>,
    ) {
        const END: &[u8] = b"\x1b[201~";
        if bytes.is_empty()
            || bytes.len() > 64 * 1024
            || (bracketed
                && bytes
                    .strip_prefix(b"\x1b[200~")
                    .and_then(|inner| inner.strip_suffix(END))
                    .is_none_or(|inner| inner.windows(END.len()).any(|part| part == END)))
        {
            return self.refuse(seq);
        }
        let mut state = self.lock();
        if state.take_id != take_id {
            return self.refuse(seq);
        }
        let paste = PasteWrite {
            seq,
            bytes: bytes.to_vec(),
            take_id,
            bracketed,
        };
        match &mut state.active {
            Active::Live { channel, .. } => {
                let channel = *channel;
                self.send_guarded_paste(&mut state, channel, paste, current_mode);
            }
            Active::Attaching {
                queue,
                release: false,
                ..
            } => queue.push(Pending::GuardedPaste(paste)),
            _ => self.refuse(seq),
        }
    }

    pub fn key_input(
        &self,
        seq: u32,
        input: KeyInput,
        legacy_edit: Option<LegacyEdit>,
        session: &mut Session,
    ) {
        let mut state = self.lock();
        let key = KeyWrite {
            seq,
            take_id: state.take_id,
            input,
            legacy_edit,
        };
        match &mut state.active {
            Active::Live { channel, .. } => {
                let channel = *channel;
                self.send_key(&mut state, channel, key, Some(session));
            }
            Active::Attaching {
                queue,
                release: false,
                ..
            } => queue.push(Pending::Key(key)),
            _ => {
                drop(state);
                (self.emit)(ControlEvent::Unsent { seq });
            }
        }
    }

    /// 这段输入没法发（按键事件不合规、还不知道终端状态，SIGO-186）：直接报 `Unsent`。
    pub fn refuse(&self, seq: u32) {
        (self.emit)(ControlEvent::Unsent { seq });
    }

    /// 接管中改 PTY 尺寸（窗格变了）；没在接管时忽略。
    pub fn resize(&self, cols: u16, rows: u16) {
        if cols == 0 || rows == 0 {
            return;
        }
        self.command(Pending::Resize(cols, rows));
    }

    /// 接管中报焦点（FOCUS 帧）；没在接管时忽略。
    pub fn focus(&self, focused: bool) {
        self.command(Pending::Focus(focused));
    }

    /// 显示信息（SIGO-193）：本窗格的格子像素，core 据此回答程序的像素尺寸查询（kitty 图片按它排版）。
    /// 接管中直接发 FACTS 帧；没在接管时记下，接管建立时补发。
    pub fn facts(&self, cell_width: u32, cell_height: u32) {
        let payload = serde_json::json!({ "cell": [cell_width, cell_height] })
            .to_string()
            .into_bytes();
        let mut state = self.lock();
        state.facts = Some(payload.clone());
        if let Active::Live { channel, .. } = state.active
            && write_locked(&mut state, channel, FACTS, &payload).is_err()
        {
            self.lost(&mut state);
        }
    }

    /// 终端对程序的应答（SIGO-193：kitty 图片应答）。只在接管中发：core 接受 AUTOMATIC_INPUT 时按它发
    /// （不算人的活动），否则按普通输入发；没在接管时丢弃（observe 通道不能写，core 等不到就按没人回答处理）。
    pub fn reply(&self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        let mut state = self.lock();
        if let Active::Live { channel, automatic } = state.active {
            let kind = if automatic { AUTOMATIC_INPUT } else { DATA };
            if write_locked(&mut state, channel, kind, bytes).is_err() {
                self.lost(&mut state);
            }
        }
    }

    fn command(&self, command: Pending) {
        let mut state = self.lock();
        match &mut state.active {
            Active::Live { channel, .. } => {
                let channel = *channel;
                if write_pending(&mut state, channel, &command).is_err() {
                    self.lost(&mut state);
                }
            }
            Active::Attaching {
                queue,
                release: false,
                ..
            } => command.enqueue(queue),
            _ => {}
        }
    }

    /// 放开接管：关掉 active 通道（CLOSE），PTY 尺寸留在 core 那里，与改造前关掉 active 流一致。
    pub fn release(&self) {
        let mut state = self.lock();
        state.pressed.clear();
        match std::mem::replace(&mut state.active, Active::None) {
            Active::Live { channel, .. } => {
                state.closing.push(channel);
                let _ = write_locked(&mut state, channel, CLOSE, &[]);
            }
            Active::Attaching { id, queue, .. } => {
                state.active = Active::Attaching {
                    id,
                    queue: Vec::new(),
                    release: true,
                };
                drop(state);
                self.unsent(queue);
            }
            Active::None => {}
        }
    }

    /// 读线程：channel 0 上的一条 JSON-RPC 回复。是接管 attach 的回复就处理并返回 true。
    #[cfg(test)]
    fn on_reply(&self, payload: &[u8]) -> bool {
        self.on_reply_with_session(payload, None)
    }

    pub fn on_reply_with_session(&self, payload: &[u8], mut session: Option<&mut Session>) -> bool {
        let Ok(value) = serde_json::from_slice::<serde_json::Value>(payload) else {
            return false;
        };
        let mut state = self.lock();
        let Active::Attaching { id, .. } = &state.active else {
            return false;
        };
        if value["id"] != *id {
            return false;
        }
        let take_id = state.take_id;
        let Active::Attaching { queue, release, .. } =
            std::mem::replace(&mut state.active, Active::None)
        else {
            return false;
        };
        let channel = value["result"]["channel"]
            .as_u64()
            .and_then(|channel| u32::try_from(channel).ok())
            .filter(|channel| *channel >= 1);
        let Some(channel) = channel else {
            drop(state);
            self.unsent(queue);
            if !release {
                (self.emit)(ControlEvent::Ended {
                    end: ControlEnd::Unavailable,
                    take_id,
                });
            }
            return true;
        };
        let changed = state.expected_instance.is_some_and(|expected| {
            crate::core::Instance::of(&value["result"]["terminal"]) != Some(expected)
        });
        if release || changed {
            state.closing.push(channel);
            let _ = write_locked(&mut state, channel, CLOSE, &[]);
            if changed && !release {
                drop(state);
                self.unsent(queue);
                (self.emit)(ControlEvent::Ended {
                    end: ControlEnd::Unavailable,
                    take_id,
                });
            }
            return true;
        }
        let automatic_input = value["result"]["automatic_input"] == true;
        state.active = Active::Live {
            channel,
            automatic: automatic_input,
        };
        (self.emit)(ControlEvent::Active {
            automatic_input,
            take_id,
        });
        if let Some(facts) = state.facts.clone()
            && write_locked(&mut state, channel, FACTS, &facts).is_err()
        {
            self.lost(&mut state);
        }
        for command in queue {
            if !matches!(state.active, Active::Live { .. }) {
                if let Some(seq) = command.input_seq() {
                    (self.emit)(ControlEvent::Unsent { seq });
                }
                continue;
            }
            match command {
                Pending::Input(seq, bytes) => {
                    self.send_input(&mut state, channel, seq, &bytes);
                }
                Pending::Key(key) => {
                    self.send_key(&mut state, channel, key, session.as_deref_mut())
                }
                Pending::GuardedPaste(paste) => {
                    let mode = session.as_deref().and_then(Session::bracketed_paste);
                    self.send_guarded_paste(&mut state, channel, paste, mode);
                }
                other => {
                    if write_pending(&mut state, channel, &other).is_err() {
                        self.lost(&mut state);
                    }
                }
            }
        }
        true
    }

    /// 读线程：这个通道是不是接管（或刚放开的）通道；是就处理这一帧并返回 true。
    pub fn on_frame(&self, channel: u32, kind: u8, payload: &[u8]) -> bool {
        let mut state = self.lock();
        if let Some(index) = state.closing.iter().position(|closing| *closing == channel) {
            if kind == CLOSE {
                state.closing.swap_remove(index);
            }
            return true;
        }
        let Active::Live { channel: live, .. } = state.active else {
            return false;
        };
        if live != channel {
            return false;
        }
        match kind {
            // 画面只从 observe 通道取：active 通道的输出只归还 credit。
            DATA if !payload.is_empty() => {
                let credit = (payload.len() as u32).to_le_bytes();
                if write_locked(&mut state, channel, CREDIT, &credit).is_err() {
                    self.lost(&mut state);
                }
            }
            CLOSE => {
                state.active = Active::None;
                state.pressed.clear();
                let take_id = state.take_id;
                drop(state);
                (self.emit)(ControlEvent::Ended {
                    end: ControlEnd::Lost,
                    take_id,
                });
            }
            _ => {}
        }
        true
    }

    /// 读线程：连接结束（换 socket、断开或订阅结束）。排队的输入报 `Unsent`，接管中的报 `lost`。
    pub fn disconnect(&self) {
        let mut state = self.lock();
        #[cfg(unix)]
        {
            state.writer = None;
        }
        state.streaming = false;
        state.closing.clear();
        state.pressed.clear();
        let take_id = state.take_id;
        match std::mem::replace(&mut state.active, Active::None) {
            Active::None => {}
            Active::Live { .. } => {
                drop(state);
                (self.emit)(ControlEvent::Ended {
                    end: ControlEnd::Lost,
                    take_id,
                });
            }
            Active::Attaching { queue, release, .. } => {
                drop(state);
                self.unsent(queue);
                if !release {
                    (self.emit)(ControlEvent::Ended {
                        end: ControlEnd::Lost,
                        take_id,
                    });
                }
            }
        }
    }

    fn send_input(&self, state: &mut State, channel: u32, seq: u32, bytes: &[u8]) -> bool {
        if bytes.is_empty() {
            (self.emit)(ControlEvent::Written { seq, at: now_ms() });
            return false;
        }
        match write_locked(state, channel, DATA, bytes) {
            Ok(()) => {
                (self.emit)(ControlEvent::Written { seq, at: now_ms() });
                true
            }
            Err(_) => {
                (self.emit)(ControlEvent::Unknown { seq });
                self.lost(state);
                false
            }
        }
    }

    fn send_key(
        &self,
        state: &mut State,
        channel: u32,
        key: KeyWrite,
        session: Option<&mut Session>,
    ) {
        if key.take_id != state.take_id {
            return self.refuse(key.seq);
        }
        let Some(session) = session else {
            return self.refuse(key.seq);
        };
        let traditional = session.legacy_editing_available();
        let modifiers = key.input.mods & (mods::SHIFT | mods::CTRL | mods::ALT | mods::SUPER);
        let encoding = match key.input.action {
            KeyAction::Press => {
                state.pressed.remove(&key.input.code);
                Some(match key.legacy_edit {
                    Some(edit) if traditional => KeyEncoding::LegacyEdit { edit, modifiers },
                    _ => KeyEncoding::Raw,
                })
            }
            KeyAction::Repeat => state.pressed.get(&key.input.code).copied(),
            KeyAction::Release => state.pressed.remove(&key.input.code),
        };
        let bytes = match encoding {
            Some(KeyEncoding::Raw) => session.encode_key(&key.input),
            Some(KeyEncoding::LegacyEdit {
                edit,
                modifiers: initial,
            }) if traditional
                && key.input.action != KeyAction::Release
                && key.legacy_edit == Some(edit)
                && modifiers == initial =>
            {
                Some(edit.bytes().to_vec())
            }
            _ => Some(Vec::new()),
        };
        let Some(bytes) = bytes else {
            return self.refuse(key.seq);
        };
        if self.send_input(state, channel, key.seq, &bytes)
            && key.input.action == KeyAction::Press
            && key.input.code != "Unidentified"
            && let Some(encoding) = encoding
        {
            state.pressed.insert(key.input.code, encoding);
        }
    }

    fn send_guarded_paste(
        &self,
        state: &mut State,
        channel: u32,
        paste: PasteWrite,
        current_mode: Option<bool>,
    ) {
        if paste.take_id != state.take_id || current_mode != Some(paste.bracketed) {
            return self.refuse(paste.seq);
        }
        self.send_input(state, channel, paste.seq, &paste.bytes);
    }

    fn lost(&self, state: &mut State) {
        state.active = Active::None;
        state.pressed.clear();
        (self.emit)(ControlEvent::Ended {
            end: ControlEnd::Lost,
            take_id: state.take_id,
        });
    }

    fn unsent(&self, queue: Vec<Pending>) {
        for command in queue {
            if let Some(seq) = command.input_seq() {
                (self.emit)(ControlEvent::Unsent { seq });
            }
        }
    }
}

fn write_pending(state: &mut State, channel: u32, command: &Pending) -> std::io::Result<()> {
    match command {
        Pending::Resize(cols, rows) => write_locked(state, channel, RESIZE, &grid(*cols, *rows)),
        Pending::Focus(focused) => write_locked(state, channel, FOCUS, &[u8::from(*focused)]),
        Pending::Input(_, bytes) => write_locked(state, channel, DATA, bytes),
        Pending::Key(_) => unreachable!("按键必须用当前终端模式编码"),
        Pending::GuardedPaste(_) => unreachable!("粘贴必须校验当前模式后再写"),
    }
}

#[cfg(unix)]
fn write_locked(state: &mut State, channel: u32, kind: u8, payload: &[u8]) -> std::io::Result<()> {
    match state.writer.as_mut() {
        Some(writer) => writer.write_all(&frame(channel, kind, payload)),
        None => Err(std::io::ErrorKind::NotConnected.into()),
    }
}

#[cfg(not(unix))]
fn write_locked(
    _state: &mut State,
    _channel: u32,
    _kind: u8,
    _payload: &[u8],
) -> std::io::Result<()> {
    Err(std::io::ErrorKind::Unsupported.into())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::io::Read;
    use std::os::unix::net::UnixStream;
    use std::sync::mpsc;
    use std::time::Instant;

    /// 假 core：socketpair 的另一头，按帧读出 Host 写了什么。
    fn read_frame(core: &mut UnixStream) -> (u32, u8, Vec<u8>) {
        let mut header = [0u8; HEADER];
        core.read_exact(&mut header).unwrap();
        let channel = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
        let length = u32::from_le_bytes([header[5], header[6], header[7], header[8]]) as usize;
        let mut payload = vec![0u8; length];
        core.read_exact(&mut payload).unwrap();
        (channel, header[4], payload)
    }

    fn setup() -> (Arc<Control>, UnixStream, mpsc::Receiver<ControlEvent>) {
        let (host, core) = UnixStream::pair().unwrap();
        let (send, events) = mpsc::channel();
        let send = Mutex::new(send);
        let control = Control::new(move |event| {
            let _ = send.lock().unwrap().send(event);
        });
        control.connect(host);
        control.streaming("t7");
        (control, core, events)
    }

    fn drain(events: &mpsc::Receiver<ControlEvent>) -> Vec<ControlEvent> {
        events.try_iter().collect()
    }

    fn keyboard_session() -> Session {
        let mut session = Session::new(false, Box::new(|_| {}));
        session.attach(crate::differ::Differ::new(80, 24), Instant::now());
        session.write(b"ready", Instant::now());
        session
    }

    fn key_a(action: KeyAction) -> KeyInput {
        KeyInput {
            action,
            code: "KeyA".into(),
            mods: 0,
            text: "a".into(),
            unshifted: 97,
        }
    }

    fn attach_reply(id: u64, channel: u32) -> Vec<u8> {
        serde_json::json!({
            "jsonrpc": "2.0", "id": id,
            "result": { "channel": channel, "automatic_input": true, "terminal": { "address": "t7" } },
        })
        .to_string()
        .into_bytes()
    }

    #[test]
    fn 部分写入后报结果未知并停止后续写入() {
        use std::io::{Error, ErrorKind, Result, Write};
        use std::sync::atomic::{AtomicUsize, Ordering};

        struct PartialWriter(Arc<AtomicUsize>);
        impl Write for PartialWriter {
            fn write(&mut self, data: &[u8]) -> Result<usize> {
                if self.0.fetch_add(1, Ordering::Relaxed) == 0 {
                    Ok(data.len() - 1)
                } else {
                    Err(Error::from(ErrorKind::BrokenPipe))
                }
            }
            fn flush(&mut self) -> Result<()> {
                Ok(())
            }
        }

        let (control, mut core, events) = setup();
        control.take(80, 24, 41);
        let (_, _, payload) = read_frame(&mut core);
        let request: serde_json::Value = serde_json::from_slice(&payload).unwrap();
        control.input(1, b"x");
        control.input(2, b"y");
        let calls = Arc::new(AtomicUsize::new(0));
        control.lock().writer = Some(Box::new(PartialWriter(calls.clone())));
        assert!(control.on_reply(&attach_reply(request["id"].as_u64().unwrap(), 5)));
        assert_eq!(calls.load(Ordering::Relaxed), 2);
        assert_eq!(
            drain(&events),
            vec![
                ControlEvent::Active {
                    automatic_input: true,
                    take_id: 41,
                },
                ControlEvent::Unknown { seq: 1 },
                ControlEvent::Ended {
                    end: ControlEnd::Lost,
                    take_id: 41
                },
                ControlEvent::Unsent { seq: 2 },
            ],
        );
    }

    #[test]
    fn 接管与这次按键连着发_回复前的输入按序排队() {
        let (control, mut core, events) = setup();
        control.take(100, 30, 41);
        control.input(1, b"a");
        control.resize(110, 30);
        control.resize(90, 30);
        control.input(2, b"b");

        // core 先只看到 attach：带本窗格网格、observe:false。
        let (channel, kind, payload) = read_frame(&mut core);
        assert_eq!((channel, kind), (0, DATA));
        let request: serde_json::Value = serde_json::from_slice(&payload).unwrap();
        assert_eq!(request["method"], "terminal.attach");
        assert_eq!(request["params"]["terminal"], "t7");
        assert_eq!(request["params"]["cols"], 100);
        assert_eq!(request["params"]["rows"], 30);
        assert_eq!(request["params"]["observe"], false);
        assert!(drain(&events).is_empty());

        assert!(control.on_reply(&attach_reply(request["id"].as_u64().unwrap(), 5)));
        assert_eq!(read_frame(&mut core), (5, DATA, b"a".to_vec()));
        assert_eq!(read_frame(&mut core), (5, RESIZE, vec![90, 0, 30, 0]));
        assert_eq!(read_frame(&mut core), (5, DATA, b"b".to_vec()));
        let events = drain(&events);
        assert_eq!(
            events[0],
            ControlEvent::Active {
                automatic_input: true,
                take_id: 41,
            }
        );
        assert!(matches!(events[1], ControlEvent::Written { seq: 1, .. }));
        assert!(matches!(events[2], ControlEvent::Written { seq: 2, .. }));
    }

    #[test]
    fn 接管确认前排队的按下和松开按顺序写给核心() {
        let (control, mut core, _) = setup();
        let mut session = keyboard_session();
        session.write(b"\x1b[>11u", Instant::now());
        control.take(80, 24, 41);
        let (_, _, _) = read_frame(&mut core);
        control.key_input(1, key_a(KeyAction::Press), None, &mut session);
        control.key_input(2, key_a(KeyAction::Release), None, &mut session);
        control.on_reply_with_session(&attach_reply(3, 5), Some(&mut session));
        assert_eq!(read_frame(&mut core), (5, DATA, b"\x1b[97u".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"\x1b[97;1:3u".to_vec()));
    }

    #[test]
    fn 排队的编辑键按最终模式编码_旧接管代次不写入() {
        let (control, mut core, events) = setup();
        let mut session = keyboard_session();
        let key = |action| sigo_ghostty_vt::KeyInput {
            code: "ArrowLeft".into(),
            mods: sigo_ghostty_vt::mods::ALT,
            action,
            text: String::new(),
            unshifted: 0,
        };
        control.take(80, 24, 41);
        let _ = read_frame(&mut core);
        control.key_input(
            1,
            key(KeyAction::Press),
            Some(LegacyEdit::WordLeft),
            &mut session,
        );
        control.take(90, 24, 42);
        control.key_input(
            2,
            key(KeyAction::Press),
            Some(LegacyEdit::WordLeft),
            &mut session,
        );
        control.key_input(
            3,
            key(KeyAction::Repeat),
            Some(LegacyEdit::WordLeft),
            &mut session,
        );
        control.key_input(
            4,
            key(KeyAction::Release),
            Some(LegacyEdit::WordLeft),
            &mut session,
        );
        session.write(b"\x1b[>11u", Instant::now());
        control.input(5, b"barrier");
        assert!(control.on_reply_with_session(&attach_reply(3, 5), Some(&mut session)));
        assert_eq!(read_frame(&mut core), (5, RESIZE, vec![90, 0, 24, 0]));
        assert_eq!(read_frame(&mut core), (5, DATA, b"\x1b[1;3:1D".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"\x1b[1;3:2D".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"\x1b[1;3:3D".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"barrier".to_vec()));
        assert_eq!(drain(&events)[1], ControlEvent::Unsent { seq: 1 });
    }

    #[test]
    fn 传统编辑连发需要当前标记和按下时的修饰一致() {
        let (control, mut core, _) = setup();
        let mut session = keyboard_session();
        control.take(80, 24, 41);
        let _ = read_frame(&mut core);
        control.on_reply_with_session(&attach_reply(3, 5), Some(&mut session));
        let alt = sigo_ghostty_vt::mods::ALT;
        let backspace = |action, mods| KeyInput {
            action,
            code: "Backspace".into(),
            mods,
            text: String::new(),
            unshifted: 0,
        };
        let edit = Some(LegacyEdit::DeleteWord);
        control.key_input(1, backspace(KeyAction::Press, alt), edit, &mut session);
        control.key_input(2, backspace(KeyAction::Repeat, 0), edit, &mut session);
        control.key_input(3, backspace(KeyAction::Repeat, alt), None, &mut session);
        control.input(4, b"barrier");
        control.key_input(5, backspace(KeyAction::Repeat, alt), edit, &mut session);
        control.key_input(6, backspace(KeyAction::Release, 0), edit, &mut session);
        control.input(7, b"end");
        assert_eq!(read_frame(&mut core), (5, DATA, b"\x17".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"barrier".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"\x17".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"end".to_vec()));
    }

    #[test]
    fn 已发送传统编辑按下后启用增强模式_连发松开不产生孤立键() {
        let (control, mut core, _) = setup();
        let mut session = keyboard_session();
        control.take(80, 24, 41);
        let _ = read_frame(&mut core);
        control.on_reply_with_session(&attach_reply(3, 5), Some(&mut session));
        control.key_input(
            1,
            key_a(KeyAction::Press),
            Some(LegacyEdit::WordLeft),
            &mut session,
        );
        session.write(b"\x1b[>11u", Instant::now());
        control.key_input(
            2,
            key_a(KeyAction::Repeat),
            Some(LegacyEdit::WordLeft),
            &mut session,
        );
        control.key_input(
            3,
            key_a(KeyAction::Release),
            Some(LegacyEdit::WordLeft),
            &mut session,
        );
        control.input(4, b"barrier");
        assert_eq!(read_frame(&mut core), (5, DATA, b"\x1bb".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"barrier".to_vec()));
    }

    #[test]
    fn 接管期间程序切换粘贴模式_旧包装不写入核心() {
        let (control, mut core, events) = setup();
        let mut session = crate::session::Session::new(false, Box::new(|_| {}));
        session.attach(crate::differ::Differ::new(80, 24), Instant::now());
        session.write(b"\x1b[?2004h", Instant::now());
        assert_eq!(session.bracketed_paste(), Some(true));
        control.take(80, 24, 41);
        let (_, _, _) = read_frame(&mut core);
        control.guarded_paste(
            1,
            b"\x1b[200~paste\x1b[201~",
            41,
            true,
            session.bracketed_paste(),
        );
        control.input(2, b"x");
        session.write(b"\x1b[?2004l", Instant::now());
        assert_eq!(session.bracketed_paste(), Some(false));
        control.guarded_paste(3, b"safe", 41, false, session.bracketed_paste());
        control.input(4, b"z");

        assert!(control.on_reply_with_session(&attach_reply(3, 5), Some(&mut session)));
        assert_eq!(read_frame(&mut core), (5, DATA, b"x".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"safe".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"z".to_vec()));
        let events = drain(&events);
        assert_eq!(events[1], ControlEvent::Unsent { seq: 1 });
        assert!(matches!(events[2], ControlEvent::Written { seq: 2, .. }));
        assert!(matches!(events[3], ControlEvent::Written { seq: 3, .. }));
        assert!(matches!(events[4], ControlEvent::Written { seq: 4, .. }));
        assert_eq!(events.len(), 5);
    }

    #[test]
    fn 新接管代次拒绝旧粘贴_不影响新代次的合法输入() {
        let (control, mut core, events) = setup();
        let mut session = keyboard_session();
        control.take(80, 24, 41);
        let (_, _, _) = read_frame(&mut core);
        control.guarded_paste(1, b"stale", 41, false, Some(false));
        control.take(90, 30, 42);
        control.guarded_paste(2, b"current", 42, false, Some(false));
        assert!(control.on_reply_with_session(&attach_reply(3, 5), Some(&mut session)));
        assert_eq!(read_frame(&mut core), (5, RESIZE, vec![90, 0, 30, 0]));
        assert_eq!(read_frame(&mut core), (5, DATA, b"current".to_vec()));
        let events = drain(&events);
        assert!(matches!(
            events[0],
            ControlEvent::Active { take_id: 42, .. }
        ));
        assert_eq!(events[1], ControlEvent::Unsent { seq: 1 });
        assert!(matches!(events[2], ControlEvent::Written { seq: 2, .. }));
        assert_eq!(events.len(), 3);
    }

    #[test]
    fn 连发和松键只跟随该写入通道真正发出的按下() {
        let (control, mut core, _) = setup();
        let mut session = keyboard_session();
        session.write(b"\x1b[>11u", Instant::now());
        control.take(80, 24, 41);
        let (_, _, _) = read_frame(&mut core);
        control.key_input(1, key_a(KeyAction::Press), None, &mut session);
        control.release();
        control.take(80, 24, 41);
        control.on_reply(&attach_reply(3, 5));
        assert_eq!(read_frame(&mut core), (5, RESIZE, vec![80, 0, 24, 0]));

        for (seq, action) in [
            (2, KeyAction::Repeat),
            (3, KeyAction::Release),
            (4, KeyAction::Press),
            (5, KeyAction::Repeat),
            (6, KeyAction::Release),
            (7, KeyAction::Release),
        ] {
            control.key_input(seq, key_a(action), None, &mut session);
        }
        control.input(8, b"barrier");
        control.release();
        assert_eq!(read_frame(&mut core), (5, DATA, b"\x1b[97u".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"\x1b[97;1:2u".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"\x1b[97;1:3u".to_vec()));
        assert_eq!(read_frame(&mut core), (5, DATA, b"barrier".to_vec()));
        assert_eq!(read_frame(&mut core), (5, CLOSE, vec![]));
    }

    #[test]
    fn 格子像素随_facts_帧报给_core_接管建立时补发最近一次() {
        let (control, mut core, _events) = setup();
        control.facts(9, 18);
        control.take(80, 24, 41);
        let (_, _, payload) = read_frame(&mut core);
        let id = serde_json::from_slice::<serde_json::Value>(&payload).unwrap()["id"]
            .as_u64()
            .unwrap();
        control.on_reply(&attach_reply(id, 3));
        let (channel, kind, payload) = read_frame(&mut core);
        assert_eq!((channel, kind), (3, FACTS));
        let facts: serde_json::Value = serde_json::from_slice(&payload).unwrap();
        assert_eq!(facts, serde_json::json!({ "cell": [9, 18] }));
        control.facts(10, 20);
        let (_, kind, payload) = read_frame(&mut core);
        assert_eq!(kind, FACTS);
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&payload).unwrap()["cell"],
            serde_json::json!([10, 20])
        );
    }

    #[test]
    fn 终端应答按协商走_automatic_input_没在接管时丢弃() {
        let (control, mut core, _events) = setup();
        control.reply(b"\x1b_Gi=1;OK\x1b\\");
        control.take(80, 24, 41);
        let (_, _, payload) = read_frame(&mut core);
        let id = serde_json::from_slice::<serde_json::Value>(&payload).unwrap()["id"]
            .as_u64()
            .unwrap();
        control.on_reply(&attach_reply(id, 3));
        control.reply(b"\x1b_Gi=2;OK\x1b\\");
        assert_eq!(
            read_frame(&mut core),
            (3, AUTOMATIC_INPUT, b"\x1b_Gi=2;OK\x1b\\".to_vec())
        );
    }

    #[test]
    fn 接管中直接写_再次接管只改尺寸_焦点走_focus_帧() {
        let (control, mut core, events) = setup();
        control.take(80, 24, 41);
        let (_, _, payload) = read_frame(&mut core);
        let id = serde_json::from_slice::<serde_json::Value>(&payload).unwrap()["id"]
            .as_u64()
            .unwrap();
        control.on_reply(&attach_reply(id, 3));
        control.input(7, "你好\r".as_bytes());
        assert_eq!(
            read_frame(&mut core),
            (3, DATA, "你好\r".as_bytes().to_vec())
        );
        control.take(120, 40, 41);
        assert_eq!(read_frame(&mut core), (3, RESIZE, vec![120, 0, 40, 0]));
        control.focus(true);
        assert_eq!(read_frame(&mut core), (3, FOCUS, vec![1]));
        // active 通道的输出只归还 credit。
        assert!(control.on_frame(3, DATA, b"xyz"));
        assert_eq!(
            read_frame(&mut core),
            (3, CREDIT, 3u32.to_le_bytes().to_vec())
        );
        assert!(!control.on_frame(1, DATA, b"observe"));
        assert!(
            drain(&events)
                .iter()
                .any(|event| matches!(event, ControlEvent::Written { seq: 7, .. }))
        );
    }

    #[test]
    fn 没在接管的输入不发_报_unsent() {
        let (control, _core, events) = setup();
        control.input(4, b"x");
        assert_eq!(drain(&events), vec![ControlEvent::Unsent { seq: 4 }]);
    }

    #[test]
    fn core_拒绝_attach_时排队的输入报_unsent_并以_unavailable_结束() {
        let (control, mut core, events) = setup();
        control.take(80, 24, 41);
        control.input(1, b"a");
        let (_, _, payload) = read_frame(&mut core);
        let id = serde_json::from_slice::<serde_json::Value>(&payload).unwrap()["id"].clone();
        let error = serde_json::json!({
            "jsonrpc": "2.0", "id": id, "error": { "code": 1, "message": "x", "data": { "kind": "finished" } },
        });
        assert!(control.on_reply(error.to_string().as_bytes()));
        assert_eq!(
            drain(&events),
            vec![
                ControlEvent::Unsent { seq: 1 },
                ControlEvent::Ended {
                    end: ControlEnd::Unavailable,
                    take_id: 41
                }
            ]
        );
    }

    #[test]
    fn 放开后关掉通道_之后的输入不发_尾帧被吞掉() {
        let (control, mut core, events) = setup();
        control.take(80, 24, 41);
        let (_, _, payload) = read_frame(&mut core);
        let id = serde_json::from_slice::<serde_json::Value>(&payload).unwrap()["id"]
            .as_u64()
            .unwrap();
        control.on_reply(&attach_reply(id, 9));
        control.release();
        assert_eq!(read_frame(&mut core), (9, CLOSE, vec![]));
        assert!(control.on_frame(9, DATA, b"tail"));
        assert!(control.on_frame(9, CLOSE, b""));
        assert!(!control.on_frame(9, DATA, b"later"));
        control.input(2, b"z");
        let events = drain(&events);
        assert_eq!(events.last(), Some(&ControlEvent::Unsent { seq: 2 }));
    }

    #[test]
    fn 回复前放开_回复到了立刻关掉_core_关通道报_lost() {
        let (control, mut core, events) = setup();
        control.take(80, 24, 41);
        control.input(1, b"a");
        control.release();
        let (_, _, payload) = read_frame(&mut core);
        let id = serde_json::from_slice::<serde_json::Value>(&payload).unwrap()["id"]
            .as_u64()
            .unwrap();
        control.on_reply(&attach_reply(id, 4));
        assert_eq!(read_frame(&mut core), (4, CLOSE, vec![]));
        assert_eq!(drain(&events), vec![ControlEvent::Unsent { seq: 1 }]);

        control.take(80, 24, 41);
        let (_, _, payload) = read_frame(&mut core);
        let id = serde_json::from_slice::<serde_json::Value>(&payload).unwrap()["id"]
            .as_u64()
            .unwrap();
        control.on_reply(&attach_reply(id, 6));
        assert!(control.on_frame(6, CLOSE, br#"{"reason":"exited"}"#));
        assert_eq!(
            drain(&events),
            vec![
                ControlEvent::Active {
                    automatic_input: true,
                    take_id: 41,
                },
                ControlEvent::Ended {
                    end: ControlEnd::Lost,
                    take_id: 41
                }
            ]
        );
    }

    #[test]
    fn 观察通道建立前接管报_unavailable() {
        let (send, events) = mpsc::channel();
        let send = Mutex::new(send);
        let control = Control::new(move |event| {
            let _ = send.lock().unwrap().send(event);
        });
        control.take(80, 24, 41);
        assert_eq!(
            drain(&events),
            vec![ControlEvent::Ended {
                end: ControlEnd::Unavailable,
                take_id: 41
            }]
        );
    }
}
