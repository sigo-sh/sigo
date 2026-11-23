/**
 * Order History Status 文案（两壳共用，ADR-0331 §1）：主状态 + 细分原因 tooltip。
 *
 * 映射本身（原始 status → 主状态 / 原因 key）归 `@sigla/portfolio` 的
 * `presentHistoricalOrderStatus`，与官方前端 `hse` 同口径；本层只做本地化。
 * 用 `msg` + `i18n._`：本层是接收 `i18n` 的纯函数，非组件。
 */
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { HistoricalOrderStatus } from "../../application/account-activity/historicalOrderStatus";

const STATUS_MESSAGES: Readonly<Record<HistoricalOrderStatus, MessageDescriptor>> = {
  Open: msg({ message: "Open", context: "order-status" }),
  Filled: msg`Filled`,
  "Partially Filled": msg`Partially Filled`,
  Triggered: msg`Triggered`,
  Canceled: msg`Canceled`,
  "Margin Canceled": msg`Margin Canceled`,
  Rejected: msg`Rejected`,
};

/** 细分 status（HL 原始值）→ tooltip 说明。覆盖官方 `hse` 枚举全集。 */
const REASON_MESSAGES: Readonly<Record<string, MessageDescriptor>> = {
  marginCanceled: msg`Canceled due to insufficient margin.`,
  vaultWithdrawalCanceled: msg`Canceled because the vault owner withdrew funds.`,
  openInterestCapCanceled: msg`Canceled because the market reached its open interest cap.`,
  selfTradeCanceled: msg`Canceled to prevent a self-trade.`,
  reduceOnlyCanceled: msg`Canceled because a reduce-only order would not reduce the position.`,
  siblingFilledCanceled: msg`Canceled because the sibling TP/SL order was filled.`,
  delistedCanceled: msg`Canceled because the market was delisted.`,
  liquidatedCanceled: msg`Canceled because the position was liquidated.`,
  outcomeSettledCanceled: msg`Canceled because the outcome market was settled.`,
  scheduledCancel: msg`Canceled by a scheduled cancel (dead man's switch).`,
  internalCancel: msg`Canceled by the exchange.`,
  tickRejected: msg`Rejected: the price is not a valid tick.`,
  minTradeNtlRejected: msg`Rejected: the order value is below the minimum.`,
  perpMarginRejected: msg`Rejected: insufficient margin.`,
  reduceOnlyRejected: msg`Rejected: a reduce-only order would not reduce the position.`,
  badAloPxRejected: msg`Rejected: a post-only order would have matched immediately.`,
  iocCancelRejected: msg`Rejected: an IOC order could not be matched.`,
  badTriggerPxRejected: msg`Rejected: the trigger price is invalid.`,
  marketOrderNoLiquidityRejected: msg`Rejected: not enough liquidity for a market order.`,
  positionIncreaseAtOpenInterestCapRejected: msg`Rejected: the market is at its open interest cap.`,
  positionFlipAtOpenInterestCapRejected: msg`Rejected: the market is at its open interest cap.`,
  tooAggressiveAtOpenInterestCapRejected: msg`Rejected: the market is at its open interest cap.`,
  openInterestIncreaseRejected: msg`Rejected: the market is at its open interest cap.`,
  insufficientSpotBalanceRejected: msg`Rejected: insufficient spot balance.`,
  oracleRejected: msg`Rejected: the price is too far from the oracle price.`,
  perpMaxPositionRejected: msg`Rejected: the order exceeds the maximum position size.`,
  tooManyOpenOrdersRejected: msg`Rejected: too many open orders.`,
};

export function orderStatusLabel(status: HistoricalOrderStatus, i18n: I18n): string {
  return i18n._(STATUS_MESSAGES[status]);
}

/** 未知新 status：通用说明 + 原始值，主文案之外让用户仍能看见 HL 原值。 */
export function orderStatusReason(reason: string, i18n: I18n): string {
  const known = REASON_MESSAGES[reason];
  return known ? i18n._(known) : i18n._(msg`Status reported by Hyperliquid: ${reason}`);
}
