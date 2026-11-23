import { ORDER_BOOK_PANEL_MIN_HEIGHT } from "@sigla/widgets";

/**
 * 图表行 / 下单区默认高：窗口高 < 900（最小窗口 800）时随窗口收缩，保证账户区首屏可见（稿 `defChartH`）；
 * 拖拽过的记忆高度另走 trade-settings，不经此处。
 */
export function getDefaultPaneHeight(
  viewportHeight: number = typeof window === "undefined" ? 900 : window.innerHeight,
): number {
  if (viewportHeight >= 900) return ORDER_BOOK_PANEL_MIN_HEIGHT;
  return Math.max(400, Math.min(ORDER_BOOK_PANEL_MIN_HEIGHT, viewportHeight - 340));
}
