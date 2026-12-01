//! 每个被订阅终端一份：原生 VT 吃 core 的字节，按 render_state 脏行产出差分帧。
//!
//! SIGO-181 补全：
//! - 历史帧：主屏滚出视口的行按只增的序号追加给渲染端，单帧最多 [`HISTORY_TAIL_MAX`] 行，更旧的按渲染端的拉取
//!   请求（[`Differ::request_history`]）以页帧补；改尺寸（换行重排）、请求快照时历史「重来」。
//! - 同步输出（DEC 2026）期间不出帧，结束后出一份合并差分；程序超过 [`MAX_HOLD`] 不结束就强制放开。
//! - [`Differ::request_snapshot`]：恢复订阅、core 重画后下一批是整屏快照加历史重来，镜像整体替换。

use std::collections::{HashMap, VecDeque};
use std::time::Duration;

use sigo_ghostty_vt::{
    Capture, Cell, ClipboardTarget, Color, Cursor, Geometry, GestureAction, GestureInput,
    KeyEncoder, KeyInput, MouseEncoder, MouseInput, Placement, ScreenPoint, Search, SearchResult,
    Selected, SelectionGesture, TRACKED_MODES, Terminal, Width, attr,
};

use crate::frame::{
    HISTORY_PAGE, HISTORY_RESET, History, KIND_DELTA, KIND_SNAPSHOT, Screen, encode_clipboard,
    encode_history, encode_image, encode_placements, encode_screen, encode_size,
};

/// 模式位里「在备用屏」那一位（其余位按 [`TRACKED_MODES`] 的顺序）。
pub const ALTERNATE_SCREEN_BIT: u32 = 1 << TRACKED_MODES.len();
const KITTY_KEYBOARD_SHIFT: u32 = 14;
const KITTY_KEYBOARD_KNOWN: u32 = 1 << 22;
/// 一份追加帧最多带的历史行数；一帧里滚过更多行时只带最新的这些，其余由渲染端按需拉取。
pub const HISTORY_TAIL_MAX: usize = 256;
/// 一份页帧最多带的历史行数。
pub const HISTORY_PAGE_MAX: usize = 256;
/// Host 本地 VT 保留的历史行数（libghostty-vt 按页裁剪，实际略多）。
pub const SCROLLBACK_LINES: usize = 10_000;
/// 同步输出最长暂停这么久，超时强制放开（与 render.h 建议的一秒一致）。
pub const MAX_HOLD: Duration = Duration::from_secs(1);
/// kitty 图片存储上限（每个订阅一份；Ghostty 默认 320MB，Host 每终端一份，取小一些）。
pub const IMAGE_STORAGE: u64 = 128 << 20;
/// 一份图片帧的像素上限：超过就按整数步长抽样缩小（远程记录上限 4 MiB，留出余量）。
pub const MAX_IMAGE_FRAME_BYTES: usize = 3 << 20;

/// Host 一侧的历史编号：现有历史是 `[oldest, end)`。
struct Scrollback {
    oldest: u64,
    end: u64,
    /// 下一批发「重来」：渲染端丢掉缓存，按新编号重收。
    reset: bool,
}

struct TerminalSearch {
    native: Search,
    /// 每次 VT 源代次推进时清空；同一代次的分页共享已排序的整屏坐标。
    snapshot: Option<SearchSnapshot>,
}

struct SearchSnapshot {
    needle: String,
    case_sensitive: bool,
    result: SearchResult,
}

