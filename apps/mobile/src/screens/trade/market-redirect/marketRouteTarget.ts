// `market/[...coin]` 路由参数 → 交易定位串分类（ADR-0180）。屏本体按它派发，根 Stack 也按它定转场：
// perp / spot 是瞬时 replace 进 Trade 的中转（不做转场），outcome 是 push 出来的详情页（要滑入 + 侧滑返回）。
import { classifyTradeLocator, type TradeLocator } from "@sigla/shared-kernel";

export function marketRouteTarget(coin: unknown): TradeLocator {
  const raw = Array.isArray(coin) ? coin.join("/") : typeof coin === "string" ? coin : "";
  return classifyTradeLocator(raw);
}

/** 路由参数是否落到 Outcome 详情页（push 页）；读不到参数按中转处理。 */
export function isOutcomeDetailRoute(params: unknown): boolean {
  const coin =
    typeof params === "object" && params !== null && "coin" in params ? params.coin : undefined;
  return marketRouteTarget(coin).kind === "outcome";
}
