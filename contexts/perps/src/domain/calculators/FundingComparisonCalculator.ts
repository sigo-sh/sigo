/**
 * Funding Comparison 公式（SIGLA-1368）：HL / Binance / Bybit 资金费率对比，周期换算 / Arb /
 * 三色阈值 / OI 名义价值。全程 BigNumber；venue 缺数据一律 `undefined`，不臆造 0。
 *
 * 周期换算先把 wire `fundingRate` 按该 venue 自己的结算周期（`fundingIntervalHours`）化成
 * 「每小时费率」，再乘对应周期的小时数——与官方页 BTC HL 实测口径对齐（Hourly -0.0443% /
 * 8 Hours -0.3547% / Day -1.0515% / Week -7.4265% / Year -388.3727%，SIGLA-1368 审计原文）。
 *
 * 色例三色固定按 **8 小时口径**判断，与当前选中的展示周期无关（官方色例图标弹层原文）。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

export const FUNDING_TIME_HORIZONS = ["hour", "8hour", "day", "week", "year"] as const;
export type FundingTimeHorizon = (typeof FUNDING_TIME_HORIZONS)[number];

/** 官方页缺省周期（SIGLA-1368 审计原文）。 */
export const DEFAULT_FUNDING_TIME_HORIZON: FundingTimeHorizon = "8hour";

const HORIZON_HOURS: Readonly<Record<FundingTimeHorizon, number>> = {
  hour: 1,
  "8hour": 8,
  day: 24,
  week: 168,
  year: 8760,
};

/** 色例图标三色阈值（8h 口径，官方弹层原文：`0% ≤ 8hr rate ≤ 0.01%` 为中性档）。 */
const TONE_8H_NEUTRAL_UPPER = new BigNumber("0.0001");

export type FundingComparisonTone = "negative" | "neutral" | "positive";
export type FundingArbDirection = "longHlShortVenue" | "longVenueShortHl" | "flat";

/** wire `fundingRate` → 每小时费率（除以该 venue 自己的结算周期，不是恒除以 8）。 */
export function hourlyFundingRate(fundingRate: Numeric, fundingIntervalHours: number): BigNumber {
  return safeBN(fundingRate).dividedBy(fundingIntervalHours);
}

/** 每小时费率 → 所选展示周期费率。 */
export function periodFundingRate(hourlyRate: BigNumber, horizon: FundingTimeHorizon): BigNumber {
  return hourlyRate.multipliedBy(HORIZON_HOURS[horizon]);
}

/** Arb = 对方周期费率 − HL 周期费率；任一方缺失即无数据（SIGLA-1368 wire 表）。 */
export function fundingArb(
  hlPeriodRate: BigNumber | undefined,
  venuePeriodRate: BigNumber | undefined,
): BigNumber | undefined {
  if (hlPeriodRate === undefined || venuePeriodRate === undefined) return undefined;
  return venuePeriodRate.minus(hlPeriodRate);
}

/** Arb 提示三态：>0 多 HL 空对方、<0 反向、=0 持平（hover 文案三条，官方原文）。 */
export function fundingArbDirection(arb: BigNumber | undefined): FundingArbDirection | undefined {
  if (arb === undefined) return undefined;
  if (arb.isZero()) return "flat";
  return arb.isGreaterThan(0) ? "longHlShortVenue" : "longVenueShortHl";
}

/** 费率单元格三色——恒按 8h 口径，与当前展示周期无关（官方色例图标弹层原文）。 */
export function fundingComparisonTone(
  hourlyRate: BigNumber | undefined,
): FundingComparisonTone | undefined {
  if (hourlyRate === undefined) return undefined;
  const rate8h = periodFundingRate(hourlyRate, "8hour");
  if (rate8h.isLessThan(0)) return "negative";
  if (rate8h.isLessThanOrEqualTo(TONE_8H_NEUTRAL_UPPER)) return "neutral";
  return "positive";
}

/**
 * HL OI 名义价值 = openInterest × **oraclePx**（SIGLA-1368 官方页实测口径）。
 *
 * 刻意不是 `Ticker.oiUsd`（那个是 markPx 口径，服务于行情条/选择器展示）——两份 OI 名义价值
 * 公式并存、各自服务不同读模型，见 `contexts/perps/CONTEXT.md`「Funding Comparison OI」。
 */
export function fundingComparisonOiUsd(openInterest: Numeric, oraclePx: Numeric): BigNumber {
  return safeBN(openInterest).multipliedBy(safeBN(oraclePx));
}
