//! 回看历史与同步输出（SIGO-181）。
//!
//! - 历史：主屏滚出视口的行。数「自上次标记以来进了多少行」用一个跟踪的格子引用（tracked grid ref）钉在
//!   活动区第一行：它随滚动、裁剪、换行重排移动，之后它在整屏坐标里的行号到历史行数之间就是新进历史的行。
//!   读历史行用第二份 render_state：最新几行用视口上方的 overscan 读，任意一段旧行把视口滚过去读再滚回底部。
//!   第二份 render_state 的 update 会消费终端的脏标记，所以调用方必须先让主 render_state 读过（Differ 的顺序
//!   就是先 capture 再读历史），读完再更新一次吸收滚回底部留下的标记，主 render_state 不会因此整屏重画。
//! - 同步输出：程序打开 DEC 2026 时 libghostty-vt 回调 RENDER_HOLD。按 render.h 的约定在回调里立刻更新主
//!   render_state（此刻终端恰好是程序要留在屏幕上的那一帧），之后不再更新它，直到暂停结束。
//!   程序一直不结束时由调用方按超时 [`Terminal::release_hold`]。

use std::cell::Cell;
use std::ffi::c_void;
use std::ptr;
use std::time::Instant;

use crate::screen::Cell as ScreenCell;
use crate::{Terminal, ffi as base};

/// 同步输出的暂停状态。地址固定（Box），作为 RENDER_HOLD 回调的 userdata。
pub(crate) struct Hold {
    held: Cell<bool>,
    started: Cell<Option<Instant>>,
    render: base::RenderState,
    /// 其余回调（剪贴板、应答，SIGO-193）共用这份 userdata，收集到的内容放在这里，见 effects.rs。
    pub(crate) effects: crate::effects::Effects,
}

impl Hold {
    /// 建暂停状态并装上回调。`render` 是主 render_state，暂停开始时在回调里更新它。
    pub(crate) fn install(terminal: base::Terminal, render: base::RenderState) -> Box<Hold> {
        let hold = Box::new(Hold {
            held: Cell::new(false),
            started: Cell::new(None),
            render,
            effects: crate::effects::Effects::default(),
        });
        let callback: ffi::RenderHoldFn = on_render_hold;
        // SAFETY: `terminal` 有效；userdata 指向堆上的 Hold，它与 Terminal 同生命周期（Terminal 先释放终端
        // 再释放 Hold，之后不会再有回调）。回调选项的值就是函数指针本身。
        unsafe {
            ffi::ghostty_terminal_set(
                terminal,
                ffi::OPT_USERDATA,
                (&raw const *hold).cast::<c_void>(),
            );
            ffi::ghostty_terminal_set(terminal, ffi::OPT_RENDER_HOLD, callback as *const c_void);
        }
        crate::effects::install(terminal);
        hold
    }
}

extern "C" fn on_render_hold(terminal: base::Terminal, userdata: *mut c_void, held: bool) {
    if userdata.is_null() {
        return;
    }
    // SAFETY: userdata 是 Hold::install 装上的 Box<Hold> 地址，在终端存活期间一直有效；回调只在
    // vt_write / resize / reset 期间同步调用，与 Terminal 的其他方法不并发。
    let hold = unsafe { &*userdata.cast::<Hold>() };
    if held {
        // SAFETY: 回调里更新 render_state 是 render.h 推荐的做法（不重入 vt_write）。
        unsafe {
            base::ghostty_render_state_update(hold.render, terminal);
        }
        hold.started.set(Some(Instant::now()));
    } else {
        hold.started.set(None);
    }
    hold.held.set(held);
}

/// 历史计数的锚点（跟踪的格子引用，可能为空）。
pub(crate) struct Mark {
    tracked: ffi::TrackedGridRef,
}

impl Default for Mark {
    fn default() -> Mark {
        Mark {
            tracked: ptr::null_mut(),
        }
    }
}

impl Mark {
    pub(crate) fn free(&mut self) {
        if !self.tracked.is_null() {
            // SAFETY: 由 ghostty_terminal_grid_ref_track 创建，只在这里释放一次。
            unsafe { ffi::ghostty_tracked_grid_ref_free(self.tracked) };
            self.tracked = ptr::null_mut();
        }
    }
}

fn point(tag: i32, x: u16, y: u32) -> ffi::Point {
    ffi::Point {
        tag,
        value: ffi::PointValue { x, y, padding: 0 },
    }
}

