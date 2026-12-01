//! 选区手势与回看搜索（SIGO-192）：直接用 libghostty-vt 的 selection gesture 与 search，语义与 Ghostty 一致。
//!
//! - 手势：按下 / 拖动 / 松开交给 `GhosttySelectionGesture` 这台状态机，它按时间与距离数连击（单击按格、双击按词、
//!   三击按行，Ctrl/⌘ 三击选命令输出），拖动按 Ghostty 的半格规则扩选，`rectangle` 时出矩形选区。
//! - 搜索：`GhosttySearch` 覆盖活动屏及其历史，默认 ASCII 不分大小写；结果是选区快照。
//!
//! 对外一律用整屏坐标（[`ScreenPoint`]：历史在上、活动区接在后面）。库给的格子引用只在下一次改动终端前有效，
//! 这里拿到就立刻换成坐标，不对外暴露。

use std::cmp::Reverse;
use std::collections::{HashMap, hash_map::Entry};
use std::ffi::c_void;
use std::ptr;

use crate::{Terminal, ffi as base};

/// 整屏坐标：`y` 从最旧的历史行算起（备用屏没有历史，即活动区行号）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ScreenPoint {
    pub x: u16,
    pub y: u32,
}

/// 一段选区（两端都含，起点在前；矩形时是左上与右下两角）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Selected {
    pub start: ScreenPoint,
    pub end: ScreenPoint,
    pub rectangle: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GestureAction {
    Press,
    Drag,
    Release,
}

/// 手势用的显示几何（与位置同一套单位；调用方用「每格整数个单位」免得取整误差）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Geometry {
    pub columns: u32,
    pub cell_width: u32,
    pub screen_height: u32,
}

/// 一次手势事件。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GestureInput {
    pub action: GestureAction,
    /// 指针下的格子（整屏坐标）。
    pub at: ScreenPoint,
    /// 指针在画面上的位置（与 `geometry` 同单位）：拖动的半格判断与连击距离用它。
    pub position: (f64, f64),
    /// 单调时间（纳秒）；没有时只认单击。
    pub time_ns: Option<u64>,
    /// 拖动出矩形选区。
    pub rectangle: bool,
    /// 三击改成选命令输出（Ghostty：Ctrl / ⌘ 按住时）。
    pub output: bool,
    pub geometry: Geometry,
}

/// 两次点击算连击的最长间隔（Ghostty `click-repeat-interval` 取不到系统值时的默认 500ms）。
pub const REPEAT_INTERVAL_NS: u64 = 500_000_000;

/// 一台选区手势状态机（一条订阅一台）。
pub struct SelectionGesture {
    raw: ffi::Gesture,
    press: ffi::Event,
    drag: ffi::Event,
    release: ffi::Event,
}

// SAFETY: 手势与事件只是库分配的内存，没有线程亲和；调用与终端一起由调用方加锁串行化。
unsafe impl Send for SelectionGesture {}

fn new_event(kind: i32) -> ffi::Event {
    let mut event = ptr::null_mut();
    // SAFETY: 空分配器 = 默认分配器；出参可写。
    let rc = unsafe { ffi::ghostty_selection_gesture_event_new(ptr::null(), &mut event, kind) };
    assert_eq!(
        rc,
        base::SUCCESS,
        "ghostty_selection_gesture_event_new 失败：{rc}"
    );
    event
}

impl Default for SelectionGesture {
    fn default() -> Self {
        Self::new()
    }
}

impl SelectionGesture {
    pub fn new() -> SelectionGesture {
        let mut raw = ptr::null_mut();
        // SAFETY: 同上。
        let rc = unsafe { ffi::ghostty_selection_gesture_new(ptr::null(), &mut raw) };
        assert_eq!(
            rc,
            base::SUCCESS,
            "ghostty_selection_gesture_new 失败：{rc}"
        );
        SelectionGesture {
            raw,
            press: new_event(ffi::EVENT_PRESS),
            drag: new_event(ffi::EVENT_DRAG),
            release: new_event(ffi::EVENT_RELEASE),
        }
    }

