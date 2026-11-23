// 加密预付通道的纯裁决（ADR-0236 决策 4′ / 10 / 21 / 22，SIGLA-1932）：一笔链上转账命中哪张单、入不入权益、时段怎么算。
// 时间一律 ISO 8601 UTC 字符串；金额 TEXT 十进制进出、比较与折算全程 BigNumber（铁律 3）。SQL 与 HL 读取不在这里。

import {
  addDays,
  CRYPTO_ORDER_TTL_MINUTES,
  CRYPTO_PAYMENT_LATE_TOLERANCE_MINUTES,
  parseAmount,
  prorateCryptoUpgrade,
} from "./billingRules";

/** `expired` / `canceled` 订单保留天数：过后 cron 删行；晚到款也只在这个窗口内找 expired 单（决策 21）。 */
export const CRYPTO_ORDER_RETENTION_DAYS = 90;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export const CRYPTO_NETWORKS = ["mainnet", "testnet"] as const;
/** HL 网络轴（`crypto_orders.network`）。 */
export type CryptoNetwork = (typeof CRYPTO_NETWORKS)[number];

/** HL 网络 → 价格 / 订阅的 `provider_mode`：testnet 是沙盒钱，mainnet 是真钱。 */
export function cryptoProviderMode(network: CryptoNetwork): "live" | "sandbox" {
  return network === "mainnet" ? "live" : "sandbox";
}

/** 订单过期时刻 = 创建 + {@link CRYPTO_ORDER_TTL_MINUTES}。 */
export function cryptoOrderExpiresAt(createdAt: string): string {
  return new Date(Date.parse(createdAt) + CRYPTO_ORDER_TTL_MINUTES * MINUTE_MS).toISOString();
}

/** 收款地址收到的一笔 USDC（已从 HL 账本解码；`amount` 为实收 = 账本金额 − 转账费）。 */
export interface CryptoTransfer {
  /** L1 tx hash（小写），`provider_events.event_id` 与 `crypto_orders.paid_tx_hash`。 */
  readonly hash: string;
  /** 转账时刻（ISO）。 */
  readonly paidAt: string;
  /** 付款人地址（小写）。 */
  readonly from: string;
  /** 实收 USDC，十进制 TEXT。 */
  readonly amount: string;
}

/** 可被一笔转账命中的订单：付款人在该网络的 pending 单与 expired 单。 */
export interface CryptoOrderCandidate {
  readonly orderId: string;
  readonly priceId: string;
  readonly status: "pending" | "expired";
  readonly expectedAmount: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

/**
 * 转账命中哪张单：先认 pending 单；没有则认保留期内最近一张 expired 单（晚到款，决策 21）。
 * 只认创建早于转账的单——先转账后下单的那笔钱不是为这张单付的。
 */
export function matchCryptoOrder(
  candidates: readonly CryptoOrderCandidate[],
  paidAt: string,
): CryptoOrderCandidate | null {
  const retentionStart = addDays(paidAt, -CRYPTO_ORDER_RETENTION_DAYS);
  const eligible = candidates.filter(
    (order) => order.createdAt <= paidAt && order.createdAt >= retentionStart,
  );
  const latest = (status: CryptoOrderCandidate["status"]) =>
    eligible
      .filter((order) => order.status === status)
      .reduce<CryptoOrderCandidate | null>(
        (best, order) => (best === null || order.createdAt > best.createdAt ? order : best),
        null,
      );
  return latest("pending") ?? latest("expired");
}

/** 晚到 = 转账时刻晚于过期时刻 + 容忍期（出块 / 拉账本延迟）。晚到照样入账，只是走 expired → credited。 */
export function isLateCryptoPayment(
  order: Pick<CryptoOrderCandidate, "expiresAt">,
  paidAt: string,
): boolean {
  return (
    Date.parse(paidAt) >
    Date.parse(order.expiresAt) + CRYPTO_PAYMENT_LATE_TOLERANCE_MINUTES * MINUTE_MS
  );
}

export type CryptoPaymentVerdict =
  | { readonly kind: "unmatched" }
  /** 实收 < 应付：终态，不入权益、不退、不补差（决策 22）。 */
  | { readonly kind: "underpaid"; readonly order: CryptoOrderCandidate }
  /** 实收 ≥ 应付：入账（多付不退、不记溢出）。 */
  | { readonly kind: "credit"; readonly order: CryptoOrderCandidate; readonly late: boolean };

/** 一笔转账的裁决：匹配订单 + 金额比较 + 晚到判断。 */
export function judgeCryptoPayment(
  candidates: readonly CryptoOrderCandidate[],
  transfer: Pick<CryptoTransfer, "paidAt" | "amount">,
): CryptoPaymentVerdict {
  const order = matchCryptoOrder(candidates, transfer.paidAt);
  if (order === null) return { kind: "unmatched" };
  const paid = parseAmount(transfer.amount, "paid amount");
  const expected = parseAmount(order.expectedAmount, "expected amount");
  if (paid.isLessThan(expected)) return { kind: "underpaid", order };
  return { kind: "credit", order, late: isLateCryptoPayment(order, transfer.paidAt) };
}

export type PriceInterval = "month" | "year";

/** 价格行里决定时段与日价的部分。 */
export interface CryptoPriceTerms {
  readonly priceId: string;
  readonly planKey: string;
  readonly interval: PriceInterval;
  readonly intervalCount: number;
  /** 标价，十进制 TEXT。 */
  readonly amount: string;
}

/**
 * 时段末 = 起点 + interval × count，按 UTC 日历月位移；目标月没有那一天时落到月末（1/31 + 1 月 = 2/28 或 2/29）。
 */
export function cryptoPeriodEnd(
  start: string,
  interval: PriceInterval,
  intervalCount: number,
): string {
  if (!Number.isInteger(intervalCount) || intervalCount <= 0) {
    throw new RangeError(`intervalCount must be a positive integer: ${intervalCount}`);
  }
  const months = (interval === "year" ? 12 : 1) * intervalCount;
  const at = new Date(start);
  const day = at.getUTCDate();
  const shifted = new Date(at);
  shifted.setUTCDate(1);
  shifted.setUTCMonth(shifted.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0),
  ).getUTCDate();
  shifted.setUTCDate(Math.min(day, lastDay));
  return shifted.toISOString();
}

