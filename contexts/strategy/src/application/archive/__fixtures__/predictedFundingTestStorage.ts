import type { PredictedFundingStorage } from "../../../infrastructure/sqlite/predictedFundingBuffer";
import type { StrategyStorage } from "../../../infrastructure/sqlite/sqlStorage";

/** Node 池模拟 DO 的同步 KV 接口，快照和权重仍然落同一个 SQLite。 */
export function predictedFundingTestStorage(storage: StrategyStorage): PredictedFundingStorage {
  const { sql } = storage;
  sql.exec("CREATE TABLE test_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  return {
    transactionSync: (callback) => storage.transactionSync(callback),
    kv: {
      get<T>(key: string) {
        const [row] = sql
          .exec<{ value: string }>("SELECT value FROM test_kv WHERE key = ?", key)
          .toArray();
        return row === undefined ? undefined : (JSON.parse(row.value) as T);
      },
      list<T>({
        prefix,
        start = prefix,
        end = prefix + "\uffff",
        limit = -1,
      }: {
        prefix: string;
        start?: string;
        end?: string;
        limit?: number;
      }) {
        return sql
          .exec<{ key: string; value: string }>(
            "SELECT key, value FROM test_kv WHERE key >= ? AND key < ? ORDER BY key LIMIT ?",
            start,
            end,
            limit,
          )
          .toArray()
          .map(({ key, value }): [string, T] => [key, JSON.parse(value) as T]);
      },
      put(key, value) {
        sql.exec(
          "INSERT OR REPLACE INTO test_kv (key, value) VALUES (?, ?)",
          key,
          JSON.stringify(value),
        );
      },
      delete(key) {
        return (
          sql.exec("DELETE FROM test_kv WHERE key = ? RETURNING key", key).toArray().length > 0
        );
      },
    },
  };
}
