// 原生 sheet 的度量单点（ADR-0233）。
import { iosMetrics } from "../../../platform/theme/shape.generated";

/** body 底部视觉间距（pt）：原生 `insetAdjustment="automatic"` 已把底安全区计入 sheet 高，这里只留呼吸间距。 */
export const SHEET_CONTENT_BOTTOM_PX = 8;

/**
 * sheet 顶栏高（pt）：上 12 + 按钮位 44 + 下 8。顶栏浮在原生 `header` 槽里（absolute，内容从它底下滚过），
 * body 里原位留同高占位、紧跟顶栏的滚动区伸进它底下——两边靠这一个常量对齐，所以顶栏是定高的。
 */
export const SHEET_HEADER_HEIGHT_PX = 12 + iosMetrics["bar-button"] + 8;

/** content 档 sheet 内列表封顶（屏高比例）：短内容仍按内容收，超出由 `SheetScrollView` 内滚。 */
export function sheetBodyListMaxHeight(windowHeight: number): number {
  return Math.round(windowHeight * 0.7);
}

/**
 * 原生 large 档顶边与状态栏安全区之间的系统留缝上限（pt）。iOS 系统 sheet 的 large detent 不贴到 `topInset`，
 * 背后页面只剩一条不可读的窄边——按「实际可见内容」判，这条缝算盖满。半高档远大于此值。
 */
const NATIVE_SHEET_COVER_SLACK_PX = 24;

/**
 * sheet 是否按实际位置盖满背后页面（ADR-0148）。`position` 是 TrueSheet `onPositionChange` 的屏坐标顶边；
 * 关闭动画一开始顶边下移即解除，背后页面在关闭首帧恢复实时。
 */
export function nativeSheetCoversScreen(position: number, topInset: number): boolean {
  return position <= topInset + NATIVE_SHEET_COVER_SLACK_PX;
}
