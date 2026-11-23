import BigNumber from "bignumber.js";

import { percentToRatio, safeBN } from "@sigla/shared-kernel";

/**
 * 质押弹窗的「预估年收益」（HYPE）：金额 × 验证人周化 APR。
 *
 * - `aprPct` 是百分数串（`"2.35"` = 2.35%）；缺样本（`null`）⇒ `null`，不伪造成 0。
 * - HYPE 是 token 数量（4 位小数估算展示），不是 quote 金额；向下取保守，不夸大收益。
 */
export function estimatedYearlyRewardHype(
  amountHype: string,
  aprPct: string | null,
): BigNumber | null {
  if (aprPct === null) return null;
  return percentToRatio(safeBN(amountHype).times(aprPct)).decimalPlaces(4, BigNumber.ROUND_DOWN);
}