    /// 当前连击数（0 = 没有进行中的点击）。
    pub fn clicks(&self, terminal: &Terminal) -> u8 {
        let mut count: u8 = 0;
        // SAFETY: 手势与终端有效；出参是 uint8_t。
        unsafe {
            ffi::ghostty_selection_gesture_get(
                self.raw,
                terminal.raw,
                ffi::DATA_CLICK_COUNT,
                (&raw mut count).cast(),
            );
        }
        count
    }

    /// 释放手势持有的跟踪引用（终端还活着时调用，之后手势回到初始状态）。
    pub fn reset(&mut self, terminal: &Terminal) {
        // SAFETY: 手势与终端有效。
        unsafe { ffi::ghostty_selection_gesture_reset(self.raw, terminal.raw) }
    }
}

impl Drop for SelectionGesture {
    fn drop(&mut self) {
        // SAFETY: 都由 new 创建、只在这里释放一次。终端可能已释放，按头文件约定传空终端
        // （跟踪引用随终端的页存储一起释放）。
        unsafe {
            ffi::ghostty_selection_gesture_event_free(self.press);
            ffi::ghostty_selection_gesture_event_free(self.drag);
            ffi::ghostty_selection_gesture_event_free(self.release);
            ffi::ghostty_selection_gesture_free(self.raw, ptr::null_mut());
        }
    }
}

/// 一次搜索的结果：总数与最新的若干个匹配（最新在前）。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SearchResult {
    pub total: usize,
    pub matches: Vec<Selected>,
}

/// 绑定在一个终端上的搜索（换关键词时库内部重来，同一关键词保留已有结果）。
pub struct Search {
    raw: ffi::Search,
}

// SAFETY: 同 SelectionGesture；搜索与终端一起由调用方加锁。
unsafe impl Send for Search {}

impl Search {
    pub fn new(terminal: &Terminal) -> Search {
        let mut raw = ptr::null_mut();
        // SAFETY: 终端有效；出参可写。
        let rc = unsafe { ffi::ghostty_search_new(ptr::null(), &mut raw, terminal.raw) };
        assert_eq!(rc, base::SUCCESS, "ghostty_search_new 失败：{rc}");
        Search { raw }
    }

    /// 按 `needle` 搜到与终端同步，最多返回最新的 `limit` 个匹配；空串清掉搜索。
    pub fn run(&mut self, terminal: &mut Terminal, needle: &str, limit: usize) -> SearchResult {
        self.run_with_case(terminal, needle, false, limit)
            .unwrap_or_default()
    }

    pub fn run_with_case(
        &mut self,
        terminal: &mut Terminal,
        needle: &str,
        case_sensitive: bool,
        limit: usize,
    ) -> Option<SearchResult> {
        let mut result = self.run_sorted(terminal, needle, case_sensitive)?;
        result.matches.truncate(limit);
        Some(result)
    }

    /// 把 Ghostty 各分块的匹配合并为按实际位置从新到旧排列的快照。
    pub fn run_sorted(
        &mut self,
        terminal: &mut Terminal,
        needle: &str,
        case_sensitive: bool,
    ) -> Option<SearchResult> {
        let value = base::GhosttyString {
            ptr: needle.as_ptr(),
            len: needle.len(),
        };
        // SAFETY: 搜索与终端有效，调用方持有终端的独占访问（&mut）；关键词在调用期间有效（库会拷贝）。
        unsafe {
            if needle.is_empty() {
                ffi::ghostty_search_set(self.raw, ffi::SEARCH_OPT_NEEDLE, ptr::null());
                return Some(SearchResult::default());
            }
            let set = if case_sensitive {
                ffi::sigo_ghostty_search_set_case_sensitive_needle_v1(self.raw, &raw const value)
            } else {
                ffi::ghostty_search_set(self.raw, ffi::SEARCH_OPT_NEEDLE, (&raw const value).cast())
            };
            if set != base::SUCCESS || ffi::ghostty_search_run(self.raw) != base::SUCCESS {
                return None;
            }
        }
        let mut total: usize = 0;
        // SAFETY: 出参是 size_t。
        unsafe {
            ffi::ghostty_search_get(
                self.raw,
                ffi::SEARCH_DATA_TOTAL_MATCHES,
                (&raw mut total).cast(),
            );
        }
        let mut matches = search_selections(terminal, &self.read_matches()?)?;
        sort_search_matches(&mut matches);
        Some(SearchResult { total, matches })
    }

