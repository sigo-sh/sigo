// 账户摘要 / 业绩区的无量纲值展示（两壳共用，ADR-0331 §1）：比率 → `2.50%`、百分数 → `8.42%`、杠杆 → `0.80×`。
// 位数同口径（2 位），不参与金融派生。
import BigNumber from "bignumber.js";

import { formatPercent, formatRatioPercent, withThousands } from "@sigla/shared-kernel";

/** 无量纲值展示位数（百分比与杠杆共用）：不属 quote 四门，走 kernel 的闸出口（位数必填）。 */
const DIMENSIONLESS_DECIMALS = 2;

/** 比率（投影给的是 0~1 的小数）→ `2.50%`。 */
export function formatRatioPct(value: BigNumber | undefined): string {
  if (value === undefined) return "--";
  return `${withThousands(formatRatioPercent(value, DIMENSIONLESS_DECIMALS))}%`;
}

/** 已是百分数的值 → `8.42%`（Max Drawdown）。 */
export function formatPct(value: BigNumber | undefined): string {
  if (value === undefined) return "--";
  return `${withThousands(formatPercent(value, DIMENSIONLESS_DECIMALS))}%`;
}

/** 杠杆 → `0.80×`（mobile 全壳用 `×`；web 的 `0.80x` 只差字形，数值舍入同口径）。 */
export function formatLeverage(value: BigNumber | undefined): string {
  if (value === undefined) return "--";
  return `${withThousands(formatPercent(value, DIMENSIONLESS_DECIMALS))}×`;
}

/** 字符串数值 → 有限 number（喂图表点集；NaN/Inf 归 0）。非金融算术（仅绘图坐标）。 */
export function numberForChart(value: string): number {
  const n = Number(new BigNumber(value).toFixed());
  return Number.isFinite(n) ? n : 0;
}
