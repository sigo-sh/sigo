//! kitty 图片（SIGO-193）：读 libghostty-vt 存下的图片与放置，供 Host 发图片帧。
//!
//! 打开存储（[`Terminal::enable_images`]）后终端按 kitty 协议收图、放置、删除，并对查询产生应答（经 WRITE_PTY，
//! 见 effects.rs）。这里只读：当前屏幕上可见的放置（视口坐标，行可为负 = 顶部滚出一部分）与按 id 取像素。
//! 像素一律给 8 位 RGBA（RGB、灰度在这里展开），渲染端不必再分格式。

use std::ptr;

use crate::Terminal;
use crate::ffi as base;

/// 一处放置：图片画在视口第 `row` 行第 `col` 列起（各自再偏移 `x_offset`/`y_offset` 像素），渲染成
/// `width`×`height` 像素（Host 的格子像素口径），取图片的源矩形 `source_*`。`z` < 0 在文字下方。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Placement {
    pub image: u32,
    pub placement: u32,
    pub col: i32,
    pub row: i32,
    pub x_offset: u32,
    pub y_offset: u32,
    pub width: u32,
    pub height: u32,
    pub source_x: u32,
    pub source_y: u32,
    pub source_width: u32,
    pub source_height: u32,
    pub z: i32,
}

/// 当前屏幕的放置，以及存储的变更戳（放置、传图、删除都会变；滚动不变）。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Images {
    pub generation: u64,
    pub placements: Vec<Placement>,
}

/// 一张图片的像素（RGBA）。`generation` 每次传图（含同 id 重传）都变。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Image {
    pub id: u32,
    pub generation: u64,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

impl Terminal {
    /// 打开 kitty 图片协议，存储上限 `limit` 字节（0 = 关闭并删掉全部图片）。只收直接传输的图片：
    /// 文件、临时文件、共享内存三种介质都关着（程序与 Host 未必在同一台机器上，也不该让程序读 Host 的文件）。
    pub fn enable_images(&mut self, limit: u64) {
        let off = false;
        // SAFETY: `raw` 有效；选项值的类型按 terminal.h（uint64_t* / bool* / NULL）。
        unsafe {
            ffi::ghostty_terminal_set(
                self.raw,
                ffi::OPT_KITTY_IMAGE_STORAGE_LIMIT,
                (&raw const limit).cast(),
            );
            ffi::ghostty_terminal_set(
                self.raw,
                ffi::OPT_KITTY_MEDIUM_FILE,
                (&raw const off).cast(),
            );
            ffi::ghostty_terminal_set(self.raw, ffi::OPT_KITTY_MEDIUM_TEMP_FILE, ptr::null());
            ffi::ghostty_terminal_set(
                self.raw,
                ffi::OPT_KITTY_MEDIUM_SHARED_MEM,
                (&raw const off).cast(),
            );
        }
    }

    fn graphics(&self) -> Option<ffi::Graphics> {
        let mut graphics: ffi::Graphics = ptr::null_mut();
        // SAFETY: `raw` 有效；出参是借出的句柄，下次改动终端前有效。
        let rc = unsafe {
            base::ghostty_terminal_get(
                self.raw,
                ffi::TERMINAL_DATA_KITTY_GRAPHICS,
                (&raw mut graphics).cast(),
            )
        };
        (rc == base::SUCCESS && !graphics.is_null()).then_some(graphics)
    }

    /// 当前屏幕上（至少部分）可见的放置。虚拟放置（Unicode 占位符）不给。
    pub fn images(&self) -> Images {
        let Some(graphics) = self.graphics() else {
            return Images::default();
        };
        let mut images = Images::default();
        let mut iterator: ffi::PlacementIterator = ptr::null_mut();
        // SAFETY: 句柄都有效；出参类型按 kitty_graphics.h；迭代器只在本函数内使用并释放，期间不改动终端。
        unsafe {
            ffi::ghostty_kitty_graphics_get(
                graphics,
                ffi::GRAPHICS_DATA_GENERATION,
                (&raw mut images.generation).cast(),
            );
            if ffi::ghostty_kitty_graphics_placement_iterator_new(ptr::null(), &mut iterator)
                != base::SUCCESS
            {
                return images;
            }
            if ffi::ghostty_kitty_graphics_get(
                graphics,
                ffi::GRAPHICS_DATA_PLACEMENT_ITERATOR,
                (&raw mut iterator).cast(),
            ) == base::SUCCESS
            {
                while ffi::ghostty_kitty_graphics_placement_next(iterator) {
                    if let Some(placement) = self.placement(graphics, iterator) {
                        images.placements.push(placement);
                    }
                }
            }
            ffi::ghostty_kitty_graphics_placement_iterator_free(iterator);
        }
        images
    }