    fn read_matches(&self) -> Option<Vec<ffi::Selection>> {
        let mut buffer = ffi::SelectionBuffer {
            ptr: ptr::null_mut(),
            cap: 0,
            len: 0,
        };
        // SAFETY: 先用空缓冲问容量，再按容量取。返回的匹配只在终端未变异时有效。
        unsafe {
            ffi::ghostty_search_get(self.raw, ffi::SEARCH_DATA_MATCHES, (&raw mut buffer).cast());
            let mut storage = vec![ffi::Selection::blank(); buffer.len];
            buffer = ffi::SelectionBuffer {
                ptr: storage.as_mut_ptr(),
                cap: storage.len(),
                len: 0,
            };
            if ffi::ghostty_search_get(self.raw, ffi::SEARCH_DATA_MATCHES, (&raw mut buffer).cast())
                != base::SUCCESS
            {
                return None;
            }
            storage.truncate(buffer.len);
            Some(storage)
        }
    }
}

fn search_selections(terminal: &Terminal, matches: &[ffi::Selection]) -> Option<Vec<Selected>> {
    // 固定 Ghostty 的 pointFromPin 对同一页使用相同的整屏行基准。
    // GridRef 的 node 仅作为这次读取的等值键，转换期间终端不变异。
    let mut page_rows = HashMap::new();
    let mut point_of = |at: &ffi::GridRef| {
        let base = match page_rows.entry(at.node) {
            Entry::Occupied(entry) => *entry.get(),
            Entry::Vacant(entry) => {
                let absolute = terminal.point_of(at)?;
                *entry.insert(i64::from(absolute.y).checked_sub(i64::from(at.y))?)
            }
        };
        Some(ScreenPoint {
            x: at.x,
            y: u32::try_from(base.checked_add(i64::from(at.y))?).ok()?,
        })
    };
    matches
        .iter()
        .map(|selection| {
            if selection.rectangle {
                return None;
            }
            let mut start = point_of(&selection.start)?;
            let mut end = point_of(&selection.end)?;
            if (start.y, start.x) > (end.y, end.x) {
                std::mem::swap(&mut start, &mut end);
            }
            Some(Selected {
                start,
                end,
                rectangle: false,
            })
        })
        .collect()
}

fn sort_search_matches(matches: &mut [Selected]) {
    // 同一起点的重叠字素保留 Ghostty 的相对顺序，每个匹配都占一项。
    matches.sort_by_key(|selected| Reverse((selected.start.y, selected.start.x)));
}

impl Drop for Search {
    fn drop(&mut self) {
        // SAFETY: 由 new 创建、只在这里释放一次；终端先释放时库自己识别（search.h「Lifetime」）。
        unsafe { ffi::ghostty_search_free(self.raw) }
    }
}

fn screen_point(point: ScreenPoint) -> ffi::Point {
    ffi::Point {
        tag: ffi::POINT_SCREEN,
        value: ffi::PointValue {
            x: point.x,
            y: point.y,
            padding: 0,
        },
    }
}

impl Terminal {
    /// 活动区每一行的软换行标记。用当前 terminal 的行，render_state 允许非视觉元数据滞后。
    pub fn search_row_wraps(&self, rows: u16) -> Option<Vec<bool>> {
        (0..rows)
            .map(|y| {
                let grid = self.grid_ref_at(ffi::Point {
                    tag: ffi::POINT_ACTIVE,
                    value: ffi::PointValue {
                        x: 0,
                        y: u32::from(y),
                        padding: 0,
                    },
                })?;
                let mut row = 0u64;
                let mut wrap = false;
                // SAFETY: 引用刚从同一终端获取；行值与 bool 出参按 grid_ref.h 和 screen.h 布局。
                unsafe {
                    (ffi::ghostty_grid_ref_row(&raw const grid, &raw mut row) == base::SUCCESS
                        && ffi::ghostty_row_get(row, ffi::ROW_WRAP, (&raw mut wrap).cast())
                            == base::SUCCESS)
                        .then_some(wrap)
                }
            })
            .collect()
    }

