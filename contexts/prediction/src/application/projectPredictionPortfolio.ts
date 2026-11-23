import type BigNumber from "bignumber.js";

export interface PredictionPortfolioInput {
  /** `Σ currentValue`；`null` = 还没读到。 */
  readonly positionValue: BigNumber | null;
  /** 账户 pUSD 余额；`null` = 还没读到（≠ 余额是 0）。 */
  readonly cash: BigNumber | null;
}

/**
 * Prediction Portfolio = `positionValue + cash`。
 * 两个加数异源异时刻，缺任一即 `null`；0 是真值，照常参与相加。
 */
export function projectPredictionPortfolio({
  positionValue,
  cash,
}: PredictionPortfolioInput): BigNumber | null {
  if (positionValue === null || cash === null) return null;
  return positionValue.plus(cash);
}
