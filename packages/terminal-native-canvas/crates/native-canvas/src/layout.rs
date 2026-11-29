//! 网页里的窗格矩形（CSS 像素、左上角原点、相对网页视图）换成原生视图的 frame（点、父视图坐标系）。

/// 网页报来的窗格矩形（CSS 像素）。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CssRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// 父视图坐标系里的 frame（点）。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ViewFrame {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// `zoom` 是网页缩放（CSS 像素 × zoom = 点）；AppKit 默认左下角原点，Electron 的内容视图若是 flipped 则不翻。
pub fn view_frame(rect: CssRect, parent_height: f64, flipped: bool, zoom: f64) -> ViewFrame {
    let (x, top, width, height) = (
        rect.x * zoom,
        rect.y * zoom,
        rect.width * zoom,
        rect.height * zoom,
    );
    ViewFrame {
        x,
        y: if flipped {
            top
        } else {
            parent_height - top - height
        },
        width,
        height,
    }
}

/// 窗格里能放下的整格行列（至少 1×1）。
pub fn fit_grid(width: f64, height: f64, cell_width: f64, cell_height: f64) -> (u16, u16) {
    let fit = |space: f64, cell: f64| (space / cell).floor().clamp(1.0, f64::from(u16::MAX)) as u16;
    (fit(width, cell_width), fit(height, cell_height))
}

#[cfg(test)]
#[path = "layout_tests.rs"]
mod tests;
