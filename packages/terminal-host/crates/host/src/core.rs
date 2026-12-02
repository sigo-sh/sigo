//! herdr-core 客户端：按 core 公开的协议文档（`schema/README.md`、`hc.openrpc.json`）实现，不依赖它的内部 crate。
//!
//! 一条订阅一条连接：plain 模式 `hello`（framed）→ 核对 core id → `terminal.attach`（observe +
//! resize_notifications，带 [`ATTACH_HISTORY`] 行历史）→ 读该通道的 RESIZE / DATA / CLOSE。DATA 喂进订阅的
//! [`Session`]，写进去就归还 credit；何时出帧由 Session 决定（渲染端节拍、暂停、同步输出，见 session.rs）。
//! observe 通道不输入，本机 VT 对查询序列的应答直接丢弃；接管与输入在同一条连接上另开 active 通道，
//! 由 [`Control`] 从 JS 线程直接写（见 control.rs），读线程只处理它的 attach 回复、credit 与关流。字节级对照：`packages/hc-rpc/src/index.ts` 的 `readViewer`。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use crate::control::Control;
use crate::differ::{Differ, SCROLLBACK_LINES};
use crate::session::Session;

/// attach 前（hello、attach 回复、首个网格）最多等这么久。
const ATTACH_TIMEOUT: Duration = Duration::from_secs(10);
/// attach 时请 core 在首画前带上的历史行数（只对主屏有效），与 Host 本地保留的行数一致。
const ATTACH_HISTORY: usize = SCROLLBACK_LINES;
/// 机器目标不推 RESIZE：轮询 terminal.get 的间隔。
const POLL_INTERVAL: Duration = Duration::from_millis(500);
/// 轮询请求的 JSON-RPC id 起点（避开 attach 的 2 与接管通道的 id）。
const POLL_ID: u64 = 9000;

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Instance {
    pub created_ms: u64,
    pub pid: u32,
}

impl Instance {
    pub fn of(terminal: &serde_json::Value) -> Option<Self> {
        Some(Self {
            created_ms: terminal["created_ms"].as_u64()?,
            pid: u32::try_from(terminal["pid"].as_u64()?)
                .ok()
                .filter(|pid| *pid != 0)?,
        })
    }
}

/// `terminal.attach` 的结果：通道、机器目标在回复里给出的网格（本机为 None，等首个 RESIZE）。
struct Attached {
    channel: u32,
    instance: Option<Instance>,
    grid: Option<(u16, u16)>,
    address: String,
}

/// 机器目标的网格轮询：下一次请求的时间、请求 id 与在途 id。
struct Poll {
    address: String,
    next: Instant,
    id: u64,
    waiting: Option<u64>,
}

/// 消息的 JSON-RPC id（不是一条回复时为 None）。
fn jsonrpc_id(message: &[u8]) -> Option<u64> {
    let value: serde_json::Value = serde_json::from_slice(message).ok()?;
    if value["jsonrpc"] != "2.0" {
        return None;
    }
    value["id"].as_u64()
}

/// 机器目标的 terminal.get 回复：行列变了就按新网格重算（随后由 Session 推出尺寸帧）。
fn apply_poll_reply(session: &Mutex<Session>, message: &[u8]) {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(message) else {
        return;
    };
    // 真实 core 把终端放在 result.terminal；夹具与部分版本直接放 result。
    let result = &value["result"];
    let terminal = if result.get("terminal").is_some() {
        &result["terminal"]
    } else {
        result
    };
    let (Some(cols), Some(rows)) = (terminal["cols"].as_u64(), terminal["rows"].as_u64()) else {
        return;
    };
    let (Ok(cols), Ok(rows)) = (u16::try_from(cols), u16::try_from(rows)) else {
        return;
    };
    if cols == 0 || rows == 0 {
        return;
    }
    lock(session).resize(cols, rows, Instant::now());
}

/// 锁住订阅的 Session；持锁的一方 panic 过也照样用（Session 的状态在每次调用结束时都是完整的）。
pub fn lock(session: &Mutex<Session>) -> MutexGuard<'_, Session> {
    session
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

const HEADER: usize = 9;
const DATA: u8 = 0;
const CREDIT: u8 = 1;
const CLOSE: u8 = 2;
const RESIZE: u8 = 3;
const MAX_PAYLOAD: usize = 16 << 20;

