//! 每个被订阅终端一份：原生 VT 吃 core 的字节，按 render_state 脏行产出差分帧。

use sigo_ghostty_vt::{Cursor, TRACKED_MODES, Terminal};

use crate::frame::{KIND_DELTA, KIND_SNAPSHOT, Screen, encode_screen, encode_size};

/// 模式位里「在备用屏」那一位（其余位按 [`TRACKED_MODES`] 的顺序）。
pub const ALTERNATE_SCREEN_BIT: u32 = 1 << TRACKED_MODES.len();

pub struct Differ {
    terminal: Terminal,
    cols: u16,
    rows: u16,
    /// 下一次出帧发整屏快照（订阅开始、尺寸变化后）。
    snapshot: bool,
    /// 下一次出帧先发尺寸帧。
    size_changed: bool,
    cursor: Option<Cursor>,
    modes: u32,
    title: String,
}

impl Differ {
    pub fn new(cols: u16, rows: u16) -> Differ {
        let (cols, rows) = (cols.max(1), rows.max(1));
        Differ {
            terminal: Terminal::new(cols, rows),
            cols,
            rows,
            snapshot: true,
            size_changed: true,
            cursor: None,
            modes: 0,
            title: String::new(),
        }
    }

    /// 喂 core 发来的 VT 字节（首画、程序输出、重画）。
    pub fn write(&mut self, bytes: &[u8]) {
        self.terminal.write(bytes);
    }

    /// core 的网格变了：先改尺寸，之后的重画按新尺寸解析；下一帧发尺寸帧加整屏快照。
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

    /// 取出自上次以来的帧：可能是尺寸帧加快照、一份增量，或什么都没有（屏幕没变）。
    pub fn frames(&mut self) -> Vec<Vec<u8>> {
        let mut frames = Vec::new();
        if self.size_changed {
            frames.push(encode_size(self.cols, self.rows));
            self.size_changed = false;
        }
        let snapshot = self.snapshot;
        self.snapshot = false;
        let capture = self.terminal.capture(snapshot);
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
        frames
    }
}