    /// 整屏坐标处的格子引用；坐标越界时为 None。
    fn grid_ref(&self, point: ScreenPoint) -> Option<ffi::GridRef> {
        self.grid_ref_at(screen_point(point))
    }

    fn grid_ref_at(&self, point: ffi::Point) -> Option<ffi::GridRef> {
        let mut out = ffi::GridRef::blank();
        // SAFETY: 终端有效；出参按头文件布局并带 size。
        let rc = unsafe { ffi::ghostty_terminal_grid_ref(self.raw, point, &mut out) };
        (rc == base::SUCCESS).then_some(out)
    }

    fn point_of(&self, grid_ref: &ffi::GridRef) -> Option<ScreenPoint> {
        let mut at = ffi::PointCoordinate { x: 0, y: 0 };
        // SAFETY: 引用刚由同一终端产生，期间没有改动终端。
        let rc = unsafe {
            ffi::ghostty_terminal_point_from_grid_ref(
                self.raw,
                grid_ref,
                ffi::POINT_SCREEN,
                &mut at,
            )
        };
        (rc == base::SUCCESS).then_some(ScreenPoint { x: at.x, y: at.y })
    }

    /// 库的选区快照 → 起点在前的整屏坐标。
    fn selected(&self, selection: &ffi::Selection) -> Option<Selected> {
        let mut ordered = ffi::Selection::blank();
        // SAFETY: 快照刚由同一终端产生；出参带 size。
        let rc = unsafe {
            ffi::ghostty_terminal_selection_ordered(
                self.raw,
                selection,
                ffi::ORDER_FORWARD,
                &mut ordered,
            )
        };
        let ordered = if rc == base::SUCCESS {
            ordered
        } else {
            *selection
        };
        Some(Selected {
            start: self.point_of(&ordered.start)?,
            end: self.point_of(&ordered.end)?,
            rectangle: ordered.rectangle,
        })
    }

    fn snapshot(&self, selected: &Selected) -> Option<ffi::Selection> {
        Some(ffi::Selection {
            size: size_of::<ffi::Selection>(),
            start: self.grid_ref(selected.start)?,
            end: self.grid_ref(selected.end)?,
            rectangle: selected.rectangle,
        })
    }

    /// 应用一次手势事件，返回此刻的选区（松开、单击按下等不产生选区时为 None）。
    pub fn gesture(
        &mut self,
        gesture: &mut SelectionGesture,
        input: &GestureInput,
    ) -> Option<Selected> {
        let event = match input.action {
            GestureAction::Press => gesture.press,
            GestureAction::Drag => gesture.drag,
            GestureAction::Release => gesture.release,
        };
        let at = self.grid_ref(input.at);
        let position = ffi::SurfacePosition {
            x: input.position.0,
            y: input.position.1,
        };
        let geometry = ffi::Geometry {
            columns: input.geometry.columns.max(1),
            cell_width: input.geometry.cell_width.max(1),
            padding_left: 0,
            screen_height: input.geometry.screen_height.max(1),
        };
        let behaviors = ffi::Behaviors {
            single: ffi::BEHAVIOR_CELL,
            double: ffi::BEHAVIOR_WORD,
            triple: if input.output {
                ffi::BEHAVIOR_OUTPUT
            } else {
                ffi::BEHAVIOR_LINE
            },
        };
        let distance = f64::from(geometry.cell_width);
        let interval = REPEAT_INTERVAL_NS;
        let set = |option: i32, value: *const c_void| {
            // SAFETY: 事件有效；值指针在本次调用期间有效、类型与选项约定一致（selection.h）。
            unsafe { ffi::ghostty_selection_gesture_event_set(event, option, value) };
        };
        match input.action {
            GestureAction::Press => {
                let at = at?;
                set(ffi::OPT_REF, (&raw const at).cast());
                set(ffi::OPT_POSITION, (&raw const position).cast());
                set(ffi::OPT_REPEAT_DISTANCE, (&raw const distance).cast());
                match input.time_ns {
                    Some(time) => set(ffi::OPT_TIME_NS, (&raw const time).cast()),
                    None => set(ffi::OPT_TIME_NS, ptr::null()),
                }
                set(ffi::OPT_REPEAT_INTERVAL_NS, (&raw const interval).cast());
                set(ffi::OPT_BEHAVIORS, (&raw const behaviors).cast());
            }
            GestureAction::Drag => {
                let at = at?;
                set(ffi::OPT_REF, (&raw const at).cast());
                set(ffi::OPT_POSITION, (&raw const position).cast());
                set(ffi::OPT_RECTANGLE, (&raw const input.rectangle).cast());
                set(ffi::OPT_GEOMETRY, (&raw const geometry).cast());
            }
            GestureAction::Release => match &at {
                Some(at) => set(ffi::OPT_REF, (at as *const ffi::GridRef).cast()),
                None => set(ffi::OPT_REF, ptr::null()),
            },
        }
        let mut out = ffi::Selection::blank();
        // SAFETY: 手势、终端、事件有效，调用方独占终端（&mut）；出参带 size。
        let rc =
            unsafe { ffi::ghostty_selection_gesture_event(gesture.raw, self.raw, event, &mut out) };
        if rc != base::SUCCESS {
            return None;
        }
        self.selected(&out)
    }

