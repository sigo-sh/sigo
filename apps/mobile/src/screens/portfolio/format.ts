// Portfolio 屏展示格式化（mobile-portfolio）—— 纯展示层，不参与任何金融算术。
//
// 无量纲值（比率 / 百分数 / 杠杆 / 图表数值化）已下沉 `@sigla/portfolio/shell`（ADR-0331 §1）；
// 金额本体走 `platform/format/usd.ts`（ADR-0132 四门）。本文件只留依赖 mobile `platform/format` 的盈亏带。
import type BigNumber from "bignumber.js";

import { formatSignedUsd, ZERO_DISPLAY_THRESHOLD } from "../../platform/format/usd";

export { formatSignedPct } from "../../platform/format/signedPct";

/**
 * 盈亏金额（账户摘要口径）：显示层四舍五入后不足半分的值
 * 一律显示 `$0.00`——否则 `-0.001` 会印成 `-$0.00`，读起来像「亏了」。
 */
export function formatPnlUsd(value: BigNumber | undefined): string {
  if (value === undefined) return "--";
  if (value.abs().isLessThan(ZERO_DISPLAY_THRESHOLD)) return "$0.00";
  return formatSignedUsd(value);
}
