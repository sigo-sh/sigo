import { DatabaseSync } from "node:sqlite";

import type { ResettableOwnerStorage, SqlCursor, SqlRow, SqlValue } from "../storage";

/**
 * DO SQLite 存储的 node:sqlite 替身（Node ≥ 22.5 内置，零原生依赖）。只模拟 OwnerStorage 用到的
 * 那部分 DO 语义：
 * - BLOB 收发是 ArrayBuffer（node:sqlite 原生是 Uint8Array）；
 * - 外键默认开启（DO SQLite 同）；
 * - `one()` 不是恰好一行就抛；
 * - `transactionSync` 抛错即回滚并把错误原样抛出；嵌套走 SAVEPOINT；
 * - `deleteAll` 删光所有表（DO 的 `deleteAll()` 连 SQL 表一并删）。
 */
export function createNodeSqliteOwnerStorage(): ResettableOwnerStorage & {
  readonly db: DatabaseSync;
} {
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true });
  let depth = 0;

  return {
    db,
    sql: {
      exec<T extends SqlRow = SqlRow>(query: string, ...bindings: SqlValue[]): SqlCursor<T> {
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
      const savepoint = `sp_${depth}`;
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
    deleteAll() {
      // 先删虚表（连带它的影子表），再删其余；关外键免得 DROP 的隐式 DELETE 撞约束。
      const tables = db
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY sql LIKE 'CREATE VIRTUAL%' DESC",
        )
        .all() as { name: string }[];
      db.exec("PRAGMA foreign_keys = OFF");
      for (const { name } of tables) db.exec(`DROP TABLE IF EXISTS "${name}"`);
      db.exec("PRAGMA foreign_keys = ON");
      return Promise.resolve();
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
