// 原生 sheet 的度量单点。
import { iosMetrics } from "../../../platform/theme/shape.generated.ts";

/** body 底部视觉间距（pt）：原生 insetAdjustment 已把底安全区计入 sheet 高，这里只留呼吸间距。 */
export const SHEET_CONTENT_BOTTOM_PX = 8;

/**
 * sheet 顶栏高（pt）：上 12 + 按钮位 44 + 下 8。顶栏浮在原生 header 槽里（absolute，内容从它底下滚过），
 * body 里原位留同高占位、紧跟顶栏的滚动区伸进它底下。
 */
export const SHEET_HEADER_HEIGHT_PX = 12 + iosMetrics["bar-button"] + 8;

/** content 档 sheet 内列表封顶（屏高比例）。 */
export function sheetBodyListMaxHeight(windowHeight: number): number {
  return Math.round(windowHeight * 0.7);
}

/** 原生 large 档顶边与状态栏安全区之间的系统留缝上限（pt）。 */
const NATIVE_SHEET_COVER_SLACK_PX = 24;

/** sheet 是否按实际位置盖满背后页面（position = TrueSheet onPositionChange 的屏坐标顶边）。 */
export function nativeSheetCoversScreen(position: number, topInset: number): boolean {
  return position <= topInset + NATIVE_SHEET_COVER_SLACK_PX;
}