pub struct Differ {
    terminal: Terminal,
    cols: u16,
    rows: u16,
    /// 下一次出帧发整屏快照（订阅开始、尺寸变化后、请求快照）。
    snapshot: bool,
    /// 下一次出帧先发尺寸帧。
    size_changed: bool,
    /// 每行若只有平坦底色则记录该颜色，否则为 None。
    row_backgrounds: Vec<Option<Color>>,
    published_content: bool,
    holding_empty_resize: bool,
    cursor: Option<Cursor>,
    modes: u32,
    title: String,
    scrollback: Scrollback,
    /// 渲染端拉取的历史页（首行序号、行数），按到达顺序，每批出一页。
    pages: VecDeque<(u64, usize)>,
    /// 键鼠编码器（SIGO-186）：编码时读这份 VT 此刻的模式。
    keys: KeyEncoder,
    mouse: MouseEncoder,
    /// 选区手势（SIGO-192）：Ghostty 的连击、按词/按行、半格规则都在这台状态机里。
    gesture: SelectionGesture,
    /// 手势最近一次给出的选区（序号坐标）：松开时据此取复制文字。
    selection: Option<SeqSelection>,
    /// 回看搜索（SIGO-192），第一次搜索时建。
    search: Option<TerminalSearch>,
    /// 输出和重排会使旧搜索页的序号失效。
    search_revision: u32,
    /// 上次出帧的活动区搜索内容。光标移动也可能让 Ghostty 重发完全相同的行。
    search_rows: Vec<Vec<(Width, String)>>,
    search_wraps: Option<Vec<bool>>,
    /// 附加内容（SIGO-193）：链接区段、图片、剪贴板帧，以及 kitty 应答。旧渲染端的订阅不开。
    extras: bool,
    /// 渲染端的格子像素（kitty 图片按它换算占几格）。
    cell: (u32, u32),
    /// 已发给渲染端的图片（id → 变更戳）。
    sent_images: HashMap<u32, u64>,
    /// 上次发出的放置（与格子像素一起比较）；None = 下一批必发。
    placements: Option<((u32, u32), Vec<Placement>)>,
}

/// 选区里一端的位置：`row` 是历史序号（与历史帧同一套，活动区第 r 行 = 历史末尾 + r；备用屏的第 r 行 =
/// 主屏历史末尾 + r），`col` 是列。渲染端按镜像的最旧序号换成自己的行号。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SeqPoint {
    pub row: u64,
    pub col: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SeqSelection {
    pub start: SeqPoint,
    pub end: SeqPoint,
    pub rectangle: bool,
}

/// 渲染端的一次选区手势（SIGO-192）。位置按格算：`x` 是视口里的列（带格内小数），`y` 是视口里的行（带小数）。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SelectInput {
    pub action: GestureAction,
    pub at: SeqPoint,
    pub x: f64,
    pub y: f64,
    /// 视口行数（拖动越界判断用）。
    pub rows: u16,
    /// 单调时间（毫秒）；连击按它与 [`sigo_ghostty_vt::REPEAT_INTERVAL_NS`] 判断。
    pub time_ms: Option<f64>,
    pub rectangle: bool,
    pub output: bool,
}

/// 手势的结果：此刻的选区、连击数；松开时带复制文字。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SelectOutcome {
    pub selection: Option<SeqSelection>,
    pub clicks: u8,
    pub text: Option<String>,
}

/// 搜索结果：总数与最新的若干个匹配（最新在前，序号坐标）。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SeqSearch {
    pub total: usize,
    pub matches: Vec<SeqSelection>,
}