    /// 选区的文字：按 Ghostty 复制的写法（纯文本、软换行接回、去行尾空白）。坐标越界时为 None。
    pub fn selection_text(&self, selected: &Selected) -> Option<String> {
        let selection = self.snapshot(selected)?;
        let options = ffi::SelectionFormatOptions {
            size: size_of::<ffi::SelectionFormatOptions>(),
            emit: base::FORMAT_PLAIN,
            unwrap: true,
            trim: true,
            selection: &raw const selection,
        };
        let mut out = ptr::null_mut();
        let mut len = 0;
        // SAFETY: 终端有效；快照刚产生；输出由库用默认分配器分配，用同一分配器释放。
        unsafe {
            let rc = ffi::ghostty_terminal_selection_format_alloc(
                self.raw,
                ptr::null(),
                options,
                &mut out,
                &mut len,
            );
            if rc != base::SUCCESS {
                return None;
            }
            if out.is_null() {
                return Some(String::new());
            }
            let text = String::from_utf8_lossy(std::slice::from_raw_parts(out, len)).into_owned();
            base::ghostty_free(ptr::null(), out, len);
            Some(text)
        }
    }
}

mod ffi {
    use std::ffi::c_void;
    use std::ptr;

    use crate::ffi::Terminal;

    pub type Gesture = *mut c_void;
    pub type Event = *mut c_void;
    pub type Search = *mut c_void;

    pub const POINT_ACTIVE: i32 = 0;
    pub const POINT_SCREEN: i32 = 2;
    pub const ROW_WRAP: i32 = 1;
    pub const EVENT_PRESS: i32 = 0;
    pub const EVENT_RELEASE: i32 = 1;
    pub const EVENT_DRAG: i32 = 2;
    pub const OPT_REF: i32 = 0;
    pub const OPT_POSITION: i32 = 1;
    pub const OPT_REPEAT_DISTANCE: i32 = 2;
    pub const OPT_TIME_NS: i32 = 3;
    pub const OPT_REPEAT_INTERVAL_NS: i32 = 4;
    pub const OPT_BEHAVIORS: i32 = 6;
    pub const OPT_RECTANGLE: i32 = 7;
    pub const OPT_GEOMETRY: i32 = 8;
    pub const DATA_CLICK_COUNT: i32 = 0;
    pub const BEHAVIOR_CELL: i32 = 0;
    pub const BEHAVIOR_WORD: i32 = 1;
    pub const BEHAVIOR_LINE: i32 = 2;
    pub const BEHAVIOR_OUTPUT: i32 = 3;
    pub const ORDER_FORWARD: i32 = 0;
    pub const SEARCH_OPT_NEEDLE: i32 = 0;
    pub const SEARCH_DATA_TOTAL_MATCHES: i32 = 2;
    pub const SEARCH_DATA_MATCHES: i32 = 5;

    #[repr(C)]
    pub struct PointCoordinate {
        pub x: u16,
        pub y: u32,
    }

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

