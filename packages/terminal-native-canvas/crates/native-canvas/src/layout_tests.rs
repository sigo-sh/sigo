use super::*;

const PANE: CssRect = CssRect {
    x: 10.0,
    y: 20.0,
    width: 100.0,
    height: 50.0,
};

#[test]
fn unflipped_parent_measures_from_the_bottom() {
    assert_eq!(
        view_frame(PANE, 800.0, false, 1.0),
        ViewFrame {
            x: 10.0,
            y: 730.0,
            width: 100.0,
            height: 50.0
        }
    );
}

#[test]
fn flipped_parent_keeps_the_top_left_origin() {
    assert_eq!(
        view_frame(PANE, 800.0, true, 1.0),
        ViewFrame {
            x: 10.0,
            y: 20.0,
            width: 100.0,
            height: 50.0
        }
    );
}

#[test]
fn page_zoom_scales_css_pixels_to_points() {
    assert_eq!(
        view_frame(PANE, 800.0, false, 2.0),
        ViewFrame {
            x: 20.0,
            y: 660.0,
            width: 200.0,
            height: 100.0
        }
    );
}

#[test]
fn grid_fits_whole_cells_inside_the_pane() {
    assert_eq!(fit_grid(100.0, 50.0, 9.0, 17.0), (11, 2));
    assert_eq!(fit_grid(1.0, 1.0, 9.0, 17.0), (1, 1));
}
