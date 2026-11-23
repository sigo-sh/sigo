// 所有者存储的 node:sqlite 适配（SIGLA-2021：nightly 召回段在 node 侧把冻结快照灌进生产回读索引）。只模拟 OwnerStorage 用到的
// 那部分 DO 语义（同 contexts/bot 单测的替身）：BLOB 收发是 ArrayBuffer、外键默认开、`one()` 不是恰好一行就抛、`transactionSync`
// 抛错即回滚、嵌套走 SAVEPOINT。只给 node 侧（unit 项目）用。
import { DatabaseSync } from "node:sqlite";

import type { OwnerStorage, SqlRow, SqlValue } from "@sigla/bot/server";

export function createNodeOwnerStorage(): OwnerStorage {
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true });
  let depth = 0;
  return {
    sql: {
      exec<T extends SqlRow = SqlRow>(query: string, ...bindings: SqlValue[]) {
        const params = bindings.map((value) =>
          value instanceof ArrayBuffer ? new Uint8Array(value) : value,
        );
        const rows = db
          .prepare(query)
          .all(...params)
          .map((row) => normalizeRow(row as Record<string, unknown>) as T);
        return {
          toArray: () => rows,
          one: () => {
            if (rows.length !== 1) throw new Error(`expected exactly one row, got ${rows.length}`);
            return rows[0]!;
          },
        };
      },
    },
    transactionSync<T>(fn: () => T): T {
      const savepoint = `sp_${String(depth)}`;
      db.exec(depth === 0 ? "BEGIN" : `SAVEPOINT ${savepoint}`);
      depth += 1;
      try {
        const result = fn();
        depth -= 1;
        db.exec(depth === 0 ? "COMMIT" : `RELEASE ${savepoint}`);
        return result;
      } catch (error) {
        depth -= 1;
        db.exec(depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
        throw error;
      }
    },
  };
}

function normalizeRow(row: Record<string, unknown>): SqlRow {
  const out: SqlRow = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = value instanceof Uint8Array ? value.slice().buffer : (value as SqlValue);
  }
  return out;
}
