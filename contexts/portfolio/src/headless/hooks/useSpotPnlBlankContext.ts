// Balances PNL 留空规则的账户侧输入装配（SIGLA-1249）。
// 三个来源分属三个 context——账户模式（account）、全体 dex 保证金 token（perps）、borrow/lend
// reserve token（spot）——spot 不得反向依赖前两者，故在 portfolio 这层合成，经包根发给两壳。
import { useMemo } from "react";

import { useAccountMode } from "@sigla/account";
import { isUnifiedBalanceMode } from "@sigla/account/server";
import { usePerpCollateralTokenIndexes } from "@sigla/perps";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";
import { useSpotBorrowLendTokens, type SpotPnlBlankContext } from "@sigla/spot";
import { NO_PNL_BLANKING } from "@sigla/spot/server";

export function useSpotPnlBlankContext(
  user: Address | undefined,
  demand: MarketDataDemand,
): SpotPnlBlankContext {
  const mode = useAccountMode(user, demand).data;
  const collateralByDex = usePerpCollateralTokenIndexes();
  const unifiedBalance = mode !== undefined && isUnifiedBalanceMode(mode);
  const portfolioMargin = mode === "portfolioMargin";
  const borrowLendTokens = useSpotBorrowLendTokens(demand, portfolioMargin);
  return useMemo(() => {
    if (!unifiedBalance) return NO_PNL_BLANKING;
    return {
      unifiedBalance,
      portfolioMargin,
      dexCollateralTokens: new Set(collateralByDex?.values()),
      borrowLendTokens,
    };
  }, [unifiedBalance, portfolioMargin, collateralByDex, borrowLendTokens]);
}
