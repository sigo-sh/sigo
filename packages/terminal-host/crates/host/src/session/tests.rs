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

    h.session.write(b"\x1b[?2026h\x1b[1;1Hnew");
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
    h.session.write(b"\x1b[?2026l");
    h.session.ready(now);
    let updated = h.session.search_page("new", false, 0, 10);
    assert!(matches!(updated, Some(SearchPage::Ready(1, result)) if result.total == 1));
    assert_eq!(markers.lock().unwrap().last(), Some(&(1, 4, 0)));

    h.session.write(b"\x07");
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
    h.session.write(b"hit hit");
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

    h.session.write(bytes);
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

    h.session.write(b"\x1b[1;1Hcut");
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
    h.session.write(b"\x1b[1;10HjX");
    h.session.ready(h.now);
    assert!(matches!(h.session.search_page("jX", false, 0, 1),
        Some(SearchPage::Ready(0, result)) if result.total == 1));
    h.take();

    // ECH 清掉本来就空白的一格，同时断开第一行到第二行的软换行。
    h.session.write(b"\x1b[1;1H\x1b[X");
    h.session.ready(h.now);
    assert_eq!(h.take(), [SNAPSHOT]);
    assert!(matches!(h.session.search_page("jX", false, 0, 1),
        Some(SearchPage::Ready(1, result)) if result.total == 0));
}

/// 节拍模式：没收到 ready 前读线程怎么 tick 都不出帧；每个 ready 最多一批。
#[test]
fn paced_sessions_emit_at_most_one_batch_per_ready() {
    let mut h = Harness::new(true);
    h.session.write(b"hello");
    let now = h.later(1);
    h.session.tick(now);
    assert_eq!(h.take(), Vec::<u8>::new(), "首批前要等一个合并间隔");
    let now = h.later(10);
    h.session.tick(now);
    assert_eq!(h.take(), [SIZE, HISTORY, SNAPSHOT]);

    for n in 0..100 {
        h.session.write(format!("{n}\r\n").as_bytes());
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
    h.session.write(b"a");
    let now = h.later(10);
    h.session.tick(now);
    assert_eq!(h.take(), [SIZE, HISTORY, SNAPSHOT]);
    h.session.write(b"b");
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
    h.session.write(b"while hidden\r\n");
    let now = h.later(1);
    h.session.ready(now);
    let now = h.later(20);
    h.session.tick(now);
    assert_eq!(h.take(), Vec::<u8>::new());
    let now = h.later(1);
    h.session.resume(now, None);
    assert_eq!(h.take(), [HISTORY, SNAPSHOT]);
}

#[test]
fn resume_id_is_bound_before_queueing_and_never_reused() {
    let mut h = Harness::new(false);
    let now = h.later(10);
    h.session.tick(now);
    h.session.pause();
    h.session.resume(now, Some(u16::MAX));
    h.session.pause();
    h.session.write(b"while hidden");
    h.session.resume(now, Some(1));
    h.session.resume(now, Some(u16::MAX));
    {
        let frames = h.sent.lock().unwrap();
        let snapshots: Vec<_> = frames
            .iter()
            .filter(|frame| frame[1] == SNAPSHOT)
            .map(|frame| [frame[6], frame[7]])
            .collect();
        assert_eq!(snapshots, [[0, 0], [255, 255]]);
    }
    h.session.resume(now, None);
    assert_eq!(h.take().last(), Some(&SNAPSHOT));
}

/// RESIZE 之后等 core 的重画再出帧（最多 100ms），尺寸帧与快照一起出。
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
    h.session.write(b"\x18\x1b[H\x1b[2Jrepainted");
    let now = h.later(10);
    h.session.tick(now);
    assert_eq!(h.take(), [SIZE, HISTORY, SNAPSHOT]);

    let now = h.later(1);
    h.session.resize(30, 5, now);
    let now = h.later(150);
    h.session.tick(now);
    assert_eq!(h.take(), [SIZE, HISTORY, SNAPSHOT], "超时后按现状出帧");
}

/// 以 CAN 开头的 DATA 是 core 的重画：下一批是整屏快照（镜像整体替换）。
#[test]
fn a_repaint_replaces_the_mirror_with_a_snapshot() {
    let mut h = Harness::new(false);
    let now = h.later(10);
    h.session.tick(now);
    h.take();
    h.session.write(b"\x18\x1b[H\x1b[2Jfresh");
    let now = h.later(10);
    h.session.tick(now);
    assert_eq!(h.take(), [HISTORY, SNAPSHOT]);
}

/// 流结束时不论节拍补出最后一批；之后再 ready 也不出帧。
#[test]
fn finishing_flushes_the_last_batch_once() {
    let mut h = Harness::new(true);
    let now = h.later(10);
    h.session.tick(now);
    h.take();
    h.session.write(b"bye");
    h.session.finish();
    assert_eq!(h.take(), [DELTA]);
    h.session.write(b"more");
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
    h.session.write(flood.as_bytes());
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
    harness.session.write(b"\x1b[?1h");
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
    harness.session.write(b"\x1b[?1000h\x1b[?1006h");
    assert_eq!(
        harness.session.encode_mouse(&click).as_deref(),
        Some(&b"\x1b[<0;3;2M"[..])
    );
}
