import BigNumber from "bignumber.js";

import type { BacktestSummary } from "./backtestSummary";

// 回测与部署页上几处要现算的金额（SIGLA-1881 / SIGLA-1882 web）：两壳共用，壳只格式化。金额全程 BigNumber。

/** 回测净收益 = 期末权益 − 初始资金（USDC，含期末未平仓位；`netPnl` 只算已平交易）。 */
export function backtestNetChange(
  summary: Pick<BacktestSummary, "initialCapital" | "finalEquity">,
): string {
  return new BigNumber(summary.finalEquity).minus(summary.initialCapital).toFixed();
}

/** 手续费合计 = HL 费 + builder 费（USDC）。 */
export function totalFees(hlFee: string, builderFee: string): string {
  return new BigNumber(hlFee).plus(builderFee).toFixed();
}
