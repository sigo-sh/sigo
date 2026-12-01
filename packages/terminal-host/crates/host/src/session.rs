//! 一条订阅的出帧节奏（SIGO-181）：core 读线程喂字节，渲染端（JS 线程）发节拍、暂停、恢复、拉历史，
//! 两边经同一把锁操作这里，出帧也在锁里完成，所以帧的先后与调用顺序一致。
//!
//! - 节拍（`paced`）：渲染端每画完一个显示帧发一次 `ready`，Host 每个 `ready` 最多出一批帧；渲染端帧率就是上限。
//!   没开节拍的旧订阅照旧按 [`FRAME_INTERVAL`] 合并。
//! - 暂停：Host 照常吃字节、维护状态，但不出帧；恢复时下一批是整屏快照加历史重来。
//! - 改尺寸后合并 core 重放与随后的程序重绘，最多 [`REPAINT_WAIT`]。
//! - 尺寸变化后若画面突然全空，保留上一帧，等程序补画或到达同一期限。
//! - 以 CAN 开头的 DATA 是 core 的重画（首画、落后 4MiB 后、RESIZE 后）：请求快照，镜像整体替换。

use std::time::{Duration, Instant};

use crate::differ::Differ;
use crate::frame::set_resume_id;
use sigo_ghostty_vt::{KeyInput, MouseInput};

/// 两次出帧的最小间隔（约 120Hz），没开节拍时用；开了节拍时只用作同一批字节的合并窗口。
pub const FRAME_INTERVAL: Duration = Duration::from_millis(8);
/// 无尺寸响应的程序到期后按 core 当前画面出帧。
pub const REPAINT_WAIT: Duration = Duration::from_millis(200);
/// 尺寸响应的多个 DATA 包合并到下一帧，避免先发布部分重绘。
const REPAINT_QUIET: Duration = Duration::from_millis(16);
/// core 重画的第一个字节（CAN，取消未完成的转义序列）。
const CAN: u8 = 0x18;

struct ResizeRepaint {
    deadline: Instant,
    last_output: Option<Instant>,
}

impl ResizeRepaint {
    fn remaining(&self, now: Instant) -> Duration {
        let remaining = self.deadline.saturating_duration_since(now);
        self.last_output.map_or(remaining, |last| {
            remaining.min(REPAINT_QUIET.saturating_sub(now.saturating_duration_since(last)))
        })
    }
}

/// 订阅的出帧统计（测试与开发面板用）。
#[derive(Debug, Default, Clone, Copy)]
pub struct Stats {
    /// 从 core 收到的终端字节数。
    pub bytes_in: u64,
    /// 出了多少批帧（每批对应一次出帧，节拍模式下即每个 `ready` 最多一批）。
    pub batches: u64,
    /// 出的帧数与字节数。
    pub frames: u64,
    pub bytes_out: u64,
    /// 单帧与单批的最大字节数。
    pub max_frame: u64,
    pub max_batch: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SearchPage {
    Pending,
    Ready(u32, crate::differ::SeqSearch),
}

type PublishSearchDisplay = Box<dyn FnMut(u32, u64, u16) + Send>;

pub struct Session {
    differ: Option<Differ>,
    paced: bool,
    /// 节拍模式下：渲染端已准备好收下一批。
    ready: bool,
    paused: bool,
    resume_id: u16,
    /// 有没送出的变化（字节、尺寸、快照或历史请求）。
    pending: bool,
    awaiting_repaint: Option<ResizeRepaint>,
    resize_blank_deadline: Option<Instant>,
    observed_output: bool,
    last_emit: Option<Instant>,
    ended: bool,
    /// 附加内容（SIGO-193）：attach 时打开。
    extras: bool,
    /// 渲染端最近报的格子像素；attach 时交给 Differ。
    cell: Option<(u32, u32)>,
    stats: Stats,
    emit: Box<dyn FnMut(Vec<u8>) + Send>,
    search_display: Option<u32>,
    search_source: Option<u32>,
    publish_search_display: Option<PublishSearchDisplay>,
}

impl Session {
    /// `paced`：渲染端会发节拍（每个显示帧一次 `ready`）。订阅开始时视为已准备好收第一批。
    /// 附加内容（SIGO-193：链接、图片、剪贴板帧与 kitty 应答）；attach 前调用。
    pub fn enable_extras(&mut self) {
        self.extras = true;
        if let Some(differ) = self.differ.as_mut() {
            differ.enable_extras();
        }
    }