/// 订阅哪个终端。`sockets` 依次尝试，取 core id 对得上的那个。
pub struct Target {
    pub sockets: Vec<String>,
    pub core_id: String,
    pub address: String,
}

/// 订阅结束的原因（稳定的码，渲染端据此显示）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum End {
    /// 找不到 core 或终端（不存在、已结束、core 不可用）。
    Unavailable,
    /// core 关了这条流（程序退出、core 停止等）。
    Closed,
    /// 连接意外断开或协议出错。
    Lost,
    /// 订阅方取消。
    Cancelled,
}

impl End {
    pub fn as_str(self) -> &'static str {
        match self {
            End::Unavailable => "unavailable",
            End::Closed => "closed",
            End::Lost => "lost",
            End::Cancelled => "cancelled",
        }
    }
}

/// 订阅方的取消开关：置位并断开连接，读循环随即结束。
#[derive(Default)]
pub struct Cancel {
    cancelled: AtomicBool,
    #[cfg(unix)]
    stream: std::sync::Mutex<Option<std::os::unix::net::UnixStream>>,
}

impl Cancel {
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        #[cfg(unix)]
        if let Ok(stream) = self.stream.lock()
            && let Some(stream) = stream.as_ref()
        {
            let _ = stream.shutdown(std::net::Shutdown::Both);
        }
    }

    fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }
}

/// 订阅一个终端，阻塞到流结束；字节喂给 `session`（由它出帧），返回结束原因。接管与输入经 `control`
/// 写在同一条连接上。
#[cfg(unix)]
pub fn observe(
    target: &Target,
    cancel: &Arc<Cancel>,
    session: &Mutex<Session>,
    control: &Control,
    expected: Option<Instance>,
    report_route: impl Fn(&str, &str, Option<&str>, Option<Instance>),
) -> End {
    use std::os::unix::net::UnixStream;

    for socket in &target.sockets {
        if cancel.cancelled() {
            return End::Cancelled;
        }
        let Ok(stream) = UnixStream::connect(socket) else {
            continue;
        };
        if let Ok(clone) = stream.try_clone()
            && let Ok(mut slot) = cancel.stream.lock()
        {
            *slot = Some(clone);
        }
        // 取消可能发生在登记连接之前：登记后再查一次。
        if cancel.cancelled() {
            return End::Cancelled;
        }
        let Ok(writer) = stream.try_clone() else {
            continue;
        };
        control.connect(writer);
        let route = |host: &str, machine: Option<&str>, instance| {
            report_route(socket, host, machine, instance)
        };
        let outcome =
            Connection::new(stream).run(target, cancel, session, control, expected, route);
        control.disconnect();
        match outcome {
            Outcome::WrongCore => continue,
            Outcome::End(end) => {
                return if cancel.cancelled() {
                    End::Cancelled
                } else {
                    end
                };
            }
        }
    }
    End::Unavailable
}

#[cfg(not(unix))]
pub fn observe(
    _target: &Target,
    _cancel: &Arc<Cancel>,
    _session: &Mutex<Session>,
    _control: &Control,
    _expected: Option<Instance>,
    _report_route: impl Fn(&str, &str, Option<&str>, Option<Instance>),
) -> End {
    End::Unavailable
}

enum Outcome {
    WrongCore,
    End(End),
}

#[cfg(unix)]
struct Connection {
    stream: std::os::unix::net::UnixStream,
    buffer: Vec<u8>,
}

#[cfg(unix)]
impl Connection {
    fn new(stream: std::os::unix::net::UnixStream) -> Connection {
        Connection {
            stream,
            buffer: Vec::with_capacity(64 * 1024),
        }
    }

