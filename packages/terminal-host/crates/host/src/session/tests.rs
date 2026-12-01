use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::*;
use crate::differ::Differ;

// 帧类型（ADR-0017）：1 快照、2 增量、3 尺寸、4 历史。期望值按协议字面量写，不由被测代码推导。
const SNAPSHOT: u8 = 1;
const DELTA: u8 = 2;
const SIZE: u8 = 3;
const HISTORY: u8 = 4;

struct Harness {
    session: Session,
    sent: Arc<Mutex<Vec<Vec<u8>>>>,
    now: Instant,
}

impl Harness {
    fn new(paced: bool) -> Harness {
        let sent = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&sent);
        let mut session = Session::new(
            paced,
            Box::new(move |frame| sink.lock().unwrap().push(frame)),
        );
        let now = Instant::now();
        session.attach(Differ::new(10, 3), now);
        Harness { session, sent, now }
    }

    fn later(&mut self, ms: u64) -> Instant {
        self.now += Duration::from_millis(ms);
        self.now
    }

    fn write(&mut self, bytes: &[u8]) {
        self.session.write(bytes, self.now);
    }

    /// 取出这段时间送出的帧类型。
    fn take(&mut self) -> Vec<u8> {
        self.sent
            .lock()
            .unwrap()
            .drain(..)
            .map(|frame| frame[1])
            .collect()
    }
}

#[test]
fn search_display_follows_blank_snapshot_sync_output_and_resume() {
    let mut h = Harness::new(true);
    let markers = Arc::new(Mutex::new(Vec::new()));
    let sent = Arc::clone(&h.sent);
    let observed = Arc::clone(&markers);
    h.session
        .publish_search_displays(Box::new(move |revision, frames, resume_id| {
            assert_eq!(frames as usize, sent.lock().unwrap().len());
            observed.lock().unwrap().push((revision, frames, resume_id));
        }));
    assert_eq!(
        h.session.search_page("new", false, 0, 10),
        Some(SearchPage::Pending)
    );
    let now = h.later(10);
    h.session.tick(now);
    let empty = h.session.search_page("new", false, 0, 10);
    assert!(matches!(empty, Some(SearchPage::Ready(0, result)) if result.total == 0));
    assert_eq!(*markers.lock().unwrap(), [(0, 3, 0)]);

    h.write(b"\x1b[?2026h\x1b[1;1Hnew");
    let now = h.later(10);
    h.session.tick(now);
    assert_eq!(
        h.session.search_page("new", false, 0, 10),
        Some(SearchPage::Pending)
    );
    h.session.ready(now);
    assert_eq!(*markers.lock().unwrap(), [(0, 3, 0)]);
    assert_eq!(
        h.session.search_page("new", false, 0, 10),
        Some(SearchPage::Pending)
    );
    h.write(b"\x1b[?2026l");
    h.session.ready(now);
    let updated = h.session.search_page("new", false, 0, 10);
    assert!(matches!(updated, Some(SearchPage::Ready(1, result)) if result.total == 1));
    assert_eq!(markers.lock().unwrap().last(), Some(&(1, 4, 0)));

    h.write(b"\x07");
    h.session.ready(now);
    assert_eq!(markers.lock().unwrap().last(), Some(&(1, 4, 0)));
    assert!(matches!(h.session.search_page("new", false, 0, 10),
        Some(SearchPage::Ready(1, result)) if result.total == 1));

    h.session.pause();
    assert_eq!(
        h.session.search_page("new", false, 0, 10),
        Some(SearchPage::Pending)
    );
    // BEL 没有出帧，之前的 ready 仍可用于恢复快照。
    h.session.resume(now, Some(1));
    assert_eq!(markers.lock().unwrap().last(), Some(&(2, 6, 1)));
    assert!(matches!(h.session.search_page("new", false, 0, 10),
        Some(SearchPage::Ready(2, result)) if result.total == 1));
}

