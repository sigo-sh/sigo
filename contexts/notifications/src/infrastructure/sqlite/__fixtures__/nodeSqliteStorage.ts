import { DatabaseSync } from "node:sqlite";

import type { FillSqlRow, FillSqlValue, FillStreamStorage } from "../fillWindowStore";

/**
 * DO SQLite 的 node:sqlite 替身（Node ≥ 22.5 内置）：多语句 `exec` 无绑定时整段执行（建表）；`one()` 不是恰好一行就抛；
 * `transactionSync` 抛错即回滚并原样抛出。
 */
export function createNodeSqliteStorage(): FillStreamStorage {
  const db = new DatabaseSync(":memory:");
  return {
    sql: {
      exec<T extends FillSqlRow = FillSqlRow>(query: string, ...bindings: FillSqlValue[]) {
        let rows: T[] = [];
        if (
          bindings.length === 0 &&
          query
            .trim()
            .split(";")
            .filter((s) => s.trim()).length > 1
        )
          db.exec(query);
        else
          rows = db
            .prepare(query)
            .all(...bindings.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v)))
            .map((row) => ({ ...row }) as T);
        return {
          toArray: () => rows,
          one: () => {
            const [row] = rows;
            if (rows.length !== 1 || row === undefined)
              throw new Error(`expected exactly one row, got ${rows.length}`);
            return row;
          },
        };
      },
    },
    transactionSync<T>(fn: () => T): T {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