    fn run(
        &mut self,
        target: &Target,
        cancel: &Cancel,
        session: &Mutex<Session>,
        control: &Control,
        expected: Option<Instance>,
        report_route: impl Fn(&str, Option<&str>, Option<Instance>),
    ) -> Outcome {
        if self.stream.set_read_timeout(Some(ATTACH_TIMEOUT)).is_err() {
            return Outcome::End(End::Lost);
        }
        let hello = match self.hello() {
            Ok(id) => id,
            Err(_) => return Outcome::WrongCore,
        };
        // 机器目标：coreId 是远端 core 的永久身份，本机 core 的 hello 不会对上；在本机目录里按
        // `machines[].id` 找到它，attach 时用 `<机器名>/<地址>` 前缀。
        let machine = if hello == target.core_id {
            None
        } else {
            match self.machine_name(&target.core_id) {
                Ok(Some(name)) => Some(name),
                _ => return Outcome::WrongCore,
            }
        };
        let address = machine.as_ref().map_or_else(
            || target.address.clone(),
            |name| format!("{name}/{}", target.address),
        );
        // 图片提交使用永久 id 路由，机器别名重绑时不把 active 通道交给另一台机器。
        let routed = if expected.is_some() && machine.is_some() {
            format!("{}/{}", target.core_id, target.address)
        } else {
            address.clone()
        };
        let attached = match self.attach(&routed, &address) {
            Ok(Some(attached)) => attached,
            Ok(None) => return Outcome::End(End::Unavailable),
            Err(_) => return Outcome::End(End::Lost),
        };
        if expected.is_some() && attached.instance != expected {
            return Outcome::End(End::Unavailable);
        }
        // 机器目标不理解 resize_notifications：attach 回复里带实际行列，直接建差分器；
        // 之后靠轮询 terminal.get 跟上远端改尺寸。
        if let Some((cols, rows)) = attached.grid {
            lock(session).attach(Differ::new(cols, rows), Instant::now());
        }
        control.streaming(&routed);
        if let Some(expected) = expected {
            control.expect_instance(expected);
        }
        if machine.is_some() || !address.contains('/') {
            report_route(&hello, machine.as_deref(), attached.instance);
        }
        Outcome::End(self.stream_frames(attached, cancel, session, control))
    }

    fn write_frame(&mut self, channel: u32, kind: u8, payload: &[u8]) -> std::io::Result<()> {
        use std::io::Write;
        let mut message = Vec::with_capacity(HEADER + payload.len());
        message.extend_from_slice(&channel.to_le_bytes());
        message.push(kind);
        message.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        message.extend_from_slice(payload);
        self.stream.write_all(&message)
    }

    /// 读满缓冲里的一行（plain 模式的 hello 回复）。
    fn read_line(&mut self) -> std::io::Result<Vec<u8>> {
        loop {
            if let Some(end) = self.buffer.iter().position(|byte| *byte == b'\n') {
                let line = self.buffer[..end].to_vec();
                self.buffer.drain(..=end);
                return Ok(line);
            }
            self.fill()?;
        }
    }

    /// 从 socket 再读一批进缓冲；对端关闭时报 UnexpectedEof。
    fn fill(&mut self) -> std::io::Result<()> {
        use std::io::Read;
        let mut chunk = [0u8; 64 * 1024];
        let read = self.stream.read(&mut chunk)?;
        if read == 0 {
            return Err(std::io::ErrorKind::UnexpectedEof.into());
        }
        self.buffer.extend_from_slice(&chunk[..read]);
        Ok(())
    }

    /// 缓冲里有完整的一帧就取出来。
    fn take_frame(&mut self) -> std::io::Result<Option<(u32, u8, Vec<u8>)>> {
        if self.buffer.len() < HEADER {
            return Ok(None);
        }
        let channel = u32::from_le_bytes([
            self.buffer[0],
            self.buffer[1],
            self.buffer[2],
            self.buffer[3],
        ]);
        let kind = self.buffer[4];
        let length = u32::from_le_bytes([
            self.buffer[5],
            self.buffer[6],
            self.buffer[7],
            self.buffer[8],
        ]) as usize;
        if length > MAX_PAYLOAD {
            return Err(std::io::ErrorKind::InvalidData.into());
        }
        if self.buffer.len() < HEADER + length {
            return Ok(None);
        }
        let payload = self.buffer[HEADER..HEADER + length].to_vec();
        self.buffer.drain(..HEADER + length);
        Ok(Some((channel, kind, payload)))
    }

    fn read_frame(&mut self) -> std::io::Result<(u32, u8, Vec<u8>)> {
        loop {
            if let Some(frame) = self.take_frame()? {
                return Ok(frame);
            }
            self.fill()?;
        }
    }

    /// plain 模式握手，切到 framed；返回 core id。
    fn hello(&mut self) -> std::io::Result<String> {
        use std::io::Write;
        let request = serde_json::json!({
            "jsonrpc": "2.0", "id": 1, "method": "hello",
            "params": { "generation": 1, "framed": true },
        });
        let mut line = request.to_string().into_bytes();
        line.push(b'\n');
        self.stream.write_all(&line)?;
        let result = reply(&self.read_line()?, 1).map_err(|_| invalid())?;
        if result["generation"] != 1 || result["framed"] != true {
            return Err(invalid());
        }
        match result["core"]["id"].as_str() {
            Some(id) if !id.is_empty() => Ok(id.to_owned()),
            _ => Err(invalid()),
        }
    }