fn assert_search_display_ignores_non_text_delta(bytes: &[u8]) {
    let mut h = Harness::new(true);
    let markers = Arc::new(Mutex::new(Vec::new()));
    let observed = Arc::clone(&markers);
    let sent = Arc::clone(&h.sent);
    h.session
        .publish_search_displays(Box::new(move |revision, frames, resume_id| {
            assert_eq!(frames as usize, sent.lock().unwrap().len());
            observed.lock().unwrap().push((revision, frames, resume_id));
        }));
    h.write(b"hit hit");
    h.session.ready(h.now);
    let Some(SearchPage::Ready(display, first)) = h.session.search_page("hit", false, 0, 1) else {
        panic!("首屏搜索须可用");
    };
    let Some(SearchPage::Ready(_, second)) = h.session.search_page("hit", false, 1, 1) else {
        panic!("第二项须可用");
    };
    assert_eq!(first.total, 2);
    assert_eq!(second.matches.len(), 1);
    let frames_before = h.sent.lock().unwrap().len();

    h.write(bytes);
    h.session.ready(h.now);
    let frames = h.sent.lock().unwrap();
    assert_eq!(frames.len(), frames_before + 1, "无文本变化仍须出帧");
    assert_eq!(frames.last().unwrap()[1], DELTA);
    drop(frames);
    let Some(SearchPage::Ready(after, page)) = h.session.search_page("hit", false, 1, 1) else {
        panic!("无文本变化后第二项须可用");
    };
    assert_eq!(page, second);
    let markers_before_text = markers.lock().unwrap().len();

    h.write(b"\x1b[1;1Hcut");
    h.session.ready(h.now);
    assert!(matches!(h.session.search_page("hit", false, 0, 1),
        Some(SearchPage::Ready(revision, result)) if revision == after + 1 && result.total == 1));
    assert_eq!(markers.lock().unwrap().len(), markers_before_text + 1);
    assert_eq!(after, display, "无文本变化须保留搜索代次");
    assert_eq!(markers_before_text, 1);
}

#[test]
fn cursor_and_title_keep_the_search_display_revision_cursor() {
    assert_search_display_ignores_non_text_delta(b"\x1b[2;2H");
}

#[test]
fn cursor_and_title_keep_the_search_display_revision_title() {
    assert_search_display_ignores_non_text_delta(b"\x1b]2;new title\x07");
}

#[test]
fn search_display_updates_when_only_soft_wrap_changes() {
    let mut h = Harness::new(true);
    h.session.publish_search_displays(Box::new(|_, _, _| {}));
    h.write(b"\x1b[1;10HjX");
    h.session.ready(h.now);
    assert!(matches!(h.session.search_page("jX", false, 0, 1),
        Some(SearchPage::Ready(0, result)) if result.total == 1));
    h.take();

    // ECH 清掉本来就空白的一格，同时断开第一行到第二行的软换行。
    h.write(b"\x1b[1;1H\x1b[X");
    h.session.ready(h.now);
    assert_eq!(h.take(), [SNAPSHOT]);
    assert!(matches!(h.session.search_page("jX", false, 0, 1),
        Some(SearchPage::Ready(1, result)) if result.total == 0));
}

/// 节拍模式：没收到 ready 前读线程怎么 tick 都不出帧；每个 ready 最多一批。
#[test]
fn paced_sessions_emit_at_most_one_batch_per_ready() {
    let mut h = Harness::new(true);
    h.write(b"hello");
    let now = h.later(1);
    h.session.tick(now);
    assert_eq!(h.take(), Vec::<u8>::new(), "首批前要等一个合并间隔");
    let now = h.later(10);
    h.session.tick(now);
    assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY]);

    for n in 0..100 {
        h.write(format!("{n}\r\n").as_bytes());
        let now = h.later(10);
        h.session.tick(now);
    }
    assert_eq!(h.take(), Vec::<u8>::new(), "没有 ready 不出帧");
    assert_eq!(
        h.session.next_deadline(h.now),
        None,
        "没有 ready 时读线程不必定时醒"
    );
    let now = h.later(1);
    h.session.ready(now);
    let batch = h.take();
    assert_eq!(batch.last(), Some(&DELTA));
    assert!(batch.contains(&HISTORY));
    let now = h.later(1);
    h.session.ready(now);
    assert_eq!(h.take(), Vec::<u8>::new(), "没变化时 ready 不出帧");
    assert_eq!(h.session.stats().batches, 2);
}

/// 没开节拍的旧订阅照旧按间隔合并出帧。
#[test]
fn unpaced_sessions_emit_on_the_frame_interval() {
    let mut h = Harness::new(false);
    h.write(b"a");
    let now = h.later(10);
    h.session.tick(now);
    assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY]);
    h.write(b"b");
    let now = h.later(2);
    h.session.tick(now);
    assert_eq!(h.take(), Vec::<u8>::new());
    let now = h.later(10);
    h.session.tick(now);
    assert_eq!(h.take(), [DELTA]);
}

/// 暂停期间照常吃字节但不出帧；恢复时一批整屏快照（加历史重来）。
#[test]
fn paused_sessions_keep_state_and_resume_with_a_snapshot() {
    let mut h = Harness::new(true);
    let now = h.later(10);
    h.session.tick(now);
    h.take();
    h.session.pause();
    h.write(b"while hidden\r\n");
    let now = h.later(1);
    h.session.ready(now);
    let now = h.later(20);
    h.session.tick(now);
    assert_eq!(h.take(), Vec::<u8>::new());
    let now = h.later(1);
    h.session.resume(now, None);
    assert_eq!(h.take(), [SNAPSHOT, HISTORY]);
}

