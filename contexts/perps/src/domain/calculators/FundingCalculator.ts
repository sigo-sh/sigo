/**
 * FundingCalculator — HL funding rate / payment 计算（纯函数）。
 *
 * HL 协议公式（gitbook /trading/funding）：
 *   Funding Rate (F, 8h) = Avg Premium (P) + clamp(interest - P, -0.05%, +0.05%)
 *   Hourly Rate = F / 8
 *   Funding Cap = ±4%/hour
 *   Payment = position_size × oracle_price × funding_rate
 *
 * ⚠️ 关键不变量：
 * - Funding payment 用 **oracle_price**（spot oracle），**不是** mark_price
 * - `signedSize × rate > 0` 时用户应付；< 0 用户应收（公式自动处理 4 个符号组合）
 *
 * 标准 perp 用本模块；HIP-3 perp 的「responsive premium」公式 v1 不实现。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

/** HL 协议常量：8h 利率 = 0.01%。 */
export const HL_INTEREST_RATE_8H = new BigNumber("0.0001");

/** HL 协议常量：8h funding rate clamp 边界 = ±0.05%。 */
export const HL_PREMIUM_CLAMP_8H = new BigNumber("0.0005");

/** HL 协议常量：hourly funding cap = ±4%。 */
export const HL_FUNDING_CAP_HOURLY = new BigNumber("0.04");

function clampBN(v: BigNumber, lo: BigNumber, hi: BigNumber): BigNumber {
  if (v.isLessThan(lo)) return lo;
  if (v.isGreaterThan(hi)) return hi;
  return v;
}

/**
 * 8h funding rate = premium + clamp(interest - premium, -0.05%, +0.05%)。
 * 默认使用 HL 协议常量；caller 可覆盖（HIP-3 DEX 自定义 rate 时）。
 */
export function calc8hFundingRate(args: {
  readonly averagePremium: Numeric;
  readonly interestRate?: Numeric;
  readonly clamp?: Numeric;
}): BigNumber {
  const premium = safeBN(args.averagePremium);
  const interest =
    args.interestRate === undefined ? HL_INTEREST_RATE_8H : safeBN(args.interestRate);
  const clampMag = args.clamp === undefined ? HL_PREMIUM_CLAMP_8H : safeBN(args.clamp).abs();
  const diff = interest.minus(premium);
  const clamped = clampBN(diff, clampMag.negated(), clampMag);
  return premium.plus(clamped);
}

/** Hourly rate = 8h rate / 8（HL 每小时结算）。 */
export function hourlyFromEightHour(rate8h: Numeric): BigNumber {
  return safeBN(rate8h).dividedBy(8);
}

/** Hourly cap ±4%。绝对值 > 4% 时夹到 ±4%；小于不变。 */
export function clampHourlyFundingRate(rate: Numeric): BigNumber {
  const r = safeBN(rate);
  return clampBN(r, HL_FUNDING_CAP_HOURLY.negated(), HL_FUNDING_CAP_HOURLY);
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * 下一次 funding 结算的 epoch 毫秒时间戳 —— HL 每小时整点（UTC）结算。
 * 用整数取模上取整到下一个 UTC 整点（epoch 从 UTC 起，整点边界即 UTC :00）。口径同 web
 * MarketHeaderView，供倒计时用：正好整点时返回该整点（当秒倒计时归 0，下一 tick 自然滚到下一整点）。
 * 纯时间戳整数运算，与金融 BigNumber 无关。
 */
export function nextHourlyFundingTs(nowMs: number): number {
  const remainder = nowMs % HOUR_MS;
  return remainder === 0 ? nowMs : nowMs + (HOUR_MS - remainder);
}

/**
 * Funding payment（用户视角）：
 *   payment = signedSize × oracle_price × funding_rate
 *
 * 正值 = 用户应付；负值 = 用户应收。caller 选择 hourly / 8h rate；单位需自洽。
 */
export function calcFundingPayment(args: {
  readonly signedSize: Numeric;
  readonly oraclePrice: Numeric;
  readonly fundingRate: Numeric;
}): BigNumber {
  const size = safeBN(args.signedSize);
  const px = safeBN(args.oraclePrice);
  const rate = safeBN(args.fundingRate);
  return size.multipliedBy(px).multipliedBy(rate);
}

/** 累加多笔 funding payment（用户视角，HL `UserFundingHistory.delta.usdc` 已是用户视角符号）。 */
export function sumFundingPayments(payments: ReadonlyArray<Numeric>): BigNumber {
  return payments.reduce<BigNumber>((acc, p) => acc.plus(safeBN(p)), new BigNumber(0));
}
