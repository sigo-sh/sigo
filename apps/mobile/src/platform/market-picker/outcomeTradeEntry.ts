// Outcome 入口导航：详情页 ↔ 交易面的两个动作（买入进交易面 / 详情路由）。
// 方向意图信箱本体在 `outcomeTradeIntent`（Provider 只依赖它，不拖进 tradeTarget 的跨 context 依赖）。
import { setPendingOutcomeDirection, type OutcomeTradeDirection } from "./outcomeTradeIntent";
import { useTradeTargetSelection } from "./tradeTarget";

/** 详情页买入 / 持仓卖出入口：选中 `slug` 对应的结果 + 侧，预置方向后进入交易面。 */
export function useOpenOutcomeTrade(): (
  slug: string,
  direction: OutcomeTradeDirection,
  openTrade: () => void,
) => void {
  const tradeTarget = useTradeTargetSelection();
  return (slug, direction, openTrade) => {
    setPendingOutcomeDirection(slug, direction);
    tradeTarget.open({ kind: "outcome", locator: slug }, { openTrade });
  };
}

/** Outcome 完整详情页的路由（`/market/<slug>` 同一条 deeplink 落点，slug 带所选结果与侧）。 */
export function outcomeDetailHref(slug: string) {
  return { pathname: "/market/[...coin]" as const, params: { coin: [slug] } };
}
