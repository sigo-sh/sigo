import BigNumber from "bignumber.js";

import { useMarginAddLimit, usePerpCollateralTokenIndex, type PerpMarket } from "@sigla/perps";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";
import { useSpotBalanceList, useSpotTokenDirectory } from "@sigla/spot";

const ZERO = new BigNumber(0);

export interface MarginAdjustLimitDisplay {
  /** 加保证金上限（SIGLA-1311 四分支裁决）；输入未齐（账户模式 / 风险帧未到）→ undefined。 */
  readonly maxAddable: BigNumber | undefined;
  /** 该市场所属 dex 的抵押币符号（主 DEX 恒 USDC）；multiverse 未就绪时 undefined。 */
  readonly collateralSymbol: string | undefined;
}

/**
 * 逐仓加保证金上限（SIGLA-1311）：join spot 余额（`@sigla/spot`）+ `@sigla/perps` 四分支裁决读
 * （perps 不持有 spot 依赖，跨两者的账户级 join 归 portfolio）。`demand` 由壳按弹窗是否打开传
 * ACTIVE / IDLE：web 在弹窗关着时给 idle，不为一个关着的弹窗常驻订阅 `allDexsClearinghouseState`；
 * mobile sheet 只在打开时挂载，沿用屏级 demand。
 */
export function useMarginAdjustMaxAddable(
  address: Address | undefined,
  market: PerpMarket | undefined,
  demand: MarketDataDemand,
): MarginAdjustLimitDisplay {
  const tokenIndex = usePerpCollateralTokenIndex(market);
  const { balances } = useSpotBalanceList(address, demand);
  const tokens = useSpotTokenDirectory(demand);
  const collateralAvailable =
    tokenIndex === undefined
      ? ZERO
      : (balances.find((b) => b.token === tokenIndex)?.available ?? ZERO);
  const { maxAddable } = useMarginAddLimit({ user: address, market, demand, collateralAvailable });
  return {
    maxAddable,
    collateralSymbol:
      tokenIndex === undefined ? undefined : tokens.tokenFor(tokenIndex)?.displayName,
  };
}