/// 手势位置的单位：一格 100 个单位（库按整数格宽取模判断半格，这样不受 CSS 像素小数影响）。
const GESTURE_CELL: f64 = 100.0;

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
            row_backgrounds: vec![Some(Color::Default); usize::from(rows)],
            published_content: false,
            holding_empty_resize: false,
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
            gesture: SelectionGesture::new(),
            selection: None,
            search: None,
            search_revision: 0,
            search_rows: Vec::new(),
            search_wraps: None,
            extras: false,
            cell: (0, 0),
            sent_images: HashMap::new(),
            placements: None,
        }
    }

    /// 整屏坐标第 0 行的序号：主屏是最旧的历史行，备用屏是主屏历史末尾（备用屏没有历史）。
    /// 按终端此刻的状态算（含还没出帧的新历史），与之后的历史帧编号一致。
    fn seq_base(&self) -> u64 {
        if self.terminal.alternate_screen() {
            return self.scrollback.end;
        }
        let since = if self.scrollback.reset {
            0
        } else {
            self.terminal.history_since_mark().unwrap_or(0) as u64
        };
        (self.scrollback.end + since).saturating_sub(self.terminal.scrollback_rows() as u64)
    }

    fn to_screen(&self, point: SeqPoint) -> ScreenPoint {
        let base = self.seq_base();
        let last =
            (self.terminal.scrollback_rows() as u64 + u64::from(self.rows)).saturating_sub(1);
        let y = point.row.saturating_sub(base).min(last);
        ScreenPoint {
            x: point.col.min(self.cols - 1),
            y: u32::try_from(y).unwrap_or(u32::MAX),
        }
    }

    fn to_seq(&self, selected: Selected, base: u64) -> SeqSelection {
        let point = |at: ScreenPoint| SeqPoint {
            row: base + u64::from(at.y),
            col: at.x,
        };
        SeqSelection {
            start: point(selected.start),
            end: point(selected.end),
            rectangle: selected.rectangle,
        }
    }

    /// 应用一次选区手势（SIGO-192）。松开时带上最后那次选区的复制文字（Ghostty 的写法）。
    pub fn select(&mut self, input: &SelectInput) -> SelectOutcome {
        let base = self.seq_base();
        let at = self.to_screen(input.at);
        let gesture = GestureInput {
            action: input.action,
            at,
            position: (input.x * GESTURE_CELL, input.y * GESTURE_CELL),
            time_ns: input
                .time_ms
                .filter(|time| time.is_finite() && *time >= 0.0)
                .map(|time| (time * 1_000_000.0) as u64),
            rectangle: input.rectangle,
            output: input.output,
            geometry: Geometry {
                columns: u32::from(self.cols),
                cell_width: GESTURE_CELL as u32,
                screen_height: u32::from(input.rows.max(1)) * GESTURE_CELL as u32,
            },
        };
        let selected = self.terminal.gesture(&mut self.gesture, &gesture);
        let clicks = self.gesture.clicks(&self.terminal);
        match input.action {
            GestureAction::Press => self.selection = selected.map(|s| self.to_seq(s, base)),
            GestureAction::Drag => {
                if let Some(selected) = selected {
                    self.selection = Some(self.to_seq(selected, base));
                }
            }
            GestureAction::Release => {}
        }
        let text = (input.action == GestureAction::Release)
            .then(|| {
                self.selection
                    .and_then(|selection| self.selection_text(&selection))
            })
            .flatten();
        SelectOutcome {
            selection: self.selection,
            clicks,
            text,
        }
    }

    /// 一段选区（序号坐标）的复制文字；已裁掉的行按最旧一行算。
    pub fn selection_text(&self, selection: &SeqSelection) -> Option<String> {
        self.terminal.selection_text(&Selected {
            start: self.to_screen(selection.start),
            end: self.to_screen(selection.end),
            rectangle: selection.rectangle,
        })
    }

    /// 在活动屏及历史里搜 `needle`，最多给最新的 `limit` 个匹配。空串结束搜索。
    pub fn search(
        &mut self,
        needle: &str,
        case_sensitive: bool,
        limit: usize,
    ) -> Option<SeqSearch> {
        self.search_page(needle, case_sensitive, 0, limit)
    }

    pub fn search_revision(&self) -> u32 {
        self.search_revision
    }

    pub fn search_page(
        &mut self,
        needle: &str,
        case_sensitive: bool,
        start: usize,
        limit: usize,
    ) -> Option<SeqSearch> {
        if needle.is_empty() {
            self.search = None;
            return Some(SeqSearch::default());
        }
        let base = self.seq_base();
        let search = self.search.get_or_insert_with(|| TerminalSearch {
            native: Search::new(&self.terminal),
            snapshot: None,
        });
        if !search.snapshot.as_ref().is_some_and(|snapshot| {
            snapshot.needle == needle && snapshot.case_sensitive == case_sensitive
        }) {
            search.snapshot = None;
            let result = search
                .native
                .run_sorted(&mut self.terminal, needle, case_sensitive)?;
            search.snapshot = Some(SearchSnapshot {
                needle: needle.to_owned(),
                case_sensitive,
                result,
            });
        }
        let result = &search.snapshot.as_ref()?.result;
        Some(SeqSearch {
            total: result.total,
            matches: result
                .matches
                .iter()
                .skip(start)
                .take(limit)
                .map(|selected| {
                    let point = |at: ScreenPoint| SeqPoint {
                        row: base + u64::from(at.y),
                        col: at.x,
                    };
                    SeqSelection {
                        start: point(selected.start),
                        end: point(selected.end),
                        rectangle: false,
                    }
                })
                .collect(),
        })
    }

    /// 打开附加内容（SIGO-193）：屏幕与历史帧带链接区段，收 kitty 图片并出放置 / 图片帧，OSC 52 出剪贴板帧，
    /// kitty 查询的应答可经 [`Differ::take_replies`] 取出交给 core。
    pub fn enable_extras(&mut self) {
        self.extras = true;
        self.terminal.enable_images(IMAGE_STORAGE);
    }

    /// 渲染端的格子像素变了（字号、缩放）：kitty 图片按它换算，下一批重算放置。
    pub fn set_cell(&mut self, width: u32, height: u32) {
        if (width, height) == self.cell {
            return;
        }
        self.cell = (width, height);
        self.terminal
            .resize_with_cell(self.cols, self.rows, width, height);
    }

    /// 取走 kitty 图片应答（`ESC _ G … ESC \`），交给 core 转给程序；终端的其他应答丢弃（core 自己回过了）。
    /// 没开附加内容时恒为空。
    pub fn take_replies(&mut self) -> Vec<u8> {
        let replies = self.terminal.take_replies();
        if !self.extras {
            return Vec::new();
        }
        kitty_replies(&replies)
    }

    /// 丢掉还没送出的剪贴板写入（窗格隐藏时程序写的剪贴板不执行）。
    pub fn drop_clipboard(&mut self) {
        self.terminal.take_clipboard();
    }

    /// 按终端此刻的模式（应用光标、kitty 键盘协议等）把一次按键编码成写给程序的字节（SIGO-186）。
    pub fn encode_key(&mut self, input: &KeyInput) -> Vec<u8> {
        self.keys.encode(&self.terminal, input)
    }

    pub fn legacy_editing_available(&self) -> bool {
        self.terminal.kitty_keyboard_flags() == Some(0)
    }

    /// 按终端此刻的鼠标上报模式与格式编码一次鼠标事件；程序没开上报时为空（SIGO-186）。
    pub fn encode_mouse(&mut self, input: &MouseInput) -> Vec<u8> {
        self.mouse.encode(&self.terminal, input)
    }

    /// 喂 core 发来的 VT 字节（首画、程序输出、重画）。
    pub fn write(&mut self, bytes: &[u8]) {
        self.terminal.write(bytes);
        if !bytes.is_empty() {
            self.invalidate_search_snapshot();
        }
    }

    fn invalidate_search_snapshot(&mut self) {
        self.search_revision = self.search_revision.wrapping_add(1);
        if let Some(search) = &mut self.search {
            search.snapshot = None;
        }
    }

    pub fn bracketed_paste(&self) -> bool {
        self.terminal.dec_mode(2004)
    }

    /// core 的网格变了：先改尺寸，之后的重画按新尺寸解析；下一帧发尺寸帧加整屏快照，历史重来（重排过）。
    pub fn resize(&mut self, cols: u16, rows: u16) -> bool {
        let (cols, rows) = (cols.max(1), rows.max(1));
        if (cols, rows) == (self.cols, self.rows) {
            return false;
        }
        self.terminal.resize(cols, rows);
        self.invalidate_search_snapshot();
        self.cols = cols;
        self.rows = rows;
        self.snapshot = true;
        self.size_changed = true;
        self.scrollback.reset = true;
        true
    }

    /// 下一批发整屏快照与历史重来（恢复订阅、core 重画、渲染端要求重同步）。
    pub fn request_snapshot(&mut self) {
        self.invalidate_search_snapshot();
        self.snapshot = true;
        self.scrollback.reset = true;
        self.sent_images.clear();
        self.placements = None;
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

    pub fn holding_empty_resize(&self) -> bool {
        self.holding_empty_resize
    }

    fn has_content(&mut self, capture: &Capture, placements: &[Placement]) -> bool {
        self.row_backgrounds
            .resize(usize::from(capture.rows), Some(Color::Default));
        for (row, cells) in &capture.lines {
            let background = cells.first().map_or(Color::Default, |cell| cell.bg);
            self.row_backgrounds[usize::from(*row)] = cells
                .iter()
                .all(|cell| {
                    cell.bg == background
                        && cell.text.trim().is_empty()
                        && cell.attrs & (attr::INVERSE | attr::UNDERLINE | attr::STRIKETHROUGH) == 0
                })
                .then_some(background);
        }
        !placements.is_empty()
            || self.row_backgrounds.first().is_some_and(|background| {
                background.is_none() || self.row_backgrounds.iter().any(|row| row != background)
            })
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
        if let Some(flags) = self.terminal.kitty_keyboard_flags() {
            modes |= KITTY_KEYBOARD_KNOWN | (u32::from(flags) << KITTY_KEYBOARD_SHIFT);
        }
        modes
    }

    /// 取出自上次以来的帧，快照同步先交付尺寸、完整屏幕及图片，再送历史；平时的历史追加仍先于对应屏幕增量。
    /// 都可能没有。同步输出期间返回空（暂停太久时先强制放开）。
    pub fn frames(&mut self, preserve_during_resize: bool) -> Vec<Vec<u8>> {
        self.frames_with_search_change(preserve_during_resize, false)
            .0
    }

    /// 同时报告本批是否改变可搜索内容或坐标。纯标题、光标与输入模式仍照常出帧。
    pub(crate) fn frames_with_search_change(
        &mut self,
        preserve_during_resize: bool,
        track_search: bool,
    ) -> (Vec<Vec<u8>>, bool) {
        if let Some(started) = self.terminal.hold_started()
            && started.elapsed() >= MAX_HOLD
        {
            self.terminal.release_hold();
        }
        if self.terminal.held() {
            return (Vec::new(), false);
        }
        let mut snapshot = self.snapshot;
        // 保留过空白帧时，VT 已清掉脏标记；重新读整屏才能补齐渲染端尚未看到的行。
        let mut capture = self.terminal.capture(snapshot || self.holding_empty_resize);
        let placements = if self.extras {
            self.terminal.images().placements
        } else {
            Vec::new()
        };
        let has_content = self.has_content(&capture, &placements);
        self.holding_empty_resize =
            preserve_during_resize && self.published_content && !has_content;
        if self.holding_empty_resize {
            return (Vec::new(), false);
        }
        self.published_content = has_content;
        let mut frames = Vec::new();
        let mut search_changed = self.size_changed || self.snapshot;
        if self.size_changed {
            frames.push(encode_size(self.cols, self.rows));
            self.size_changed = false;
        }
        self.snapshot = false;
        let modes = self.modes();
        let alternate_changed = (modes ^ self.modes) & ALTERNATE_SCREEN_BIT != 0;
        if track_search {
            let cells_changed = self.update_search_rows(capture.rows, &capture.lines);
            let wraps = self.terminal.search_row_wraps(capture.rows);
            let wraps_changed = wraps.is_none() || self.search_wraps != wraps;
            self.search_wraps = wraps;
            if wraps_changed && !cells_changed && !snapshot && !alternate_changed {
                // 软换行变了但格子没变。用快照通知旧坐标失效，沿既有帧和 marker 次序生效。
                snapshot = true;
                capture = self.terminal.capture(true);
            }
            search_changed |= cells_changed || wraps_changed || alternate_changed;
        }
        let primary = !self.terminal.alternate_screen();
        if primary
            && !snapshot
            && let Some(frame) = self.history_frame()
        {
            frames.push(frame);
            search_changed = true;
        }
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
                links: self.extras,
            }));
        }
        if self.extras {
            // 整屏快照之后总以完整放置帧结束图片组，空放置也显式确认。
            if snapshot {
                self.placements = None;
            }
            self.image_frames(placements, &mut frames);
            for write in self.terminal.take_clipboard() {
                let target = match write.target {
                    ClipboardTarget::Standard => 0,
                    ClipboardTarget::Selection => 1,
                    ClipboardTarget::Primary => 2,
                };
                frames.push(encode_clipboard(self.cols, self.rows, target, &write.text));
            }
        }
        self.cursor = Some(capture.cursor);
        self.modes = modes;
        self.title = title;
        if primary
            && snapshot
            && let Some(frame) = self.history_frame()
        {
            frames.push(frame);
        }
        if primary && let Some(frame) = self.page_frame() {
            frames.push(frame);
        }
        (frames, search_changed)
    }

    fn update_search_rows(&mut self, rows: u16, lines: &[(u16, Vec<Cell>)]) -> bool {
        self.search_rows.resize_with(usize::from(rows), Vec::new);
        let mut changed = false;
        for (y, cells) in lines {
            let previous = &mut self.search_rows[usize::from(*y)];
            if cells.len() == previous.len()
                && cells
                    .iter()
                    .zip(previous.iter())
                    .all(|(cell, (width, text))| cell.width == *width && cell.text == *text)
            {
                continue;
            }
            changed = true;
            previous.clear();
            previous.extend(cells.iter().map(|cell| (cell.width, cell.text.clone())));
        }
        changed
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
            links: self.extras,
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
            links: self.extras,
        })
    }

    /// 放置变了（传图、删图、滚动、换格子像素）时：先发渲染端还没有的图片，再发整份放置。
    fn image_frames(&mut self, placements: Vec<Placement>, frames: &mut Vec<Vec<u8>>) {
        let current = (self.cell, placements);
        if self.placements.as_ref() == Some(&current) {
            return;
        }
        let (cell, placements) = current;
        for placement in &placements {
            let sent = self.sent_images.get(&placement.image).copied();
            let Some(image) = self.terminal.image(placement.image) else {
                continue;
            };
            if sent == Some(image.generation) {
                continue;
            }
            let (size, rgba) = shrink(image.width, image.height, &image.rgba);
            frames.push(encode_image(
                self.cols,
                self.rows,
                image.id,
                size,
                (image.width, image.height),
                &rgba,
            ));
            self.sent_images.insert(image.id, image.generation);
        }
        // 放置不再引用的图片忘掉：之后同 id 重新出现时重发。
        self.sent_images
            .retain(|id, _| placements.iter().any(|placement| placement.image == *id));
        frames.push(encode_placements(self.cols, self.rows, cell, &placements));
        self.placements = Some((cell, placements));
    }
}