impl Terminal {
    /// 程序正用同步输出（DEC 2026）暂停画面。
    pub fn held(&self) -> bool {
        self.hold.held.get()
    }

    /// 这次暂停开始的时刻；没在暂停时为 None。
    pub fn hold_started(&self) -> Option<Instant> {
        self.hold.started.get()
    }

    /// 强制结束暂停（程序太久不结束同步输出时）：关掉模式 2026，之后照常读最新屏幕。
    pub fn release_hold(&mut self) {
        let config = base::ModeConfig {
            mode: 2026,
            value: false,
        };
        // SAFETY: `raw` 有效；ModeConfig 按头文件冻结布局。自己改模式不触发回调，所以手动清状态。
        unsafe {
            ffi::ghostty_terminal_set(self.raw, ffi::OPT_MODE, (&raw const config).cast());
        }
        self.hold.held.set(false);
        self.hold.started.set(None);
    }

    /// 历史最多保留约 `lines` 行（libghostty-vt 按页裁剪，实际略多），并去掉默认的字节上限
    /// （默认上限很小，宽屏上只留得住一两百行）。
    pub fn set_scrollback_lines(&mut self, lines: usize) {
        // SAFETY: `raw` 有效；选项值是 size_t 指针，调用期间有效；字节上限传空指针表示去掉。
        unsafe {
            ffi::ghostty_terminal_set(self.raw, ffi::OPT_SCROLLBACK_MAX_BYTES, ptr::null());
            ffi::ghostty_terminal_set(
                self.raw,
                ffi::OPT_SCROLLBACK_MAX_LINES,
                (&raw const lines).cast(),
            );
        }
    }

    /// 当前屏幕的历史行数（备用屏没有历史，为 0）。
    pub fn scrollback_rows(&self) -> usize {
        let mut rows: usize = 0;
        // SAFETY: `raw` 有效；出参是 size_t。
        unsafe {
            base::ghostty_terminal_get(
                self.raw,
                ffi::TERMINAL_DATA_SCROLLBACK_ROWS,
                (&raw mut rows).cast(),
            );
        }
        rows
    }

    /// 把锚点钉在活动区第一行（当前屏幕）。之后 [`Terminal::history_since_mark`] 数从这一刻起进历史的行。
    pub fn mark_history(&mut self) {
        let top = point(ffi::POINT_ACTIVE, 0, 0);
        // SAFETY: `raw` 有效；已有锚点就原地改到新位置，否则新建一个（失败时保持为空）。
        unsafe {
            if !self.mark.tracked.is_null()
                && ffi::ghostty_tracked_grid_ref_set(self.mark.tracked, self.raw, top)
                    == base::SUCCESS
            {
                return;
            }
            self.mark.free();
            let mut tracked = ptr::null_mut();
            if ffi::ghostty_terminal_grid_ref_track(self.raw, top, &mut tracked) == base::SUCCESS {
                self.mark.tracked = tracked;
            }
        }
    }

    /// 自上次 [`Terminal::mark_history`] 以来进历史的行数。锚点丢了（被裁掉、终端重置、从没标记过）时为 None，
    /// 调用方按历史重来处理。只在主屏上调用有意义。
    pub fn history_since_mark(&self) -> Option<usize> {
        if self.mark.tracked.is_null() {
            return None;
        }
        let mut at = ffi::PointCoordinate { x: 0, y: 0 };
        // SAFETY: 锚点有效；出参是 GhosttyPointCoordinate。
        let rc = unsafe {
            ffi::ghostty_tracked_grid_ref_point(self.mark.tracked, ffi::POINT_SCREEN, &mut at)
        };
        if rc != base::SUCCESS {
            return None;
        }
        Some(self.scrollback_rows().saturating_sub(at.y as usize))
    }

    /// 最新的 `count` 行历史，旧到新。先 [`Terminal::capture`] 再调（见模块说明）。
    pub fn history_tail(&mut self, count: u16) -> Vec<Vec<ScreenCell>> {
        if count == 0 {
            return Vec::new();
        }
        let rows = self.history.capture_rows(self.raw, count, 0);
        rows.into_iter()
            .filter(|(y, _)| *y < 0)
            .map(|(_, cells)| cells)
            .collect()
    }