/// core 重放旧屏后仍等程序重绘。多个 DATA 包在第一张新网格快照里合并。
#[test]
fn resize_waits_for_the_repaint() {
    let mut h = Harness::new(false);
    let now = h.later(10);
    h.session.tick(now);
    h.take();
    let now = h.later(1);
    h.session.resize(20, 5, now);
    let now = h.later(20);
    h.session.tick(now);
    assert_eq!(h.take(), Vec::<u8>::new(), "重画没到不出帧");
    h.write(b"\x18\x1b[H\x1b[2Jold");
    let now = h.later(140);
    h.session.tick(now);
    assert!(h.take().is_empty(), "core 重放仍是旧布局");
    h.write(b"\x1b[H\x1b[2Jredraw");
    let now = h.later(10);
    h.session.tick(now);
    assert!(h.take().is_empty(), "继续合并分批重绘");
    h.write(b" complete");
    let now = h.later(16);
    h.session.tick(now);
    assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY]);

    let now = h.later(1);
    h.session.resize(30, 5, now);
    h.write(b"\x18\x1b[H\x1b[2Jold");
    let now = h.later(200);
    h.session.tick(now);
    assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY], "超时后按现状出帧");
}

/// 恢复先于重绘截止且没有新 core 字节时，读线程的期限仍能推进这一批。
#[test]
fn paused_resize_wakes_to_publish_one_batch_after_resume() {
    let mut h = Harness::new(true);
    h.write(b"before");
    let first = h.later(10);
    h.session.tick(first);
    assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY]);
    h.session.ready(first);
    h.session.pause();

    let resized = h.later(10);
    h.session.resize(20, 5, resized);
    h.write(b"\x18\x1b[H\x1b[2Jreplay");
    assert_eq!(h.session.next_deadline(resized), Some(REPAINT_WAIT));

    let resumed = h.later(50);
    h.session.resume(resumed, Some(7));
    assert!(h.take().is_empty(), "恢复时还在重绘等待窗口");
    let deadline = h.later(150);
    h.session.tick(deadline);
    assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY]);
    assert_eq!(h.session.stats().batches, 2);
    assert_eq!(h.session.next_deadline(deadline), None);
}

#[test]
fn unready_resize_wakes_after_ready_and_the_quiet_window() {
    let mut h = Harness::new(true);
    h.write(b"before");
    let first = h.later(10);
    h.session.tick(first);
    assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY]);

    let resized = h.later(10);
    h.session.resize(20, 5, resized);
    h.write(b"redraw");
    assert_eq!(h.session.next_deadline(resized), Some(REPAINT_QUIET));

    let ready = h.later(8);
    h.session.ready(ready);
    assert!(h.take().is_empty(), "ready 不能提前发布半张重绘");
    let deadline = h.later(8);
    h.session.tick(deadline);
    assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY]);
    assert_eq!(h.session.stats().batches, 2);
    assert_eq!(h.session.next_deadline(deadline), None);
}

#[test]
fn resize_stops_waking_after_deadline_when_publication_is_still_blocked() {
    for paused in [false, true] {
        let mut h = Harness::new(true);
        h.write(b"before");
        let first = h.later(10);
        h.session.tick(first);
        assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY]);
        if paused {
            h.session.ready(first);
            h.session.pause();
        }

        let resized = h.later(10);
        h.session.resize(20, 5, resized);
        assert_eq!(h.session.next_deadline(resized), Some(REPAINT_WAIT));
        let deadline = h.later(200);
        h.session.tick(deadline);
        assert!(h.take().is_empty());
        assert_eq!(h.session.next_deadline(deadline), None);

        if paused {
            h.session.resume(deadline, Some(7));
        } else {
            h.session.ready(deadline);
        }
        assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY]);
        assert_eq!(h.session.stats().batches, 2);
    }
}

#[test]
fn keeps_the_previous_screen_during_a_split_resize_redraw() {
    let mut h = Harness::new(true);
    h.write(b"before");
    let now = h.later(10);
    h.session.tick(now);
    assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY]);

    let resized = h.later(10);
    h.session.resize(20, 5, resized);
    h.write(b"\x18\x1b[H\x1b[48;2;12;34;56m\x1b[2J");
    let now = h.later(10);
    h.session.ready(now);
    assert!(h.take().is_empty(), "清屏和重绘之间保留旧画面");

    h.write(b"after");
    let now = h.later(140);
    h.session.tick(now);
    assert_eq!(h.take(), [SIZE, SNAPSHOT, HISTORY]);
}