    /// 本机 core 目录里的机器目标名：`terminal.list` 的 `machines[]` 里按永久 id 找。
    fn machine_name(&mut self, id: &str) -> std::io::Result<Option<String>> {
        let request = serde_json::json!({
            "jsonrpc": "2.0", "id": 3, "method": "terminal.list", "params": {},
        });
        self.write_frame(0, DATA, request.to_string().as_bytes())?;
        let (channel, kind, payload) = self.read_frame()?;
        if channel != 0 || kind != DATA {
            return Ok(None);
        }
        let result = match reply(&payload, 3) {
            Ok(result) => result,
            Err(_) => return Ok(None),
        };
        let Some(machines) = result["machines"].as_array() else {
            return Ok(None);
        };
        // 同一台机器可能经多个入口发现（旧入口先出现且断线）：只认已连接的那条。
        Ok(machines
            .iter()
            .filter(|machine| machine["id"].as_str() == Some(id))
            .find(|machine| machine["state"].as_str() == Some("connected"))
            .and_then(|machine| machine["name"].as_str())
            .map(str::to_owned))
    }

    /// `terminal.attach`（observe）；终端不在（不存在、已结束、不可用）时返回 None。
    /// 本机 core 会按 resize_notifications 在首画前先发一帧 RESIZE；机器目标回 false，
    /// 此时用回复里的实际行列，之后轮询 terminal.get 更新。
    fn attach(
        &mut self,
        address: &str,
        expected_address: &str,
    ) -> std::io::Result<Option<Attached>> {
        let request = serde_json::json!({
            "jsonrpc": "2.0", "id": 2, "method": "terminal.attach",
            "params": {
                "terminal": address, "cols": 80, "rows": 24,
                "observe": true, "resize_notifications": true, "history": ATTACH_HISTORY,
            },
        });
        self.write_frame(0, DATA, request.to_string().as_bytes())?;
        let (channel, kind, payload) = self.read_frame()?;
        if channel != 0 || kind != DATA {
            return Err(invalid());
        }
        let result = match reply(&payload, 2) {
            Ok(result) => result,
            Err(Some(kind))
                if ["not_found", "finished", "unavailable"].contains(&kind.as_str()) =>
            {
                return Ok(None);
            }
            Err(_) => return Err(invalid()),
        };
        let channel = result["channel"]
            .as_u64()
            .and_then(|channel| u32::try_from(channel).ok())
            .filter(|channel| *channel >= 1)
            .ok_or_else(invalid)?;
        if result["terminal"]["address"].as_str() != Some(expected_address) {
            return Ok(None);
        }
        let notifications = result["resize_notifications"] == true;
        let grid = if notifications {
            None
        } else {
            let cols = result["terminal"]["cols"].as_u64().unwrap_or(80);
            let rows = result["terminal"]["rows"].as_u64().unwrap_or(24);
            let cols = u16::try_from(cols).map_err(|_| invalid())?;
            let rows = u16::try_from(rows).map_err(|_| invalid())?;
            if cols == 0 || rows == 0 {
                return Err(invalid());
            }
            Some((cols, rows))
        };
        Ok(Some(Attached {
            channel,
            instance: Instance::of(&result["terminal"]),
            grid,
            address: expected_address.to_owned(),
        }))
    }

