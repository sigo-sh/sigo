// Funding Comparison 的数值格式化（口径同 web `FundingComparisonTable`：费率 `±x.xxxx%` 4 位、无数据 `--`、OI `$` 整数）。
import BigNumber from "bignumber.js";

import { formatSignedPercent, withThousands } from "@sigla/shared-kernel";

export function formatFundingRate(value: BigNumber | undefined): string {
  if (value === undefined) return "--";
  return `${formatSignedPercent(value.multipliedBy(100), 4)}%`;
}

export function formatFundingOi(value: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-rounding-mode -- OI 官方页按整数展示（SIGLA-1368），四门固定 2 位小数都不符；镜像权威值仍用 HALF_UP（ADR-0132 决策 5 的方向语义），只是舍位精度是 0 而非门里的常量
  return `$${withThousands(value.toFixed(0, BigNumber.ROUND_HALF_UP))}`;
}
