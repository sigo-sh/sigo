import type { BacktestDetailsStore } from "../../application/ports";
import type { BacktestDetails } from "../../domain/entities/strategy";
import type { ChunkBucket } from "../archive/chunkFormat";

// 回测大块结果的 R2 存储（spec §4）：一条回测一个 JSON 对象，键 `backtests/<回测 id>.json`。桶按环境隔离（staging /
// production 各一个），不和行情归档共用。只由所有者 DO 读写，读写都按回测 id——所有者隔离在 DO 那一层。

const keyOf = (backtestId: string) => `backtests/${backtestId}.json`;

function isDetails(value: unknown): value is BacktestDetails {
  if (typeof value !== "object" || value === null) return false;
  const { equityCurve, trades, fills, skippedOrders, notifications } = value as Record<
    string,
    unknown
  >;
  return (
    [equityCurve, trades, fills, skippedOrders].every(Array.isArray) &&
    (notifications === undefined || Array.isArray(notifications))
  );
}

export function createBacktestDetailsStore(bucket: ChunkBucket): BacktestDetailsStore {
  return {
    async save(backtestId, details) {
      await bucket.put(keyOf(backtestId), details);
    },
    async load(backtestId) {
      const value = await bucket.get(keyOf(backtestId));
      if (value === null) return null;
      if (!isDetails(value)) throw new Error(`backtest details ${backtestId} are malformed`);
      return value;
    },
  };
}
