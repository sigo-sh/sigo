import { createRequire } from "node:module";

import type {
  ChannelStorage,
  SqlCursor,
  SqlRow,
  SqlValue,
} from "../infrastructure/sqlite/sqlStorage";

/** `node:sqlite` 里本文件用到的最小面：壳 tsc 的 `@types/node` 版本不一，不能靠静态 import 取类型（运行期恒为 Node ≥ 22.5）。 */
interface SqliteStatement {
  all(...params: unknown[]): Record<string, unknown>[];
}
interface SqliteDatabase {
  prepare(query: string): SqliteStatement;
  exec(query: string): void;
}
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (
    path: string,
    options: { enableForeignKeyConstraints: boolean },
  ) => SqliteDatabase;
};

/**
 * DO SQLite 的 node:sqlite 替身（Node ≥ 22.5 内置，做法同 contexts/strategy 的同名夹具）。只模拟本包用到的
 * DO 语义：外键开启；`one()` 不是恰好一行就抛；`transactionSync` 抛错即回滚并原样抛出。
 */
export function createNodeSqliteStorage(): ChannelStorage {
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true });
  return {
    sql: {
      exec<T extends SqlRow = SqlRow>(query: string, ...bindings: SqlValue[]): SqlCursor<T> {
        const params = bindings.map((value) =>
          value instanceof ArrayBuffer ? new Uint8Array(value) : value,
        );
        const rows = db
          .prepare(query)
          .all(...params)
          .map((row) => ({ ...row }) as T);
        return {
          toArray: () => rows,
          one: () => {
            const [row] = rows;
            if (rows.length !== 1 || row === undefined) {
              throw new Error(`expected exactly one row, got ${rows.length}`);
            }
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
