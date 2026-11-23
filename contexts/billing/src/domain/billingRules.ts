// 计费 domain 的纯规则与常量（ADR-0236）。时间一律 ISO 8601 UTC 字符串（docs/data/CONVENTIONS.md 约定 3）；
// 金额一律 TEXT 十进制进出、中间全程 BigNumber（铁律 3）。

import type BigNumber from "bignumber.js";

import { safeBNNullable } from "@sigla/shared-kernel/server";

/** 加密订单有效期：创建后 30 分钟内未到账即 expired。 */
export const CRYPTO_ORDER_TTL_MINUTES = 30;
/** 到账容忍：链上转账时间晚于 expires_at 不超过 10 分钟仍认（出块 / 拉账本延迟）。 */
export const CRYPTO_PAYMENT_LATE_TOLERANCE_MINUTES = 10;
/** 法币通道的默认宽限天数（与 `plans.grace_days` 的 pro / max 种子一致）；加密预付无宽限。 */
export const DEFAULT_GRACE_DAYS = 7;

/**
 * 加密应付额的小数位上限。HL `usdSend` 收 >6 位小数不报错、静默截断到 6 位（`1.0000001` 到账 `1.0`），
 * 故标价不得超过 6 位，否则用户照抄必少付（docs/spikes/crypto-prepay-usdsend/FINDINGS.md）。
 */
export const CRYPTO_AMOUNT_DECIMALS = 6;

const DAY_MS = 86_400_000;

/** 加了整天后的 ISO 时刻。只做日历位移，不涉及金额。 */
export function addDays(at: string, days: number): string {
  return new Date(Date.parse(at) + days * DAY_MS).toISOString();
}

/**
 * 付费订阅的访问截止 = 当期末 + 档位宽限天数（`plans.grace_days`）。加密预付与 free 宽限为 0，截止即当期末。
 */
export function accessUntil(periodEnd: string, graceDays: number): string {
  if (!Number.isInteger(graceDays) || graceDays < 0) {
    throw new RangeError(`graceDays must be a non-negative integer: ${graceDays}`);
  }
  return addDays(periodEnd, graceDays);
}

/** 解析金额 TEXT；非法 / 缺省直接抛，不像展示层那样吞成 0（账务算错比报错更糟）。 */
export function parseAmount(value: string, label: string): BigNumber {
  const amount = safeBNNullable(value);
  if (amount === null || !amount.isFinite()) {
    throw new RangeError(`${label} is not a decimal: ${value}`);
  }
  return amount;
}

/**
 * 加密订单应付额 = 标价本身（ADR-0236 修订 决策 4′：每用户每网络一张 pending 单、按付款人匹配，不再带随机尾数）。
 * 只校验为正且不超过 {@link CRYPTO_AMOUNT_DECIMALS} 位小数，返回规范化十进制串。
 */
export function cryptoExpectedAmount(listPrice: string): string {
  const price = parseAmount(listPrice, "listPrice");
  if (!price.isGreaterThan(0) || (price.decimalPlaces() ?? 0) > CRYPTO_AMOUNT_DECIMALS) {
    throw new RangeError(
      `listPrice must be positive with ≤ ${CRYPTO_AMOUNT_DECIMALS} decimals: ${listPrice}`,
    );
  }
  return price.toFixed();
}

export interface CryptoUpgradeProration {
  /** 旧档剩余价值 = 剩余天数 × 旧档日价（十进制 TEXT）。 */
  readonly creditAmount: string;
  /** 剩余价值在新档日价下折成的整天数，向下取整（零头不退、不补）。 */
  readonly convertedDays: number;
}

/**
 * 加密预付期内升级（ADR-0236 决策 10）：旧档剩余价值按新档日价折成天数，向下取整到天。
 * 日价 = 价格 / 时段天数，由调用方按 `prices` 行算好后以十进制 TEXT 传入。
 */
export function prorateCryptoUpgrade(
  remainingDays: number,
  oldDailyPrice: string,
  newDailyPrice: string,
): CryptoUpgradeProration {
  if (!Number.isInteger(remainingDays) || remainingDays < 0) {
    throw new RangeError(`remainingDays must be a non-negative integer: ${remainingDays}`);
  }
  const oldDaily = parseAmount(oldDailyPrice, "oldDailyPrice");
  const newDaily = parseAmount(newDailyPrice, "newDailyPrice");
  if (oldDaily.isNegative() || !newDaily.isGreaterThan(0)) {
    throw new RangeError(
      `daily prices must be old ≥ 0 and new > 0: ${oldDailyPrice} / ${newDailyPrice}`,
    );
  }
  const credit = oldDaily.times(remainingDays);
  const days = credit.dividedToIntegerBy(newDaily);
  return { creditAmount: credit.toFixed(), convertedDays: Number(days.toFixed(0)) };
}
