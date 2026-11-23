/**
 * `presetSpotOrderSide` —— 原生壳 chart 屏底部 Buy/Sell bar 预选下单方向（parallel to
 * perps `presetOrderSide`）。只暴露设方向这一个写入面，不外泄整个 spot ticket store；
 * 最终提交仍由 `SpotOrderForm` 自带按钮完成。点击回调里直接调，经 `/shell` 给壳。
 */
import { dispatchSpotOrderTicket } from "./spotOrderTicketState";

export function presetSpotOrderSide(side: "buy" | "sell"): void {
  dispatchSpotOrderTicket({ type: "chooseSide", side }, null);
}
