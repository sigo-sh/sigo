//! OSC 8 超链接的目标（SIGO-193）。
//!
//! render_state 的格子只说「有没有链接」，目标 URI 要按格子坐标经格子引用（grid ref）向终端取。读屏幕与读历史
//! 用的行号都相对当时的视口顶（视口上方为负，见 screen.rs），所以先把视口顶换成整屏坐标，再按整屏坐标取。
//! 只在 render_state 刚从终端更新、终端还没改动时调用（同步输出期间终端已往前走，取到的目标可能对不上，可接受）。

use std::ptr;

use crate::ffi as base;
use crate::screen::Cell;

/// 一个链接目标最多这么长（与 Ghostty 的 OSC 上限同量级）；更长的当没有链接。
const MAX_URI: usize = 8 * 1024;

/// 把 `cells`（视口第 `y` 行，可为负）里标了「有链接」的格子填上目标；取不到的清成 None。
pub(crate) fn resolve(terminal: base::Terminal, y: i32, cells: &mut [Cell]) {
    if !cells.iter().any(|cell| cell.link.is_some()) {
        return;
    }
    let top = viewport_top(terminal);
    for (x, cell) in cells.iter_mut().enumerate() {
        if cell.link.is_none() {
            continue;
        }
        let row = top.and_then(|top| u32::try_from(i64::from(top) + i64::from(y)).ok());
        cell.link = row.and_then(|row| uri_at(terminal, x as u16, row));
    }
}

/// 视口第一行在整屏坐标（含历史）里的行号。
fn viewport_top(terminal: base::Terminal) -> Option<u32> {
    let mut grid = ffi::GridRef {
        size: size_of::<ffi::GridRef>(),
        node: ptr::null_mut(),
        x: 0,
        y: 0,
    };
    let mut at = ffi::PointCoordinate { x: 0, y: 0 };
    // SAFETY: `terminal` 有效；点与出参按 point.h / grid_ref.h 布局，grid ref 只在本函数内、终端不变时使用。
    unsafe {
        if ffi::ghostty_terminal_grid_ref(
            terminal,
            ffi::point(ffi::POINT_VIEWPORT, 0, 0),
            &mut grid,
        ) != base::SUCCESS
            || ffi::ghostty_terminal_point_from_grid_ref(
                terminal,
                &grid,
                ffi::POINT_SCREEN,
                &mut at,
            ) != base::SUCCESS
        {
            return None;
        }
    }
    Some(at.y)
}

fn uri_at(terminal: base::Terminal, x: u16, row: u32) -> Option<String> {
    let mut grid = ffi::GridRef {
        size: size_of::<ffi::GridRef>(),
        node: ptr::null_mut(),
        x: 0,
        y: 0,
    };
    let mut buf = vec![0u8; 256];
    let mut len: usize = 0;
    // SAFETY: 同上；缓冲区指针与长度一致，空间不够时按库报的长度重取一次。
    unsafe {
        if ffi::ghostty_terminal_grid_ref(
            terminal,
            ffi::point(ffi::POINT_SCREEN, x, row),
            &mut grid,
        ) != base::SUCCESS
        {
            return None;
        }
        let mut rc =
            ffi::ghostty_grid_ref_hyperlink_uri(&grid, buf.as_mut_ptr(), buf.len(), &mut len);
        if rc == ffi::OUT_OF_SPACE && len <= MAX_URI {
            buf.resize(len, 0);
            rc = ffi::ghostty_grid_ref_hyperlink_uri(&grid, buf.as_mut_ptr(), buf.len(), &mut len);
        }
        if rc != base::SUCCESS || len == 0 || len > buf.len() {
            return None;
        }
    }
    buf.truncate(len);
    String::from_utf8(buf).ok()
}

mod ffi {
    use std::ffi::c_void;

    use crate::ffi::Terminal;

    pub const POINT_VIEWPORT: i32 = 1;
    pub const POINT_SCREEN: i32 = 2;
    pub const OUT_OF_SPACE: i32 = -3;

    #[repr(C)]
    pub struct GridRef {
        pub size: usize,
        pub node: *mut c_void,
        pub x: u16,
        pub y: u16,
    }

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

    pub fn point(tag: i32, x: u16, y: u32) -> Point {
        Point {
            tag,
            value: PointValue { x, y, padding: 0 },
        }
    }

    unsafe extern "C" {
        pub fn ghostty_terminal_grid_ref(t: Terminal, point: Point, out: *mut GridRef) -> i32;
        pub fn ghostty_terminal_point_from_grid_ref(
            t: Terminal,
            grid: *const GridRef,
            tag: i32,
            out: *mut PointCoordinate,
        ) -> i32;
        pub fn ghostty_grid_ref_hyperlink_uri(
            grid: *const GridRef,
            buf: *mut u8,
            len: usize,
            out_len: *mut usize,
        ) -> i32;
    }
}
