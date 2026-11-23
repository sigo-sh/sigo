// 从行情列表 / 统一搜索点一个市场：perp / spot 设为活跃市场后进详情，outcome 进完整详情屏。
// 详情默认 push Chart 屏；统一搜索页与 All markets 传 `openChart` 改开各自持有的全屏详情 sheet（SIGLA-2082）。
import { useRouter } from "expo-router";

import type { MarketListRow } from "../../platform/market-picker/marketListProjection";
import { outcomeDetailHref } from "../../platform/market-picker/outcomeTradeEntry";
import { useTradeTargetSelection } from "../../platform/market-picker/tradeTarget";

export function useOpenMarketDetail(openChart?: () => void): (row: MarketListRow) => void {
  const router = useRouter();
  const tradeTarget = useTradeTargetSelection();
  return (row) => {
    const selection = row.display.selection;
    if (selection.kind === "outcome") {
      router.push(outcomeDetailHref(selection.target.locator));
      return;
    }
    tradeTarget.open(selection.target, {
      openTrade: () => router.navigate("/(tabs)/trade"),
      openDetail: openChart ?? (() => router.navigate("/chart")),
    });
  };
}