    fn stream_frames(
        &mut self,
        attached: Attached,
        cancel: &Cancel,
        session: &Mutex<Session>,
        control: &Control,
    ) -> End {
        let channel = attached.channel;
        let mut grid = attached.grid.is_some();
        let mut poll = attached.grid.map(|_| Poll {
            address: attached.address,
            next: Instant::now() + POLL_INTERVAL,
            id: POLL_ID,
            waiting: None,
        });
        let started = Instant::now();
        loop {
            if cancel.cancelled() {
                return End::Cancelled;
            }
            loop {
                let frame = match self.take_frame() {
                    Ok(Some(frame)) => frame,
                    Ok(None) => break,
                    Err(_) => return End::Lost,
                };
                let (from, kind, payload) = frame;
                if from != channel {
                    // channel 0 上是 attach / terminal.get 的回复；其他通道是接管通道（SIGO-180，见 control.rs）。
                    if from == 0 && kind == DATA {
                        if let Some(current) = poll.as_mut()
                            && current.waiting == jsonrpc_id(&payload)
                        {
                            current.waiting = None;
                            apply_poll_reply(session, &payload);
                            continue;
                        }
                        let mut session = lock(session);
                        control.on_reply_with_session(&payload, Some(&mut session));
                        continue;
                    }
                    if control.on_frame(from, kind, &payload) {
                        continue;
                    }
                    return End::Lost;
                }
                match kind {
                    CLOSE => {
                        lock(session).finish();
                        return End::Closed;
                    }
                    RESIZE if payload.len() == 4 => {
                        let cols = u16::from_le_bytes([payload[0], payload[1]]);
                        let rows = u16::from_le_bytes([payload[2], payload[3]]);
                        if cols == 0 || rows == 0 {
                            return End::Lost;
                        }
                        let mut session = lock(session);
                        if grid {
                            session.resize(cols, rows, Instant::now());
                        } else {
                            // 首个 RESIZE 给出终端实际网格，首画随后到达。
                            session.attach(Differ::new(cols, rows), Instant::now());
                            grid = true;
                        }
                    }
                    DATA if grid => {
                        let replies = {
                            let mut session = lock(session);
                            session.write(&payload, Instant::now());
                            session.take_replies()
                        };
                        // kitty 图片应答（SIGO-193）：放锁后经接管通道交给 core（锁不嵌套）。
                        control.reply(&replies);
                        // 与输入共用写锁（control.rs），帧不交错。
                        if !payload.is_empty()
                            && control
                                .write(channel, CREDIT, &(payload.len() as u32).to_le_bytes())
                                .is_err()
                        {
                            return End::Lost;
                        }
                    }
                    _ => return End::Lost,
                }
            }
            let now = Instant::now();
            // 机器目标不推 RESIZE：定时读 terminal.get，行列变了就按新网格重算并推一帧尺寸。
            if let Some(current) = poll.as_mut()
                && current.waiting.is_none()
                && now >= current.next
            {
                let request = serde_json::json!({
                    "jsonrpc": "2.0", "id": current.id, "method": "terminal.get",
                    "params": { "terminal": current.address },
                });
                if control
                    .write(0, DATA, request.to_string().as_bytes())
                    .is_ok()
                {
                    current.waiting = Some(current.id);
                    current.id += 1;
                }
                current.next = now + POLL_INTERVAL;
            }
            let timeout = if grid {
                let mut session = lock(session);
                session.tick(now);
                session.next_deadline(now)
            } else {
                match ATTACH_TIMEOUT.checked_sub(started.elapsed()) {
                    Some(left) => Some(left),
                    None => return End::Lost,
                }
            };
            // 轮询到期也要叫醒读线程：否则没有新帧时会一直阻塞在 read 上。
            let timeout = match (timeout, poll.as_ref()) {
                (Some(left), Some(current)) => {
                    Some(left.min(current.next.saturating_duration_since(now)))
                }
                (None, Some(current)) => Some(current.next.saturating_duration_since(now)),
                (left, None) => left,
            };
            // 读超时为 0 会被拒绝：至少 1ms。
            let timeout = timeout.map(|left| left.max(Duration::from_millis(1)));
            if self.stream.set_read_timeout(timeout).is_err() {
                return End::Lost;
            }
            match self.fill() {
                Ok(()) => {}
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) => {}
                Err(_) => {
                    return if cancel.cancelled() {
                        End::Cancelled
                    } else {
                        End::Lost
                    };
                }
            }
        }
    }
}

fn invalid() -> std::io::Error {
    std::io::ErrorKind::InvalidData.into()
}

/// 解析一条 JSON-RPC 回复：成功给 result；失败给 core 报的错误 kind（`error.data.kind`）。
fn reply(message: &[u8], id: u64) -> Result<serde_json::Value, Option<String>> {
    let value: serde_json::Value = serde_json::from_slice(message).map_err(|_| None)?;
    if value["jsonrpc"] != "2.0" || value["id"] != id {
        return Err(None);
    }
    if let Some(error) = value.get("error") {
        return Err(error["data"]["kind"].as_str().map(str::to_owned));
    }
    value.get("result").cloned().ok_or(None)
}