    /// # Safety
    /// 迭代器停在一处放置上，终端在此期间不被改动。
    unsafe fn placement(
        &self,
        graphics: ffi::Graphics,
        iterator: ffi::PlacementIterator,
    ) -> Option<Placement> {
        // SAFETY: 由调用方保证；各出参类型按 kitty_graphics.h。
        unsafe {
            let get = |data: i32, out: *mut std::ffi::c_void| {
                ffi::ghostty_kitty_graphics_placement_get(iterator, data, out)
            };
            let mut virtual_placement = false;
            get(
                ffi::PLACEMENT_IS_VIRTUAL,
                (&raw mut virtual_placement).cast(),
            );
            if virtual_placement {
                return None;
            }
            let (mut image, mut id, mut z, mut x_offset, mut y_offset) =
                (0u32, 0u32, 0i32, 0u32, 0u32);
            get(ffi::PLACEMENT_IMAGE_ID, (&raw mut image).cast());
            get(ffi::PLACEMENT_ID, (&raw mut id).cast());
            get(ffi::PLACEMENT_Z, (&raw mut z).cast());
            get(ffi::PLACEMENT_X_OFFSET, (&raw mut x_offset).cast());
            get(ffi::PLACEMENT_Y_OFFSET, (&raw mut y_offset).cast());
            let handle = ffi::ghostty_kitty_graphics_image(graphics, image);
            if handle.is_null() {
                return None;
            }
            let mut info = ffi::RenderInfo {
                size: size_of::<ffi::RenderInfo>(),
                ..Default::default()
            };
            if ffi::ghostty_kitty_graphics_placement_render_info(
                iterator, handle, self.raw, &mut info,
            ) != base::SUCCESS
                || !info.viewport_visible
            {
                return None;
            }
            Some(Placement {
                image,
                placement: id,
                col: info.viewport_col,
                row: info.viewport_row,
                x_offset,
                y_offset,
                width: info.pixel_width,
                height: info.pixel_height,
                source_x: info.source_x,
                source_y: info.source_y,
                source_width: info.source_width,
                source_height: info.source_height,
                z,
            })
        }
    }

    /// 按 id 取一张图片的 RGBA 像素；不存在、还在接收中时为 None。
    pub fn image(&self, id: u32) -> Option<Image> {
        let graphics = self.graphics()?;
        // SAFETY: 句柄有效；出参类型按 kitty_graphics.h；像素指针借出到下次改动终端，这里立刻拷出。
        unsafe {
            let handle = ffi::ghostty_kitty_graphics_image(graphics, id);
            if handle.is_null() {
                return None;
            }
            let get = |data: i32, out: *mut std::ffi::c_void| {
                ffi::ghostty_kitty_graphics_image_get(handle, data, out) == base::SUCCESS
            };
            let (mut width, mut height, mut format) = (0u32, 0u32, 0i32);
            let mut generation = 0u64;
            let mut data: *const u8 = ptr::null();
            let mut len = 0usize;
            if !(get(ffi::IMAGE_WIDTH, (&raw mut width).cast())
                && get(ffi::IMAGE_HEIGHT, (&raw mut height).cast())
                && get(ffi::IMAGE_FORMAT, (&raw mut format).cast())
                && get(ffi::IMAGE_GENERATION, (&raw mut generation).cast())
                && get(ffi::IMAGE_DATA_PTR, (&raw mut data).cast())
                && get(ffi::IMAGE_DATA_LEN, (&raw mut len).cast()))
                || data.is_null()
            {
                return None;
            }
            let bytes = std::slice::from_raw_parts(data, len);
            let rgba: Vec<u8> = match format {
                ffi::FORMAT_RGBA | ffi::FORMAT_PNG => bytes.to_vec(),
                ffi::FORMAT_RGB => bytes
                    .as_chunks::<3>()
                    .0
                    .iter()
                    .flat_map(|p| [p[0], p[1], p[2], 255])
                    .collect(),
                ffi::FORMAT_GRAY_ALPHA => bytes
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .flat_map(|p| [p[0], p[0], p[0], p[1]])
                    .collect(),
                ffi::FORMAT_GRAY => bytes.iter().flat_map(|&g| [g, g, g, 255]).collect(),
                _ => return None,
            };
            (rgba.len() == width as usize * height as usize * 4).then_some(Image {
                id,
                generation,
                width,
                height,
                rgba,
            })
        }
    }
}

