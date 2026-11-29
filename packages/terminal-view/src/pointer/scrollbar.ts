// 滚动条几何：与 ghostty-web CanvasRenderer.renderScrollbar 画出来的位置一致
// （距右边 4px、宽 8px，上下各留 4px，滑块最短 20px），命中检测和拖动都按这套尺寸算。

const BAR_WIDTH = 8;
const RIGHT_MARGIN = 4;
const PADDING = 4;
const MIN_THUMB = 20;
/** 命中区比画出来的竖条左右各宽一点，好抓。 */
const HIT_SLOP = 3;

export interface ScrollbarGeometry {
  /** 画出来的竖条左边。 */
  readonly barLeft: number;
  readonly hitLeft: number;
  readonly trackTop: number;
  readonly trackHeight: number;
  readonly thumbTop: number;
  readonly thumbHeight: number;
  readonly scrollback: number;
}

/** 尺寸都是 canvas 内的 CSS 像素。 */
export function scrollbarGeometry(
  width: number,
  height: number,
  rows: number,
  scrollback: number,
  offset: number,
): ScrollbarGeometry {
  const trackHeight = height - PADDING * 2;
  const thumbHeight = Math.max(MIN_THUMB, (rows / (scrollback + rows)) * trackHeight);
  const ratio = scrollback === 0 ? 0 : offset / scrollback;
  return {
    barLeft: width - BAR_WIDTH - RIGHT_MARGIN,
    hitLeft: width - BAR_WIDTH - RIGHT_MARGIN - HIT_SLOP,
    trackTop: PADDING,
    trackHeight,
    thumbTop: PADDING + (trackHeight - thumbHeight) * (1 - ratio),
    thumbHeight,
    scrollback,
  };
}

export function onThumb(geometry: ScrollbarGeometry, y: number): boolean {
  return y >= geometry.thumbTop && y <= geometry.thumbTop + geometry.thumbHeight;
}

/** 点在轨道上（滑块外）：让滑块中心落到点击处。 */
export function offsetForTrackClick(geometry: ScrollbarGeometry, y: number): number {
  const travel = geometry.trackHeight - geometry.thumbHeight;
  if (travel <= 0) return 0;
  const thumbTop = y - geometry.thumbHeight / 2 - geometry.trackTop;
  return Math.round((1 - thumbTop / travel) * geometry.scrollback);
}

/** 拖动：滑块向上移动 dy 像素（dy 为负）对应回看更多。 */
export function offsetForDrag(
  geometry: ScrollbarGeometry,
  startOffset: number,
  dy: number,
): number {
  const travel = geometry.trackHeight - geometry.thumbHeight;
  if (travel <= 0) return startOffset;
  return startOffset + Math.round((-dy / travel) * geometry.scrollback);
}
