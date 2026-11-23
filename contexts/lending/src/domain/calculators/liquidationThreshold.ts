import BigNumber from "bignumber.js";

/**
 * 官方 bundle `Z(ltv)`：清算阈值系数。ltv ≥ 0.5 时 = (1 + ltv) / 2，与
 * https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/manual-borrows 的 `(1+LTV)/2` 等价；
 * ltv < 0.5 时 bundle 用 2·ltv / (ltv + 1)，以 bundle 为准（ADR-0165 §3）。
 */
export function liquidationThresholdFactor(ltv: BigNumber): BigNumber {
  if (!ltv.isGreaterThan(0)) return new BigNumber(0);
  if (ltv.isGreaterThanOrEqualTo(0.5)) return ltv.plus(1).div(2);
  return ltv.times(2).div(ltv.plus(1));
}