    /// GhosttyGridRef（带 size 的结构体）。
    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct GridRef {
        pub size: usize,
        pub node: *mut c_void,
        pub x: u16,
        pub y: u16,
    }

    impl GridRef {
        pub fn blank() -> GridRef {
            GridRef {
                size: size_of::<GridRef>(),
                node: ptr::null_mut(),
                x: 0,
                y: 0,
            }
        }
    }

    /// GhosttySelection（带 size 的结构体）。
    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct Selection {
        pub size: usize,
        pub start: GridRef,
        pub end: GridRef,
        pub rectangle: bool,
    }

    impl Selection {
        pub fn blank() -> Selection {
            Selection {
                size: size_of::<Selection>(),
                start: GridRef::blank(),
                end: GridRef::blank(),
                rectangle: false,
            }
        }
    }

    #[repr(C)]
    pub struct SelectionBuffer {
        pub ptr: *mut Selection,
        pub cap: usize,
        pub len: usize,
    }

    #[repr(C)]
    pub struct Behaviors {
        pub single: i32,
        pub double: i32,
        pub triple: i32,
    }

    #[repr(C)]
    pub struct Geometry {
        pub columns: u32,
        pub cell_width: u32,
        pub padding_left: u32,
        pub screen_height: u32,
    }

    #[repr(C)]
    pub struct SurfacePosition {
        pub x: f64,
        pub y: f64,
    }

    #[repr(C)]
    pub struct SelectionFormatOptions {
        pub size: usize,
        pub emit: i32,
        pub unwrap: bool,
        pub trim: bool,
        pub selection: *const Selection,
    }

    unsafe extern "C" {
        pub fn ghostty_terminal_grid_ref(t: Terminal, point: Point, out: *mut GridRef) -> i32;
        pub fn ghostty_grid_ref_row(grid_ref: *const GridRef, out: *mut u64) -> i32;
        pub fn ghostty_row_get(row: u64, data: i32, out: *mut c_void) -> i32;
        pub fn ghostty_terminal_point_from_grid_ref(
            t: Terminal,
            grid_ref: *const GridRef,
            tag: i32,
            out: *mut PointCoordinate,
        ) -> i32;
        pub fn ghostty_terminal_selection_ordered(
            t: Terminal,
            selection: *const Selection,
            desired: i32,
            out: *mut Selection,
        ) -> i32;
        pub fn ghostty_terminal_selection_format_alloc(
            t: Terminal,
            alloc: *const c_void,
            options: SelectionFormatOptions,
            out: *mut *mut u8,
            len: *mut usize,
        ) -> i32;
        pub fn ghostty_selection_gesture_new(alloc: *const c_void, out: *mut Gesture) -> i32;
        pub fn ghostty_selection_gesture_free(gesture: Gesture, t: Terminal);
        pub fn ghostty_selection_gesture_reset(gesture: Gesture, t: Terminal);
        pub fn ghostty_selection_gesture_get(
            gesture: Gesture,
            t: Terminal,
            data: i32,
            out: *mut c_void,
        ) -> i32;
        pub fn ghostty_selection_gesture_event_new(
            alloc: *const c_void,
            out: *mut Event,
            kind: i32,
        ) -> i32;
        pub fn ghostty_selection_gesture_event_free(event: Event);
        pub fn ghostty_selection_gesture_event_set(
            event: Event,
            option: i32,
            value: *const c_void,
        ) -> i32;
        pub fn ghostty_selection_gesture_event(
            gesture: Gesture,
            t: Terminal,
            event: Event,
            out: *mut Selection,
        ) -> i32;
        pub fn ghostty_search_new(alloc: *const c_void, out: *mut Search, t: Terminal) -> i32;
        pub fn ghostty_search_free(search: Search);
        pub fn ghostty_search_run(search: Search) -> i32;
        pub fn ghostty_search_set(search: Search, option: i32, value: *const c_void) -> i32;
        pub fn sigo_ghostty_search_set_case_sensitive_needle_v1(
            search: Search,
            value: *const crate::ffi::GhosttyString,
        ) -> i32;
        pub fn ghostty_search_get(search: Search, data: i32, out: *mut c_void) -> i32;
    }
}

#[cfg(test)]
#[path = "select_tests.rs"]
mod tests;
