import BigNumber from "bignumber.js";

import { withThousands } from "./numberFormat";

/**
 * token 数量展示：按给定精度**向下截断**（展示值不超过真实量）+ 分隔符走数字格式偏好（ADR-0168）。
 * `fixed` 补零到定长；`trimmed` 去尾零（不定位数）。不带单位、不处理 unknown——调用方按自身口径拼。
 * 跨 context 中立（Earn 表格 / 弹窗、PM 卖币还款同一口径）。
 */
export function formatTruncatedAmount(
  value: BigNumber,
  decimals: number,
  mode: "fixed" | "trimmed" = "fixed",
): string {
  const truncated = value.decimalPlaces(decimals, BigNumber.ROUND_DOWN);
  return withThousands(mode === "fixed" ? truncated.toFixed(decimals) : truncated.toFixed());
}