#[test]
fn an_empty_resize_screen_is_published_by_the_deadline() {
    let mut h = Harness::new(true);
    h.write(b"before");
    let now = h.later(10);
    h.session.tick(now);
    h.take();

    let resized = h.later(10);
    h.session.resize(20, 5, resized);
    h.write(b"\x18\x1b[H\x1b[2J");
    h.write(b"reflowed");
    let now = h.later(16);
    h.session.ready(now);
    assert_eq!(
        h.take(),
        [SIZE, SNAPSHOT, HISTORY],
        "程序完成一批重绘后发布尺寸帧"
    );

    h.write(b"\x1b[H\x1b[2J");
    let now = h.later(10);
    h.session.ready(now);
    assert!(h.take().is_empty(), "core 的重排先于程序清屏也能保留画面");
    assert_eq!(
        h.session.next_deadline(now),
        Some(Duration::from_millis(174))
    );

    let now = h.later(174);
    h.session.tick(now);
    assert_eq!(h.take(), [DELTA], "没有后续重绘时显示真实空屏");

    h.write(b"normal");
    let now = h.later(10);
    h.session.ready(now);
    assert_eq!(h.take(), [DELTA]);
    h.write(b"\x1b[H\x1b[2J");
    let now = h.later(10);
    h.session.ready(now);
    assert_eq!(h.take(), [DELTA], "日常清屏照常出帧");
}

/// 以 CAN 开头的 DATA 是 core 的重画：下一批是整屏快照（镜像整体替换）。
#[test]
fn a_repaint_replaces_the_mirror_with_a_snapshot() {
    let mut h = Harness::new(false);
    let now = h.later(10);
    h.session.tick(now);
    h.take();
    h.write(b"\x18\x1b[H\x1b[2Jfresh");
    let now = h.later(10);
    h.session.tick(now);
    assert_eq!(h.take(), [SNAPSHOT, HISTORY]);
}

/// 流结束时不论节拍补出最后一批；之后再 ready 也不出帧。
#[test]
fn finishing_flushes_the_last_batch_once() {
    let mut h = Harness::new(true);
    let now = h.later(10);
    h.session.tick(now);
    h.take();
    h.write(b"bye");
    h.session.finish();
    assert_eq!(h.take(), [DELTA]);
    h.write(b"more");
    let now = h.later(10);
    h.session.ready(now);
    assert_eq!(h.take(), Vec::<u8>::new());
}

/// 刷屏时单批负载有上界：几千行一次涌入，单批里历史行不超过单帧上限，整批大小与网格同量级。
#[test]
fn a_flood_produces_bounded_batches() {
    let mut h = Harness::new(true);
    let now = h.later(10);
    h.session.tick(now);
    h.take();
    let line = "x".repeat(10);
    let flood: String = (0..5_000).map(|_| format!("{line}\r\n")).collect();
    h.write(flood.as_bytes());
    let now = h.later(1);
    h.session.ready(now);
    assert_eq!(h.take(), [HISTORY, DELTA]);
    // 10 列 × 256 行历史，每行一个区段：每格 2 字节 + 区段头，远小于 16 KiB。
    assert!(
        h.session.stats().max_batch < 16 * 1024,
        "{:?}",
        h.session.stats()
    );
}

/// 按键按 Host 镜像此刻的模式编码（SIGO-186）：程序打开应用光标模式后方向键改发 SS3；还没 attach 时无从编码。
#[test]
fn keys_are_encoded_with_the_current_terminal_modes() {
    use sigo_ghostty_vt::{KeyAction, KeyInput};
    let up = KeyInput {
        action: KeyAction::Press,
        code: "ArrowUp".to_owned(),
        mods: 0,
        text: String::new(),
        unshifted: 0,
    };
    let mut detached = Session::new(false, Box::new(|_| {}));
    assert_eq!(detached.encode_key(&up), None);
    let mut harness = Harness::new(false);
    assert_eq!(
        harness.session.encode_key(&up).as_deref(),
        Some(&b"\x1b[A"[..])
    );
    harness.write(b"\x1b[?1h");
    assert_eq!(
        harness.session.encode_key(&up).as_deref(),
        Some(&b"\x1bOA"[..])
    );
}

/// 鼠标同样按镜像此刻的上报模式编码。
#[test]
fn mouse_is_encoded_with_the_current_tracking_mode() {
    use sigo_ghostty_vt::{MouseAction, MouseButton, MouseInput};
    let click = MouseInput {
        action: MouseAction::Press,
        button: Some(MouseButton::Left),
        mods: 0,
        x: 20.0,
        y: 24.0,
        cell_width: 8.0,
        cell_height: 16.0,
    };
    let mut harness = Harness::new(false);
    assert_eq!(
        harness.session.encode_mouse(&click).as_deref(),
        Some(&b""[..])
    );
    harness.write(b"\x1b[?1000h\x1b[?1006h");
    assert_eq!(
        harness.session.encode_mouse(&click).as_deref(),
        Some(&b"\x1b[<0;3;2M"[..])
    );
}
