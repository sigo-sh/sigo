// 交易面当前指着的市场（选币 sheet 高亮用）：读三个 context 的 active + 当前交易类型。
import { useActiveOutcomeCoin } from "@sigla/outcome";
import { useActiveCoin } from "@sigla/perps";
import { useActiveSpotCoin } from "@sigla/spot";

import { useTradeTargetKind, type TradeSurfaceTarget } from "./tradeTarget";

export function useActiveTradeSurfaceTarget(): TradeSurfaceTarget {
  const activeCoin = useActiveCoin();
  const activeSpotCoin = useActiveSpotCoin();
  const targetKind = useTradeTargetKind();
  const activeOutcomeSlug = useActiveOutcomeCoin();
  const activeLocators = {
    perp: activeCoin ?? "",
    spot: activeSpotCoin,
    outcome: activeOutcomeSlug ?? "",
  };
  return {
    kind: targetKind,
    locator: activeLocators[targetKind],
  };
}
