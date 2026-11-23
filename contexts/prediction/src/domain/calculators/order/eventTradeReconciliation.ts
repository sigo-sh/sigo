/** Event trade 的 REST/RTDS transaction-group 对账（ADR-0090 / #72）。 */
import type { PredictionEventTrade } from "../../entities/PredictionEventTrade";

export interface EventTradeReconciliation {
  readonly trades: readonly PredictionEventTrade[];
  readonly hasIdentityCollision: boolean;
  /** 仍有尚未被 REST 索引、需要继续对账的 RTDS transaction。 */
  readonly hasOptimisticTrades: boolean;
}

/**
 * 观测指纹只用于同源 exact duplicate 幂等与排序，刻意不命名为 trade id。
 * timestamp 跨源会漂移，不能进入跨源 join。
 */
export function eventTradeObservedFingerprint(trade: PredictionEventTrade): string {
  return [
    trade.transactionHash.toLowerCase(),
    trade.assetId,
    trade.proxyWallet?.toLowerCase() ?? "",
    trade.side,
    trade.price.toFixed(),
    trade.size.toFixed(),
  ].join("|");
}

/**
 * 仅供 React 在当前已对账列表中保持行实例稳定；包含展示字段以区分 observed fingerprint collision。
 * 它不是协议 row id，也不能用于跨源 join 或持久化。
 */
export function eventTradeRenderKey(trade: PredictionEventTrade): string {
  return [
    eventTradeObservedFingerprint(trade),
    trade.timestamp.toFixed(),
    JSON.stringify(trade.displayName),
    trade.avatarUrl ?? "",
    trade.marketTitle,
    trade.outcome,
  ].join("|");
}

function isExactDuplicate(left: PredictionEventTrade, right: PredictionEventTrade): boolean {
  return (
    left.proxyWallet === right.proxyWallet &&
    JSON.stringify(left.displayName) === JSON.stringify(right.displayName) &&
    left.avatarUrl === right.avatarUrl &&
    left.side === right.side &&
    left.assetId === right.assetId &&
    left.price.eq(right.price) &&
    left.size.eq(right.size) &&
    left.timestamp.eq(right.timestamp) &&
    left.marketTitle === right.marketTitle &&
    left.outcome === right.outcome &&
    left.transactionHash.toLowerCase() === right.transactionHash.toLowerCase()
  );
}

function dedupeSource(trades: readonly PredictionEventTrade[]): EventTradeReconciliation {
  const byFingerprint = new Map<string, PredictionEventTrade[]>();
  const unique: PredictionEventTrade[] = [];
  let hasIdentityCollision = false;

  for (const trade of trades) {
    const fingerprint = eventTradeObservedFingerprint(trade);
    const observed = byFingerprint.get(fingerprint) ?? [];
    if (observed.some((candidate) => isExactDuplicate(candidate, trade))) continue;
    if (observed.length > 0) hasIdentityCollision = true;
    observed.push(trade);
    byFingerprint.set(fingerprint, observed);
    unique.push(trade);
  }
  return { trades: unique, hasIdentityCollision, hasOptimisticTrades: false };
}

function compareEventTrades(left: PredictionEventTrade, right: PredictionEventTrade): number {
  const timestampOrder = right.timestamp.comparedTo(left.timestamp) ?? 0;
  if (timestampOrder !== 0) return timestampOrder;
  const transactionOrder = left.transactionHash
    .toLowerCase()
    .localeCompare(right.transactionHash.toLowerCase());
  if (transactionOrder !== 0) return transactionOrder;
  return eventTradeObservedFingerprint(left).localeCompare(eventTradeObservedFingerprint(right));
}

export function reconcileEventTrades(
  restTrades: readonly PredictionEventTrade[],
  liveTrades: readonly PredictionEventTrade[],
): EventTradeReconciliation {
  const rest = dedupeSource(restTrades);
  const live = dedupeSource(liveTrades);
  const indexedTransactions = new Set(
    rest.trades.map((trade) => trade.transactionHash.toLowerCase()),
  );
  const optimistic = live.trades.filter(
    (trade) => !indexedTransactions.has(trade.transactionHash.toLowerCase()),
  );
  return {
    trades: [...rest.trades, ...optimistic].sort(compareEventTrades),
    hasIdentityCollision: rest.hasIdentityCollision || live.hasIdentityCollision,
    hasOptimisticTrades: optimistic.length > 0,
  };
}
