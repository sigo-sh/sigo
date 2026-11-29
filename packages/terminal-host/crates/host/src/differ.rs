//! 每个被订阅终端一份：原生 VT 吃 core 的字节，按 render_state 脏行产出差分帧。
//!
//! SIGO-181 补全：
//! - 历史帧：主屏滚出视口的行按只增的序号追加给渲染端，单帧最多 [`HISTORY_TAIL_MAX`] 行，更旧的按渲染端的拉取
//!   请求（[`Differ::request_history`]）以页帧补；改尺寸（换行重排）、请求快照时历史「重来」。
//! - 同步输出（DEC 2026）期间不出帧，结束后出一份合并差分；程序超过 [`MAX_HOLD`] 不结束就强制放开。
//! - [`Differ::request_snapshot`]：恢复订阅、core 重画后下一批是整屏快照加历史重来，镜像整体替换。

use std::collections::VecDeque;
use std::time::Duration;

use sigo_ghostty_vt::{
    Cursor, KeyEncoder, KeyInput, MouseEncoder, MouseInput, TRACKED_MODES, Terminal,
};

use crate::frame::{
    HISTORY_PAGE, HISTORY_RESET, History, KIND_DELTA, KIND_SNAPSHOT, Screen, encode_history,
    encode_screen, encode_size,
};

/// 模式位里「在备用屏」那一位（其余位按 [`TRACKED_MODES`] 的顺序）。
pub const ALTERNATE_SCREEN_BIT: u32 = 1 << TRACKED_MODES.len();
/// 一份追加帧最多带的历史行数；一帧里滚过更多行时只带最新的这些，其余由渲染端按需拉取。
pub const HISTORY_TAIL_MAX: usize = 256;
/// 一份页帧最多带的历史行数。
pub const HISTORY_PAGE_MAX: usize = 256;
/// Host 本地 VT 保留的历史行数（libghostty-vt 按页裁剪，实际略多）。
pub const SCROLLBACK_LINES: usize = 10_000;
/// 同步输出最长暂停这么久，超时强制放开（与 render.h 建议的一秒一致）。
pub const MAX_HOLD: Duration = Duration::from_secs(1);

/// Host 一侧的历史编号：现有历史是 `[oldest, end)`。
struct Scrollback {
    oldest: u64,
    end: u64,
    /// 下一批发「重来」：渲染端丢掉缓存，按新编号重收。
    reset: bool,
}

pub struct Differ {
    terminal: Terminal,
    cols: u16,
    rows: u16,
    /// 下一次出帧发整屏快照（订阅开始、尺寸变化后、请求快照）。
    snapshot: bool,
    /// 下一次出帧先发尺寸帧。
    size_changed: bool,
    cursor: Option<Cursor>,
    modes: u32,
    title: String,
    scrollback: Scrollback,
    /// 渲染端拉取的历史页（首行序号、行数），按到达顺序，每批出一页。
    pages: VecDeque<(u64, usize)>,
    /// 键鼠编码器（SIGO-186）：编码时读这份 VT 此刻的模式。
    keys: KeyEncoder,
    mouse: MouseEncoder,
}

impl Differ {
    pub fn new(cols: u16, rows: u16) -> Differ {
        let (cols, rows) = (cols.max(1), rows.max(1));
        let mut terminal = Terminal::new(cols, rows);
        terminal.set_scrollback_lines(SCROLLBACK_LINES);
        Differ {
            terminal,
            cols,
            rows,
            snapshot: true,
            size_changed: true,
            cursor: None,
            modes: 0,
            title: String::new(),
            scrollback: Scrollback {
                oldest: 0,
                end: 0,
                reset: true,
            },
            pages: VecDeque::new(),
            keys: KeyEncoder::new(),
            mouse: MouseEncoder::new(),
        }
    }

    /// 按终端此刻的模式（应用光标、kitty 键盘协议等）把一次按键编码成写给程序的字节（SIGO-186）。
    pub fn encode_key(&mut self, input: &KeyInput) -> Vec<u8> {
        self.keys.encode(&self.terminal, input)
    }

    /// 按终端此刻的鼠标上报模式与格式编码一次鼠标事件；程序没开上报时为空（SIGO-186）。
    pub fn encode_mouse(&mut self, input: &MouseInput) -> Vec<u8> {
        self.mouse.encode(&self.terminal, input)
    }

    /// 喂 core 发来的 VT 字节（首画、程序输出、重画）。
    pub fn write(&mut self, bytes: &[u8]) {
        self.terminal.write(bytes);
    }

    /// core 的网格变了：先改尺寸，之后的重画按新尺寸解析；下一帧发尺寸帧加整屏快照，历史重来（重排过）。
    pub fn resize(&mut self, cols: u16, rows: u16) {
        let (cols, rows) = (cols.max(1), rows.max(1));
        if (cols, rows) == (self.cols, self.rows) {
            return;
        }
        self.terminal.resize(cols, rows);
        self.cols = cols;
        self.rows = rows;
        self.snapshot = true;
        self.size_changed = true;
        self.scrollback.reset = true;
    }

    /// 下一批发整屏快照与历史重来（恢复订阅、core 重画、渲染端要求重同步）。
    pub fn request_snapshot(&mut self) {
        self.snapshot = true;
        self.scrollback.reset = true;
    }