    pub fn new(paced: bool, emit: Box<dyn FnMut(Vec<u8>) + Send>) -> Session {
        Session {
            differ: None,
            paced,
            ready: true,
            paused: false,
            resume_id: 0,
            pending: false,
            awaiting_repaint: None,
            resize_blank_deadline: None,
            observed_output: false,
            last_emit: None,
            ended: false,
            extras: false,
            cell: None,
            stats: Stats::default(),
            emit,
            search_display: None,
            search_source: None,
            publish_search_display: None,
        }
    }

    /// attach 成功、知道了网格：开始维护屏幕。第一批出帧前至少等一个间隔（首画在 RESIZE 之后到达）。
    pub fn attach(&mut self, mut differ: Differ, now: Instant) {
        if self.extras {
            differ.enable_extras();
        }
        if let Some((width, height)) = self.cell {
            differ.set_cell(width, height);
        }
        self.differ = Some(differ);
        self.search_source = None;
        self.observed_output = false;
        self.pending = true;
        self.last_emit = Some(now);
    }

    /// core 的 RESIZE：先改尺寸，等随后的重画。
    pub fn resize(&mut self, cols: u16, rows: u16, now: Instant) {
        if let Some(differ) = self.differ.as_mut()
            && differ.resize(cols, rows)
        {
            self.pending = true;
            if !differ.holding_empty_resize() {
                let deadline = now + REPAINT_WAIT;
                self.awaiting_repaint = Some(ResizeRepaint {
                    deadline,
                    last_output: None,
                });
                self.resize_blank_deadline = Some(deadline);
            }
        }
    }

    /// core 的 DATA。以 CAN 开头的是重画：镜像整体替换。
    pub fn write(&mut self, bytes: &[u8], now: Instant) {
        let Some(differ) = self.differ.as_mut() else {
            return;
        };
        if bytes.is_empty() {
            return;
        }
        if bytes[0] == CAN {
            differ.request_snapshot();
        } else if let Some(repaint) = self.awaiting_repaint.as_mut() {
            repaint.last_output = Some(now);
        }
        differ.write(bytes);
        self.observed_output = true;
        // 窗格隐藏（暂停）时程序写的剪贴板不执行（SIGO-193）。
        if self.paused {
            differ.drop_clipboard();
        }
        self.stats.bytes_in += bytes.len() as u64;
        self.pending = true;
    }

    /// 按 Host 镜像此刻的模式编码一次按键（SIGO-186）；还没 attach（不知道终端状态）时为 None。
    pub fn encode_key(&mut self, input: &KeyInput) -> Option<Vec<u8>> {
        self.differ.as_mut().map(|differ| differ.encode_key(input))
    }

    pub fn legacy_editing_available(&self) -> bool {
        self.observed_output
            && !self.paused
            && self.awaiting_repaint.is_none()
            && self
                .differ
                .as_ref()
                .is_some_and(Differ::legacy_editing_available)
    }

    /// 按 Host 镜像此刻的上报模式编码一次鼠标事件（SIGO-186）；还没 attach 时为 None。
    pub fn encode_mouse(&mut self, input: &MouseInput) -> Option<Vec<u8>> {
        self.differ
            .as_mut()
            .map(|differ| differ.encode_mouse(input))
    }

