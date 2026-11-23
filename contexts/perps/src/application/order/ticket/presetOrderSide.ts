/**
 * `presetOrderSide` —— 移动端底部 Buy/Sell bar 预选下单方向。
 *
 * 移动端下单走「底部常驻 Buy/Sell → setDraft({ side }) 预选 → 开 drawer 看 PerpsOrderForm」
 * （ADR-0021）。这是 perps 对 app/trade 装配层发布的最小写入面：只暴露设方向，
 * 不外泄整个下单票 store。预选让 drawer 内 TP/SL 预览按正确方向先算一次；
 * 最终提交仍由 PerpsOrderForm 自带按钮完成。点击回调里直接调，经 `/shell` 给壳。
 */
import type { OrderSide } from "../../../domain/value-objects/orderDraftTypes";
import { dispatchOrderTicket } from "./orderTicketState";

export function presetOrderSide(side: OrderSide): void {
  dispatchOrderTicket({ type: "chooseSide", side }, null);
}
