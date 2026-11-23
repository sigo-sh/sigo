/**
 * 滑块几何 ↔ 业务值的换算（ADR-0331 §4：壳内公式归 context `domain/calculators/`）。
 * 杠杆滑块与 TP/SL ROE 滑块各一对：滑块控件吃 0..100 的百分比，业务侧吃整数杠杆 / 整数 ROE。
 * 单位换算走 shared-kernel 的 `ratioToPercent` / `percentToRatio`，不手写 ×100。
 */
import BigNumber from "bignumber.js";

import { percentToRatio, ratioToPercent } from "@sigla/shared-kernel";

/** 整数杠杆（1..max）→ 滑块百分比；max ≤ 1 时停在 0。 */
export function leverageSliderPercent(leverage: number, maxLeverage: number): number {
  if (maxLeverage <= 1) return 0;
  return ratioToPercent(new BigNumber(leverage - 1).div(maxLeverage - 1)).toNumber();
}

/** 滑块百分比 → 整数杠杆，钳在 [1, max]。 */
export function leverageFromSliderPercent(percent: number, maxLeverage: number): number {
  const raw = percentToRatio(percent)
    .times(maxLeverage - 1)
    .plus(1);

  const leverage = raw.integerValue(BigNumber.ROUND_HALF_UP).toNumber();
  return Math.max(1, Math.min(maxLeverage, leverage));
}

/** 内核整数 ROE（0..max）→ 滑块几何百分比。max 无效时停在 0，不把 NaN 交给控件。 */
export function roeSliderPercent(value: number, max: number): number {
  if (!(max > 0)) return 0;
  const percent = ratioToPercent(new BigNumber(value).div(max));
  return BigNumber.max(0, BigNumber.min(100, percent)).toNumber();
}

/** 滑块百分比 → 整数 ROE 字符串。方向不翻转，SL 的正负由内核 kind 决定。 */
export function roeFromSliderPercent(percent: number, max: number): string {
  const roe = percentToRatio(percent).times(max);

  return roe.integerValue(BigNumber.ROUND_HALF_UP).toString();
}
