import BigNumber from "bignumber.js";

import { formatTruncatedAmount } from "@sigla/shared-kernel";

/**
 * Earn 的 token 数量展示：一律**向下截断**（官方表格 / 弹窗口径）——展示值不会超过真实可用量。
 * 这里是 token 数量按精度舍位（ADR-0132 四门只管 quote 金额），归 context `domain/`。
 * 两壳共用；比率 / 价格 / Health Factor 的展示在 `earnDisplayFormat`，USD 汇总留壳。
 */

/** 官方数量格式最多 10 位小数、不补零（bundle `B3(v, null)`）。 */
const MAX_ACTION_AMOUNT_DECIMALS = 10;

/**
 * token 数量按给定精度向下截断 + 千分位（Earn 表格、Interest、Earn Action History 共用，同官方）。
 * 分隔符走 kernel 数字格式门面（用户偏好，ADR-0168），不跟语言。
 */
export function formatEarnTokenAmount(value: BigNumber, decimals: number): string {
  return formatTruncatedAmount(value, decimals);
}

/** 表格数量所需的行字段：展示精度 + ticker。 */
export interface EarnQuantityUnit {
  readonly quantityDecimals: number;
  readonly asset: string;
}

/** 表格数量 `<截断数量> <ticker>`；unknown ⇒ `--`。 */
export function formatEarnQuantity(value: BigNumber | undefined, unit: EarnQuantityUnit): string {
  if (value === undefined) return "--";
  return `${formatEarnTokenAmount(value, unit.quantityDecimals)} ${unit.asset}`;
}

/** Earn Action History 的 Account Value Change：带符号、最多 10 位小数不补零 + ticker。 */
export function formatEarnActionValueChange(row: {
  readonly accountValueChange: BigNumber;
  /** token 显示名。 */
  readonly asset: string;
}): string {
  const value = row.accountValueChange;
  const decimals = Math.min(value.decimalPlaces() ?? 0, MAX_ACTION_AMOUNT_DECIMALS);
  return `${formatEarnTokenAmount(value, decimals)} ${row.asset}`;
}

/**
 * 弹窗数量（官方 `xe`）：按 `weiDecimals` 向下截断。
 * `fixed` 补齐到 `weiDecimals` 位（MAX 与信息行，官方 min = max = weiDecimals）；
 * `trimmed` 去尾零（下拉的 Spot available，官方不定位数）。unknown ⇒ `-- <ticker>`。
 */
export function formatLendingDialogQuantity(
  value: BigNumber | undefined,
  token: { readonly weiDecimals: number; readonly asset: string },
  mode: "fixed" | "trimmed",
): string {
  if (value === undefined) return `-- ${token.asset}`;
  return `${formatTruncatedAmount(value, token.weiDecimals, mode)} ${token.asset}`;
}

/**
 * MAX 回填输入框的值：按 `weiDecimals` 向下截断并补零到定长（不带千分位）。
 * 与 `formatLendingDialogQuantity` 的 `fixed` 模式同口径（MAX 与信息行精度一致）；
 * 不复刻 HL 官方输入框组件的 12 字符截断副作用（该行为与业务精度无关）。
 */
export function lendingMaxInputValue(value: BigNumber, weiDecimals: number): string {
  return value.decimalPlaces(weiDecimals, BigNumber.ROUND_DOWN).toFixed(weiDecimals);
}
