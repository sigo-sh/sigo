//! herdr-core 客户端：按 core 公开的协议文档（`schema/README.md`、`hc.openrpc.json`）实现，不依赖它的内部 crate。
//!
//! 一条订阅一条连接：plain 模式 `hello`（framed）→ 核对 core id → `terminal.attach`（observe +
//! resize_notifications）→ 读该通道的 RESIZE / DATA / CLOSE。DATA 喂进 [`Differ`]，写进去就归还 credit；
//! 差分按显示帧节拍合并（两次出帧至少隔 [`FRAME_INTERVAL`]），停下输出后最晚一个间隔内补发。
//! observe 不输入，本机 VT 对查询序列的应答直接丢弃。字节级对照：`packages/hc-rpc/src/index.ts` 的 `readViewer`。

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use crate::control::Control;
use crate::differ::Differ;

/// 两次出帧的最小间隔（约 120Hz）。DEC 2026 与渲染端帧节拍驱动的节流在 SIGO-181。
pub const FRAME_INTERVAL: Duration = Duration::from_millis(8);
/// attach 前（hello、attach 回复、首个网格）最多等这么久。
const ATTACH_TIMEOUT: Duration = Duration::from_secs(10);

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

/// 订阅一个终端，阻塞到流结束；每份差分帧交给 `emit`，返回结束原因。接管与输入经 `control` 写在同一条连接上。
#[cfg(unix)]
pub fn observe(
    target: &Target,
    cancel: &Arc<Cancel>,
    control: &Control,
    emit: &mut dyn FnMut(Vec<u8>),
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
        let outcome = Connection::new(stream).run(target, cancel, control, emit);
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
    _control: &Control,
    _emit: &mut dyn FnMut(Vec<u8>),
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
        control: &Control,
        emit: &mut dyn FnMut(Vec<u8>),
    ) -> Outcome {
        if self.stream.set_read_timeout(Some(ATTACH_TIMEOUT)).is_err() {
            return Outcome::End(End::Lost);
        }
        match self.hello() {
            Ok(id) if id == target.core_id => {}
            Ok(_) => return Outcome::WrongCore,
            Err(_) => return Outcome::WrongCore,
        }
        let (channel, cols, rows) = match self.attach(&target.address) {
            Ok(Some(attached)) => attached,
            Ok(None) => return Outcome::End(End::Unavailable),
            Err(_) => return Outcome::End(End::Lost),
        };
        control.streaming(&target.address);
        Outcome::End(self.stream_frames(channel, Differ::new(cols, rows), cancel, control, emit))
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

    /// `terminal.attach`（observe）；终端不在（不存在、已结束、不可用）时返回 None。
    fn attach(&mut self, address: &str) -> std::io::Result<Option<(u32, u16, u16)>> {
        let request = serde_json::json!({
            "jsonrpc": "2.0", "id": 2, "method": "terminal.attach",
            "params": {
                "terminal": address, "cols": 80, "rows": 24,
                "observe": true, "resize_notifications": true,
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
        if result["resize_notifications"] != true {
            return Err(invalid());
        }
        if result["terminal"]["address"].as_str() != Some(address) {
            return Ok(None);
        }
        let grid = |key: &str| {
            result["terminal"][key]
                .as_u64()
                .and_then(|value| u16::try_from(value).ok())
                .unwrap_or(0)
        };
        Ok(Some((channel, grid("cols"), grid("rows"))))
    }

    fn stream_frames(
        &mut self,
        channel: u32,
        mut differ: Differ,
        cancel: &Cancel,
        control: &Control,
        emit: &mut dyn FnMut(Vec<u8>),
    ) -> End {
        // 首画在 RESIZE 之后到达；第一次出帧前至少等一个间隔，免得先发一张空屏。
        let mut last_emit = Instant::now();
        let mut pending = true;
        let mut grid = false;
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
                    // channel 0 上是接管 attach 的回复；其他通道是接管通道（SIGO-180，见 control.rs）。
                    if from == 0 && kind == DATA {
                        control.on_reply(&payload);
                        continue;
                    }
                    if control.on_frame(from, kind, &payload) {
                        continue;
                    }
                    return End::Lost;
                }
                match kind {
                    CLOSE => {
                        if pending {
                            differ.frames().into_iter().for_each(&mut *emit);
                        }
                        return End::Closed;
                    }
                    RESIZE if payload.len() == 4 => {
                        let cols = u16::from_le_bytes([payload[0], payload[1]]);
                        let rows = u16::from_le_bytes([payload[2], payload[3]]);
                        if cols == 0 || rows == 0 {
                            return End::Lost;
                        }
                        differ.resize(cols, rows);
                        grid = true;
                        pending = true;
                    }
                    DATA if grid => {
                        differ.write(&payload);
                        pending = true;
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
            if pending && grid && now.duration_since(last_emit) >= FRAME_INTERVAL {
                differ.frames().into_iter().for_each(&mut *emit);
                last_emit = now;
                pending = false;
            }
            let timeout = if !grid {
                match ATTACH_TIMEOUT.checked_sub(started.elapsed()) {
                    Some(left) => Some(left.max(Duration::from_millis(1))),
                    None => return End::Lost,
                }
            } else if pending {
                Some(
                    FRAME_INTERVAL
                        .saturating_sub(now.duration_since(last_emit))
                        .max(Duration::from_millis(1)),
                )
            } else {
                None
            };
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
