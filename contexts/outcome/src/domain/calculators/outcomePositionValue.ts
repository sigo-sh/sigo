import type BigNumber from "bignumber.js";

/**
 * Outcome 持仓获胜派付：份额 × 1 quoteToken。
 *
 * HIP-4 每份 outcome token 结算 `settleFraction ∈ {0,1}`（赢 = 1、输 = 0，见
 * `outcomePotentialReturn` 的注释），故获胜派付只取决于持有份额，与入场价无关。
 */
export function outcomePositionPayoutIfWin(size: BigNumber): BigNumber {
  return size.times(1);
}
