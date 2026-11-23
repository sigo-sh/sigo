// 挂单 Price / Order Value 两格的展示文案单点：挂单卡与 Edit Order 摘要的「原值」必须同一口径，
// 否则改单面上看到的原值会与卡面对不上。数值带 `$` 前缀（照设计稿），Market / — 这类非数值文案不带。
import type { Order, PerpMarket } from "@sigla/perps";
import { formatOfficialQuote } from "@sigla/shared-kernel";

/**
 * 执行价语义只认 `Order.executionPrice`（published language）：触发市价单发布 Market，
 * 触发限价单发布真实 limit。拿 `displayPrice`（图表定位语义）填会让 Stop/Take Limit 的真实限价被 trigger 顶掉。
 */
export function orderPriceText(
  order: Order,
  market: PerpMarket | undefined,
  marketLabel: string,
): string {
  const executionPrice = order.executionPrice;
  if (executionPrice.kind === "market") return marketLabel;
  return market ? `$${market.formatOfficialPriceFormatted(executionPrice.value)}` : "—";
}

/** 整仓 TP/SL 的名义额不可计算（协议零 size 哨兵）→ —；触发市价单同为 Market。 */
export function orderValueText(order: Order, marketLabel: string): string {
  if (order.closesEntirePosition) return "—";
  if (order.executionPrice.kind === "market") return marketLabel;
  return order.orderValue === undefined ? "—" : `$${formatOfficialQuote(order.orderValue)}`;
}
