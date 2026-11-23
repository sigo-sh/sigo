// 带号百分比展示 —— Home「24h 交易盈亏」与 Portfolio「Today」共用同一口径（原只在
// `screens/portfolio/format.ts` 一处，SIGLA-783 起第二个消费点后升成跨屏共享，收进 platform/format/）。
import type BigNumber from "bignumber.js";

import { formatPercent, withThousands } from "@sigla/shared-kernel";

/** 无量纲值展示位数：百分比统一两位。 */
const DIMENSIONLESS_DECIMALS = 2;

/** 带符号百分比（value 为已 *100 的百分数）：`+3.49%` / `-1.20%`。 */
export function formatSignedPct(value: BigNumber | undefined): string {
  if (value === undefined) return "--";
  if (value.isZero()) return "0.00%";
  const sign = value.isPositive() ? "+" : "-";
  return `${sign}${withThousands(formatPercent(value.abs(), DIMENSIONLESS_DECIMALS))}%`;
}