    pub fn bracketed_paste(&self) -> Option<bool> {
        if !self.observed_output {
            return None;
        }
        self.differ.as_ref().map(Differ::bracketed_paste)
    }

    /// 应用一次选区手势（SIGO-192）；还没 attach 时为 None。
    pub fn select(
        &mut self,
        input: &crate::differ::SelectInput,
    ) -> Option<crate::differ::SelectOutcome> {
        self.differ.as_mut().map(|differ| differ.select(input))
    }

    pub fn search(
        &mut self,
        needle: &str,
        case_sensitive: bool,
        limit: usize,
    ) -> Option<crate::differ::SeqSearch> {
        self.differ.as_mut()?.search(needle, case_sensitive, limit)
    }

    pub fn publish_search_displays(&mut self, publish: PublishSearchDisplay) {
        self.publish_search_display = Some(publish);
    }

    /// 只读已经出帧的画面。节拍、等待重画和同步输出继续由正常出帧流程处理。
    pub fn search_page(
        &mut self,
        needle: &str,
        case_sensitive: bool,
        start: usize,
        limit: usize,
    ) -> Option<SearchPage> {
        let Some(differ) = self.differ.as_mut() else {
            return Some(SearchPage::Pending);
        };
        let Some(display) = self.search_display else {
            return Some(SearchPage::Pending);
        };
        if self.paused || self.search_source != Some(differ.search_revision()) {
            return Some(SearchPage::Pending);
        }
        Some(SearchPage::Ready(
            display,
            differ.search_page(needle, case_sensitive, start, limit)?,
        ))
    }

    /// 取走要交给 core 的终端应答（kitty 图片应答，SIGO-193）。
    pub fn take_replies(&mut self) -> Vec<u8> {
        self.differ
            .as_mut()
            .map(Differ::take_replies)
            .unwrap_or_default()
    }

    /// 渲染端的格子像素（SIGO-193）：kitty 图片按它换算。还没 attach 时记下，attach 时补上。
    pub fn set_cell(&mut self, width: u32, height: u32, now: Instant) {
        self.cell = Some((width, height));
        if let Some(differ) = self.differ.as_mut() {
            differ.set_cell(width, height);
            self.pending = true;
            self.flush(now, true);
        }
    }

    /// 渲染端画完一个显示帧：有变化就立刻出下一批。
    pub fn ready(&mut self, now: Instant) {
        self.ready = true;
        self.flush(now, true);
    }

    pub fn pause(&mut self) {
        self.paused = true;
    }

    /// 恢复：下一批是整屏快照加历史重来。
    pub fn resume(&mut self, now: Instant, resume_id: Option<u16>) {
        if let Some(id) = resume_id {
            if id <= self.resume_id {
                return;
            }
            self.resume_id = id;
        } else if !self.paused {
            return;
        }
        self.paused = false;
        if let Some(differ) = self.differ.as_mut() {
            differ.request_snapshot();
            self.pending = true;
        }
        self.flush(now, true);
    }

    /// 渲染端拉取历史：随下一批回页帧。
    pub fn request_history(&mut self, first: u64, count: usize, now: Instant) {
        if let Some(differ) = self.differ.as_mut() {
            differ.request_history(first, count);
            self.pending = true;
            self.flush(now, true);
        }
    }

    /// 读线程每处理完一轮字节、或读超时时调用：到了出帧时机就出一批。
    pub fn tick(&mut self, now: Instant) {
        self.flush(now, false);
    }

    /// 流结束（core 关流）：不论节拍与暂停，补出最后一批，之后不再出帧。
    pub fn finish(&mut self) {
        if !self.ended && self.pending && !self.paused {
            self.emit_batch(Instant::now(), false);
        }
        self.ended = true;
    }

    /// 订阅已结束（取消、断开）：之后不再出帧，并放掉出帧回调（它持有的 JS 回调句柄不再让进程空转）。
    pub fn end(&mut self) {
        self.ended = true;
        self.emit = Box::new(|_| {});
        self.publish_search_display = None;
    }

