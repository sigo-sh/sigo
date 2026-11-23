import BigNumber from "bignumber.js";

import {
  formatHlPrice,
  formatPercent,
  formatRatioPercent,
  withThousands,
} from "@sigla/shared-kernel";

import type { LiquidationPrice } from "./calculators/liquidationPrice";

/**
 * Earn 表格 / 卡片 / 汇总的比率、价格、Health Factor 展示（两壳共用，口径对齐官方）。
 * token 数量的截断格式在 `earnQuantityFormat`；USD 汇总（含 compact 视口）仍留 web 壳。
 */

/** 官方 `n.a`；协议无值 / 不适用的统一占位。 */
export const EARN_NOT_APPLICABLE = "N/A";

/** LTV / APY 是比率，先 ×100 再进无量纲门。 */
export function formatEarnRate(value: BigNumber): string {
  return `${withThousands(formatRatioPercent(value, 2))}%`;
}

/**
 * oracle price 是**价格**不是 quote 金额：ADR-0132 明写「门只管 quote 金额」，
 * 价格侧的门按 ADR-0134 归各 context 的 Market entity（SIGLA-741）。
 * 口径同官方 `toLocaleString(2dp)`：千分位 + 2 位、四舍五入。
 */
export function formatEarnOraclePrice(value: BigNumber): string {
  return `$${withThousands(value.toFixed(2, BigNumber.ROUND_HALF_UP))}`;
}

/** 清算价按 HL perp 价格规则（官方 bundle 同用 `szDecimals` 的 perp 价格格式）；none ⇒ N/A，unknown 或格式化失败 ⇒ `--`。 */
export function formatEarnLiquidationPrice(
  value: LiquidationPrice | undefined,
  szDecimals: number,
): string {
  if (value === undefined) return "--";
  if (value.kind === "none") return EARN_NOT_APPLICABLE;
  try {
    return `$${formatHlPrice(value.value, szDecimals, "perp")}`;
  } catch {
    return "--";
  }
}

/** health factor 已是百分数单位（非比率），走无量纲门；unknown（访客 / 无借款）⇒ `--`。 */
export function formatEarnHealthFactor(value: BigNumber | undefined): string {
  return value === undefined ? "--" : `${withThousands(formatPercent(value, 2))}%`;
}