mod ffi {
    use std::ffi::c_void;

    use crate::ffi::Terminal;

    pub type Graphics = *mut c_void;
    pub type Image = *mut c_void;
    pub type PlacementIterator = *mut c_void;

    pub const OPT_KITTY_IMAGE_STORAGE_LIMIT: i32 = 15;
    pub const OPT_KITTY_MEDIUM_FILE: i32 = 16;
    pub const OPT_KITTY_MEDIUM_TEMP_FILE: i32 = 17;
    pub const OPT_KITTY_MEDIUM_SHARED_MEM: i32 = 18;
    pub const TERMINAL_DATA_KITTY_GRAPHICS: i32 = 30;
    pub const GRAPHICS_DATA_PLACEMENT_ITERATOR: i32 = 1;
    pub const GRAPHICS_DATA_GENERATION: i32 = 2;
    pub const PLACEMENT_IMAGE_ID: i32 = 1;
    pub const PLACEMENT_ID: i32 = 2;
    pub const PLACEMENT_IS_VIRTUAL: i32 = 3;
    pub const PLACEMENT_X_OFFSET: i32 = 4;
    pub const PLACEMENT_Y_OFFSET: i32 = 5;
    pub const PLACEMENT_Z: i32 = 12;
    pub const IMAGE_WIDTH: i32 = 3;
    pub const IMAGE_HEIGHT: i32 = 4;
    pub const IMAGE_FORMAT: i32 = 5;
    pub const IMAGE_DATA_PTR: i32 = 7;
    pub const IMAGE_DATA_LEN: i32 = 8;
    pub const IMAGE_GENERATION: i32 = 9;
    pub const FORMAT_RGB: i32 = 0;
    pub const FORMAT_RGBA: i32 = 1;
    pub const FORMAT_PNG: i32 = 2;
    pub const FORMAT_GRAY_ALPHA: i32 = 3;
    pub const FORMAT_GRAY: i32 = 4;

    #[repr(C)]
    #[derive(Default)]
    pub struct RenderInfo {
        pub size: usize,
        pub pixel_width: u32,
        pub pixel_height: u32,
        pub grid_cols: u32,
        pub grid_rows: u32,
        pub viewport_col: i32,
        pub viewport_row: i32,
        pub viewport_visible: bool,
        pub source_x: u32,
        pub source_y: u32,
        pub source_width: u32,
        pub source_height: u32,
    }

    unsafe extern "C" {
        pub fn ghostty_terminal_set(t: Terminal, option: i32, value: *const c_void) -> i32;
        pub fn ghostty_kitty_graphics_get(g: Graphics, data: i32, out: *mut c_void) -> i32;
        pub fn ghostty_kitty_graphics_image(g: Graphics, id: u32) -> Image;
        pub fn ghostty_kitty_graphics_image_get(image: Image, data: i32, out: *mut c_void) -> i32;
        pub fn ghostty_kitty_graphics_placement_iterator_new(
            alloc: *const c_void,
            out: *mut PlacementIterator,
        ) -> i32;
        pub fn ghostty_kitty_graphics_placement_iterator_free(iterator: PlacementIterator);
        pub fn ghostty_kitty_graphics_placement_next(iterator: PlacementIterator) -> bool;
        pub fn ghostty_kitty_graphics_placement_get(
            iterator: PlacementIterator,
            data: i32,
            out: *mut c_void,
        ) -> i32;
        pub fn ghostty_kitty_graphics_placement_render_info(
            iterator: PlacementIterator,
            image: Image,
            terminal: Terminal,
            out: *mut RenderInfo,
        ) -> i32;
    }
}
