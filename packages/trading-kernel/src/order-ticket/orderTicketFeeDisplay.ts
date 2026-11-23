import BigNumber from "bignumber.js";

import { formatRatioPercent, withThousands } from "@sigla/shared-kernel";

/**
 * 下单票据手续费率的百分比展示（perps / spot / outcome 共用，ADR-0331 §4）：入参是 HL 费率比率串
 * （`0.00045` = 0.045%），千分位 / 小数分隔符随用户的数字格式偏好；缺值 `--`。
 */
export function formatFeeRatePercent(rate: string | undefined, digits: number): string {
  if (rate === undefined) return "--";
  return `${withThousands(formatRatioPercent(rate, digits))}%`;
}

/** Maker 费率：负值是返佣（rebate），展示绝对值，`isRebate` 交给壳决定上色 / 文案。 */
export function formatMakerFeePercent(
  rate: string | undefined,
  digits: number,
): { readonly percent: string; readonly isRebate: boolean } {
  if (rate === undefined) return { percent: "--", isRebate: false };
  const amount = new BigNumber(rate);
  return {
    percent: `${withThousands(formatRatioPercent(amount.abs(), digits))}%`,
    isRebate: amount.isNegative(),
  };
}
