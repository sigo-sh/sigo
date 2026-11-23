// 组合 / 个人主页共用的金额与百分比展示（ADR-0132 四门）：全是只读对账列，恒取镜像门 `formatOfficialQuote`（HALF_UP）；
// 百分比是无量纲值，走 `formatPercent`。从 Portfolio 概览的 format 提出，免得别的页面跨页引用。
import BigNumber from "bignumber.js";

import {
  formatOfficialQuote,
  formatPercent as formatPercentValue,
  safeBN,
  withThousands,
} from "@sigla/shared-kernel";

export function formatUsd(value: string): string {
  return `$${formatOfficialQuote(value)}`;
}

export function formatSignedUsd(value: string): string {
  const amount = safeBN(value);
  const abs = formatOfficialQuote(amount.abs());
  if (amount.gt(0)) return `+$${abs}`;
  if (amount.lt(0)) return `-$${abs}`;
  return "$0.00";
}

export function formatPercent(value: string): string {
  return `${withThousands(formatPercentValue(value, 2))}%`;
}

export function formatSignedPercent(value: string): string {
  const amount = safeBN(value);
  const abs = withThousands(formatPercentValue(amount.abs(), 2));
  if (amount.gt(0)) return `+${abs}%`;
  if (amount.lt(0)) return `-${abs}%`;
  return "0.00%";
}

export function signedTone(value: string): "up" | "down" | undefined {
  const amount = safeBN(value);
  if (amount.gt(0)) return "up";
  if (amount.lt(0)) return "down";
  return undefined;
}

export function numberForChart(value: string): number {
  const n = Number(safeBN(value).toFixed());
  return Number.isFinite(n) ? n : 0;
}

// 官方 Portfolio 14 Day Volume 用 `Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 })`
// （app.hyperliquid.xyz `Portfolio-*.js`）：各档统一 ≤1 位小数（halfExpand）、去尾零、K/M/B/T 后缀，
// 舍入后满 1000 进下一档（999.95 → 1K）。此处用 BigNumber 复刻 en 口径，不经 number 中转。
const COMPACT_TIERS = [
  { divisor: new BigNumber(1), suffix: "" },
  { divisor: new BigNumber(1e3), suffix: "K" },
  { divisor: new BigNumber(1e6), suffix: "M" },
  { divisor: new BigNumber(1e9), suffix: "B" },
  { divisor: new BigNumber(1e12), suffix: "T" },
] as const;

/** 复刻 Intl 默认 roundingMode `halfExpand`（远离零的四舍五入）取 1 位小数。 */
function roundHalfExpandOneDecimal(value: BigNumber): BigNumber {
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- 紧凑量级展示：方向锚官方 Intl compact 的 halfExpand，不是四门的定长 2dp 口径
  return value.decimalPlaces(1, BigNumber.ROUND_HALF_UP);
}

/** Portfolio 14D Volume 卡片的官方风格紧凑 USD 展示。 */
export function formatCompactUsd(value: BigNumber | undefined): string {
  if (value === undefined || !value.isFinite()) return "--";
  const abs = value.abs();
  // 取 abs 达到的最大档；舍入后满 1000 则进下一档（999.95 → 1K）。
  let tierIndex = COMPACT_TIERS.findLastIndex((tier) => abs.gte(tier.divisor));
  if (tierIndex < 0) tierIndex = 0;
  let tier = COMPACT_TIERS[tierIndex] ?? COMPACT_TIERS[0];
  let scaled = roundHalfExpandOneDecimal(abs.dividedBy(tier.divisor));
  const nextTier = COMPACT_TIERS[tierIndex + 1];
  if (scaled.gte(1_000) && nextTier !== undefined) {
    tier = nextTier;
    scaled = roundHalfExpandOneDecimal(abs.dividedBy(tier.divisor));
  }
  const sign = value.isNegative() && !scaled.isZero() ? "-" : "";
  return `${sign}$${withThousands(scaled.toFixed())}${tier.suffix}`;
}