/** 两个时刻之间的整天数（向下取整）。只是日历量，不是金额。 */
export function wholeDaysBetween(from: string, to: string): number {
  // eslint-disable-next-line no-restricted-syntax -- 毫秒差折整天是日历量，不是金额
  return Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / DAY_MS));
}

/** 用户在该 provider_mode 上占着名额的加密订阅（未结束、未过期、未撤销）。 */
export interface CryptoSubscriptionSnapshot {
  readonly subscriptionId: string;
  readonly planKey: string;
  readonly priceId: string;
  readonly currentPeriodStart: string;
  readonly currentPeriodEnd: string;
  readonly accessUntil: string;
}

export type CryptoCreditPlan =
  /** 没有占名额的订阅（或旧的已过期，先把它置 expired）：建新订阅，时段自 paid_at 起。 */
  | {
      readonly kind: "purchase";
      readonly expireExisting: string | null;
      readonly periodStart: string;
      readonly periodEnd: string;
    }
  /** 同档仍有效：原行续期，新时段接在当期末之后。 */
  | {
      readonly kind: "renewal";
      readonly subscriptionId: string;
      readonly periodStart: string;
      readonly periodEnd: string;
    }
  /** 换档（期内升级 / 降档）：旧订阅 ended_at = paid_at，旧档剩余价值按新档日价折成整天加到新时段（决策 10）。 */
  | {
      readonly kind: "upgrade";
      readonly endExisting: string;
      readonly convertedDays: number;
      readonly periodStart: string;
      readonly periodEnd: string;
    };

/**
 * 一张命中订单入账后，订阅怎么变。`existing` = 用户该 provider_mode 上占名额的加密订阅（至多一条，部分唯一索引保证），
 * `existingPrice` 是它当前引用的价格行。晚到款同样从 `paidAt` 起算、按订单钉住的价格计价（决策 21）。
 */
export function planCryptoCredit(input: {
  readonly price: CryptoPriceTerms;
  readonly paidAt: string;
  readonly existing: CryptoSubscriptionSnapshot | null;
  readonly existingPrice: CryptoPriceTerms | null;
}): CryptoCreditPlan {
  const { price, paidAt, existing, existingPrice } = input;
  const freshEnd = cryptoPeriodEnd(paidAt, price.interval, price.intervalCount);
  if (existing === null || existing.accessUntil <= paidAt) {
    return {
      kind: "purchase",
      expireExisting: existing?.subscriptionId ?? null,
      periodStart: paidAt,
      periodEnd: freshEnd,
    };
  }
  if (existing.planKey === price.planKey) {
    const periodStart = existing.currentPeriodEnd > paidAt ? existing.currentPeriodEnd : paidAt;
    return {
      kind: "renewal",
      subscriptionId: existing.subscriptionId,
      periodStart,
      periodEnd: cryptoPeriodEnd(periodStart, price.interval, price.intervalCount),
    };
  }
  if (existingPrice === null)
    throw new Error("planCryptoCredit: existing subscription price missing");
  const remainingDays = wholeDaysBetween(paidAt, existing.accessUntil);
  const oldPeriodDays = wholeDaysBetween(existing.currentPeriodStart, existing.currentPeriodEnd);
  const newPeriodDays = wholeDaysBetween(paidAt, freshEnd);
  const oldDaily =
    oldPeriodDays > 0
      ? parseAmount(existingPrice.amount, "existing price").dividedBy(oldPeriodDays)
      : parseAmount("0", "zero");
  const newDaily = parseAmount(price.amount, "price").dividedBy(newPeriodDays);
  const { convertedDays } = prorateCryptoUpgrade(
    remainingDays,
    oldDaily.toFixed(),
    newDaily.toFixed(),
  );
  return {
    kind: "upgrade",
    endExisting: existing.subscriptionId,
    convertedDays,
    periodStart: paidAt,
    periodEnd: addDays(freshEnd, convertedDays),
  };
}
