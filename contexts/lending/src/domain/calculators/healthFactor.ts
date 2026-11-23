import BigNumber from "bignumber.js";

const HEALTH_FACTOR_DISPLAY_CAP_PERCENT = 1_000;

/**
 * Health Factor 展示值（%）= 协议 `healthFactor`（比率）× 100，封顶 1000%。
 * USD 总借款为 0 时无意义、协议值 null 时读不到 ⇒ unknown（ADR-0165 §6 不伪造 0.00%）。
 */
export function calculateHealthFactorPercent(input: {
  readonly healthFactor: BigNumber | undefined;
  readonly borrowedUsd: BigNumber;
}): BigNumber | undefined {
  if (!input.borrowedUsd.isGreaterThan(0) || input.healthFactor === undefined) return undefined;
  return BigNumber.minimum(input.healthFactor.times(100), HEALTH_FACTOR_DISPLAY_CAP_PERCENT);
}