    /// 渲染端要序号 `first` 起的 `count` 行历史；下一批（不在同步输出、在主屏时）以页帧回。
    pub fn request_history(&mut self, first: u64, count: usize) {
        if count > 0 {
            self.pages.push_back((first, count.min(HISTORY_PAGE_MAX)));
        }
    }

    /// 还有没送出的拉取请求（调用方据此安排下一次出帧）。
    pub fn has_requests(&self) -> bool {
        !self.pages.is_empty()
    }

    /// 程序正用同步输出暂停画面（这期间 `frames` 什么都不出）。
    pub fn held(&self) -> bool {
        self.terminal.held()
    }

    fn modes(&self) -> u32 {
        let mut modes = 0;
        for (bit, mode) in TRACKED_MODES.iter().enumerate() {
            if self.terminal.dec_mode(*mode) {
                modes |= 1 << bit;
            }
        }
        if self.terminal.alternate_screen() {
            modes |= ALTERNATE_SCREEN_BIT;
        }
        modes
    }

    /// 取出自上次以来的帧，顺序是：尺寸帧、历史帧（追加或重来）、屏幕快照或增量、一份历史页帧。
    /// 都可能没有。同步输出期间返回空（暂停太久时先强制放开）。
    pub fn frames(&mut self) -> Vec<Vec<u8>> {
        if let Some(started) = self.terminal.hold_started()
            && started.elapsed() >= MAX_HOLD
        {
            self.terminal.release_hold();
        }
        if self.terminal.held() {
            return Vec::new();
        }
        let mut frames = Vec::new();
        if self.size_changed {
            frames.push(encode_size(self.cols, self.rows));
            self.size_changed = false;
        }
        let snapshot = self.snapshot;
        self.snapshot = false;
        // 先读屏幕：主 render_state 吸收脏标记之后才能读历史（见 ghostty-vt history.rs）。
        let capture = self.terminal.capture(snapshot);
        let primary = !self.terminal.alternate_screen();
        if primary && let Some(frame) = self.history_frame() {
            frames.push(frame);
        }
        let modes = self.modes();
        let title = self.terminal.title();
        let title_changed = title != self.title;
        let changed = snapshot
            || !capture.lines.is_empty()
            || self.cursor != Some(capture.cursor)
            || modes != self.modes
            || title_changed;
        if changed {
            frames.push(encode_screen(&Screen {
                kind: if snapshot { KIND_SNAPSHOT } else { KIND_DELTA },
                cols: capture.cols,
                rows: capture.rows,
                cursor: capture.cursor,
                modes,
                title: (snapshot || title_changed).then_some(title.as_str()),
                lines: &capture.lines,
            }));
        }
        self.cursor = Some(capture.cursor);
        self.modes = modes;
        self.title = title;
        if primary && let Some(frame) = self.page_frame() {
            frames.push(frame);
        }
        frames
    }

    /// 自上次出帧以来进历史的行（追加帧），或历史重来；没变化时为 None。只在主屏、读过屏幕之后调用。
    fn history_frame(&mut self) -> Option<Vec<u8>> {
        let rows = self.terminal.scrollback_rows() as u64;
        let appended = if self.scrollback.reset {
            None
        } else {
            self.terminal.history_since_mark()
        };
        self.terminal.mark_history();
        let Some(appended) = appended else {
            // 重来：序号接着往后编，保证不回退、最旧序号不为负。
            self.scrollback.reset = false;
            self.scrollback.end = self.scrollback.end.max(rows);
            self.scrollback.oldest = self.scrollback.end - rows;
            let tail = rows.min(HISTORY_TAIL_MAX as u64) as u16;
            let lines = self.terminal.history_tail(tail);
            return Some(self.encode_history(HISTORY_RESET, &lines));
        };
        let appended = appended as u64;
        let oldest = (self.scrollback.end + appended).saturating_sub(rows);
        if appended == 0 && oldest == self.scrollback.oldest {
            return None;
        }
        self.scrollback.end += appended;
        self.scrollback.oldest = oldest;
        let tail = appended.min(rows).min(HISTORY_TAIL_MAX as u64) as u16;
        let lines = self.terminal.history_tail(tail);
        Some(self.encode_history(0, &lines))
    }

    /// 取一份排队的拉取请求，读那一段历史回页帧；请求的行已不在历史里时回空页（渲染端据此不再等）。
    fn page_frame(&mut self) -> Option<Vec<u8>> {
        let (first, count) = self.pages.pop_front()?;
        let Scrollback { oldest, end, .. } = self.scrollback;
        let start = first.clamp(oldest, end);
        let stop = (first + count as u64).clamp(oldest, end);
        let lines = if stop > start {
            self.terminal
                .history_rows((start - oldest) as usize, (stop - start) as usize)
        } else {
            Vec::new()
        };
        Some(encode_history(&History {
            cols: self.cols,
            rows: self.rows,
            flags: HISTORY_PAGE,
            oldest,
            end,
            first: start,
            lines: &lines,
        }))
    }

    /// 追加帧或重来帧：带的是历史里最新的 `lines.len()` 行。
    fn encode_history(&self, flags: u8, lines: &[Vec<sigo_ghostty_vt::Cell>]) -> Vec<u8> {
        encode_history(&History {
            cols: self.cols,
            rows: self.rows,
            flags,
            oldest: self.scrollback.oldest,
            end: self.scrollback.end,
            first: self.scrollback.end - lines.len() as u64,
            lines,
        })
    }
}