    /// 历史第 `start` 行起的 `count` 行（0 是最旧的一行），旧到新；超出历史的部分不给。
    /// 先 [`Terminal::capture`] 再调（见模块说明）。
    pub fn history_rows(&mut self, start: usize, count: usize) -> Vec<Vec<ScreenCell>> {
        let total = self.scrollback_rows();
        if start >= total || count == 0 {
            return Vec::new();
        }
        let count = count.min(total - start);
        let screen_rows = self.capture_rows_count();
        let below = u16::try_from(count.saturating_sub(screen_rows)).unwrap_or(u16::MAX);
        let mut out = Vec::with_capacity(count);
        // SAFETY: `raw` 有效；滚动参数按头文件的带标签联合体布局。滚过去读完立刻滚回底部。
        unsafe {
            ffi::ghostty_terminal_scroll_viewport(
                self.raw,
                ffi::ScrollViewport {
                    tag: ffi::SCROLL_ROW,
                    value: [start as u64, 0],
                },
            );
        }
        for (y, cells) in self.history.capture_rows(self.raw, 0, below) {
            if y >= 0 && (y as usize) < count {
                out.push(cells);
            }
        }
        // SAFETY: 同上。
        unsafe {
            ffi::ghostty_terminal_scroll_viewport(
                self.raw,
                ffi::ScrollViewport {
                    tag: ffi::SCROLL_BOTTOM,
                    value: [0, 0],
                },
            );
        }
        // 吸收滚回底部留下的终端脏标记：主 render_state 的视口没变，不必因此整屏重画。
        self.history.update(self.raw);
        out
    }

    fn capture_rows_count(&self) -> usize {
        let mut rows: u16 = 0;
        // SAFETY: `raw` 有效；出参是 u16。
        unsafe {
            base::ghostty_terminal_get(self.raw, ffi::TERMINAL_DATA_ROWS, (&raw mut rows).cast());
        }
        usize::from(rows)
    }
}

mod ffi {
    use std::ffi::c_void;

    use crate::ffi::Terminal;

    pub type TrackedGridRef = *mut c_void;
    pub type RenderHoldFn = extern "C" fn(Terminal, *mut c_void, bool);

    pub const OPT_USERDATA: i32 = 0;
    pub const OPT_SCROLLBACK_MAX_BYTES: i32 = 27;
    pub const OPT_SCROLLBACK_MAX_LINES: i32 = 28;
    pub const OPT_MODE: i32 = 34;
    pub const OPT_RENDER_HOLD: i32 = 41;
    pub const TERMINAL_DATA_ROWS: i32 = 2;
    pub const TERMINAL_DATA_SCROLLBACK_ROWS: i32 = 15;
    pub const POINT_ACTIVE: i32 = 0;
    pub const POINT_SCREEN: i32 = 2;
    pub const SCROLL_BOTTOM: i32 = 1;
    pub const SCROLL_ROW: i32 = 3;

    #[repr(C)]
    pub struct PointCoordinate {
        pub x: u16,
        pub y: u32,
    }

    /// GhosttyPointValue：联合体里只有坐标，按 16 字节填充。
    #[repr(C, align(8))]
    #[derive(Clone, Copy)]
    pub struct PointValue {
        pub x: u16,
        pub y: u32,
        pub padding: u64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct Point {
        pub tag: i32,
        pub value: PointValue,
    }

    #[repr(C)]
    pub struct ScrollViewport {
        pub tag: i32,
        /// 联合体：ROW 用第一个字（size_t），其余填充。
        pub value: [u64; 2],
    }

    unsafe extern "C" {
        pub fn ghostty_terminal_set(t: Terminal, option: i32, value: *const c_void) -> i32;
        pub fn ghostty_terminal_scroll_viewport(t: Terminal, behavior: ScrollViewport);
        pub fn ghostty_terminal_grid_ref_track(
            t: Terminal,
            point: Point,
            out: *mut TrackedGridRef,
        ) -> i32;
        pub fn ghostty_tracked_grid_ref_free(tracked: TrackedGridRef);
        pub fn ghostty_tracked_grid_ref_set(
            tracked: TrackedGridRef,
            t: Terminal,
            point: Point,
        ) -> i32;
        pub fn ghostty_tracked_grid_ref_point(
            tracked: TrackedGridRef,
            tag: i32,
            out: *mut PointCoordinate,
        ) -> i32;
    }
}