    pub fn stats(&self) -> Stats {
        self.stats
    }

    /// 读线程下次最晚何时醒来检查出帧（None = 等字节就行）。
    pub fn next_deadline(&self, now: Instant) -> Option<Duration> {
        if self.ended || !self.pending || self.differ.is_none() {
            return None;
        }
        let blocked = self.paused || (self.paced && !self.ready);
        if let Some(repaint) = &self.awaiting_repaint {
            let remaining = repaint.remaining(now);
            // 恢复或 ready 可能先于重绘截止；即使暂不能出帧，也要保留这次唤醒。
            if !blocked || !remaining.is_zero() {
                return Some(remaining);
            }
        }
        if blocked {
            // 到期仍不能出帧时，等恢复或 ready 直接推进，不继续定时轮询。
            return None;
        }
        if self
            .differ
            .as_ref()
            .is_some_and(Differ::holding_empty_resize)
            && let Some(deadline) = self.resize_blank_deadline
        {
            return Some(deadline.saturating_duration_since(now));
        }
        let since = self
            .last_emit
            .map_or(FRAME_INTERVAL, |last| now.duration_since(last));
        Some(
            FRAME_INTERVAL
                .saturating_sub(since)
                .max(Duration::from_millis(1)),
        )
    }

    fn flush(&mut self, now: Instant, from_renderer: bool) {
        if self.ended || !self.pending || self.paused || self.differ.is_none() {
            return;
        }
        if self.paced && !self.ready {
            return;
        }
        if let Some(repaint) = &self.awaiting_repaint {
            if !repaint.remaining(now).is_zero() {
                return;
            }
            self.awaiting_repaint = None;
        }
        // 渲染端主动要（ready、恢复、拉历史）时不再等合并窗口；读线程的定时出帧按间隔合并。
        let due = self
            .last_emit
            .is_none_or(|last| now.duration_since(last) >= FRAME_INTERVAL);
        if from_renderer || due {
            let preserve_during_resize = self.resize_blank_deadline.is_some_and(|end| now < end);
            self.emit_batch(now, preserve_during_resize);
        }
    }

    fn emit_batch(&mut self, now: Instant, preserve_during_resize: bool) {
        let Some(differ) = self.differ.as_mut() else {
            return;
        };
        let (frames, search_changed) = differ.frames_with_search_change(
            preserve_during_resize,
            self.publish_search_display.is_some(),
        );
        // 同步输出期间什么都不出：保留 pending，稍后再试（暂停太久时 Differ 自己放开）。
        self.pending = differ.held() || differ.has_requests() || differ.holding_empty_resize();
        let revision =
            (!differ.held() && !differ.holding_empty_resize()).then(|| differ.search_revision());
        if !frames.is_empty() {
            let batch: u64 = frames.iter().map(|frame| frame.len() as u64).sum();
            self.stats.batches += 1;
            self.stats.frames += frames.len() as u64;
            self.stats.bytes_out += batch;
            self.stats.max_batch = self.stats.max_batch.max(batch);
            for mut frame in frames {
                if self.resume_id != 0 {
                    set_resume_id(&mut frame, self.resume_id);
                }
                self.stats.max_frame = self.stats.max_frame.max(frame.len() as u64);
                (self.emit)(frame);
            }
            self.last_emit = Some(now);
            if self.paced {
                self.ready = false;
            }
        }
        if let Some(revision) = revision
            && let Some(publish) = self.publish_search_display.as_mut()
        {
            self.search_source = Some(revision);
            if search_changed {
                let display = self
                    .search_display
                    .map_or(0, |display| display.wrapping_add(1));
                self.search_display = Some(display);
                // 标记排在这一批的历史、屏幕和附加投影之后，沿同一个回调队列发送。
                publish(display, self.stats.frames, self.resume_id);
            }
        }
    }
}

#[cfg(test)]
mod tests;
