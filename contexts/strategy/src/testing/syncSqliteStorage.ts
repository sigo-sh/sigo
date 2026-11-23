import type {
  SqlCursor,
  SqlRow,
  SqlValue,
  StrategyStorage,
} from "../infrastructure/sqlite/sqlStorage";

/** node:sqlite `DatabaseSync` 里本适配用到的那几样（结构类型：本文件不 import `node:sqlite`，workerd 也能加载）。 */
export interface SyncSqliteDatabase {
  prepare(query: string): { all(...params: (Uint8Array | string | number | null)[]): unknown[] };
  exec(sql: string): void;
}

/**
 * 同步 SQLite（node:sqlite 的 `DatabaseSync`，由调用方构造后传进来）→ DO SQLite 的存储替身。只模拟本包用到的 DO 语义：
 * `one()` 不是恰好一行就抛；`transactionSync` 抛错即回滚并原样抛出。
 */
export function syncSqliteStorage(db: SyncSqliteDatabase): StrategyStorage {
  return {
    sql: {
      exec<T extends SqlRow = SqlRow>(query: string, ...bindings: SqlValue[]): SqlCursor<T> {
        const params = bindings.map((value) =>
          value instanceof ArrayBuffer ? new Uint8Array(value) : value,
        );
        const rows = db
          .prepare(query)
          .all(...params)
          .map((row) => ({ ...(row as T) }));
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