/// 像素超过 [`MAX_IMAGE_FRAME_BYTES`] 时按整数步长抽样缩小；返回帧里的尺寸与像素。
fn shrink(width: u32, height: u32, rgba: &[u8]) -> ((u32, u32), Vec<u8>) {
    if rgba.len() <= MAX_IMAGE_FRAME_BYTES {
        return ((width, height), rgba.to_vec());
    }
    let ratio = rgba.len() as f64 / MAX_IMAGE_FRAME_BYTES as f64;
    let step = ratio.sqrt().ceil().max(2.0) as usize;
    let (w, h) = (width as usize, height as usize);
    let (out_w, out_h) = (w.div_ceil(step), h.div_ceil(step));
    let mut out = Vec::with_capacity(out_w * out_h * 4);
    for y in (0..h).step_by(step) {
        for x in (0..w).step_by(step) {
            let at = (y * w + x) * 4;
            out.extend_from_slice(&rgba[at..at + 4]);
        }
    }
    ((out_w as u32, out_h as u32), out)
}

/// 从终端的应答字节里挑出 kitty 图片应答（`ESC _ G … ESC \\`）。
fn kitty_replies(replies: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(offset) = replies[at..].windows(3).position(|w| w == b"\x1b_G") {
        let start = at + offset;
        let Some(end) = replies[start..].windows(2).position(|w| w == b"\x1b\\") else {
            break;
        };
        out.extend_from_slice(&replies[start..start + end + 2]);
        at = start + end + 2;
    }
    out
}

#[cfg(test)]
#[path = "differ_tests.rs"]
mod tests;
