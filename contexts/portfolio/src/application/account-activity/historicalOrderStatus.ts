import type BigNumber from "bignumber.js";

/** 历史订单主状态（官方 Order History Status 列只出现这七种）。 */
export type HistoricalOrderStatus =
  | "Open"
  | "Filled"
  | "Partially Filled"
  | "Triggered"
  | "Canceled"
  | "Margin Canceled"
  | "Rejected";

export interface HistoricalOrderStatusPresentation {
  readonly status: HistoricalOrderStatus;
  /**
   * 细分原因 = HL 原始 status（壳按它查本地化说明；未知值壳兜底并带出原值）。
   * `null` = 裸 `open` / `filled` / `triggered` / `canceled` / `rejected`，官方无 tooltip。
   */
  readonly reason: string | null;
}

/** 官方 `hse` 里统一显示 `Canceled` 的细分 status（外加 `*Canceled` 后缀兜底）。 */
const CANCELED_REASONS: ReadonlySet<string> = new Set([
  "vaultWithdrawalCanceled",
  "openInterestCapCanceled",
  "selfTradeCanceled",
  "reduceOnlyCanceled",
  "siblingFilledCanceled",
  "delistedCanceled",
  "liquidatedCanceled",
  "outcomeSettledCanceled",
  "scheduledCancel",
  "internalCancel",
]);

/**
 * HL historicalOrders `status` → 官方前端 `hse` 映射（主文案 + 细分原因）。
 *
 * perps / spot / outcomes 三个来源共用：官方只看原始 status（filled 再看剩余 sz），
 * 所以一份映射同时管三个来源。
 * 字段语义：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid
 *
 * @param remainingSize 快照 `sz`：filled 行 ≠ 0 即部分成交。
 */
export function presentHistoricalOrderStatus(
  rawStatus: string,
  remainingSize: BigNumber,
): HistoricalOrderStatusPresentation {
  switch (rawStatus) {
    case "open":
      return { status: "Open", reason: null };
    case "triggered":
      return { status: "Triggered", reason: null };
    case "canceled":
      return { status: "Canceled", reason: null };
    case "rejected":
      return { status: "Rejected", reason: null };
    case "filled":
      return { status: remainingSize.isZero() ? "Filled" : "Partially Filled", reason: null };
    case "marginCanceled":
      return { status: "Margin Canceled", reason: rawStatus };
  }
  if (CANCELED_REASONS.has(rawStatus)) return { status: "Canceled", reason: rawStatus };
  // 官方枚举之外的新值：按后缀归组，原值进 tooltip，主文案不出驼峰拆词。
  if (/rejected$/i.test(rawStatus)) return { status: "Rejected", reason: rawStatus };
  if (/cancel(ed)?$/i.test(rawStatus)) return { status: "Canceled", reason: rawStatus };
  return { status: "Open", reason: rawStatus };
}
