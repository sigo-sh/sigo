// DO SQLite 存储的最小端口。形状照 Cloudflare `DurableObjectStorage` 的子集（`sql.exec` +
// `transactionSync`，https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/），
// `ctx.storage` 可直接传入；消费方因此不依赖 `@cloudflare/workers-types`，单测换 `@sigla/do-sqlite/testing` 的 node:sqlite 替身。
//
// 约定：每次 `exec` 只放一条语句（替身与 DO 行为一致的最大公约数）；事务只走 `transactionSync`——
// DO 的 `sql.exec()` 不能执行 `BEGIN` / `SAVEPOINT`。

export type SqlValue = ArrayBuffer | string | number | null;
export type SqlRow = Record<string, SqlValue>;

export interface SqlCursor<T extends SqlRow> {
  toArray(): T[];
  one(): T;
}

export interface SqlExecutor {
  exec<T extends SqlRow = SqlRow>(query: string, ...bindings: SqlValue[]): SqlCursor<T>;
}

export interface OwnerStorage {
  readonly sql: SqlExecutor;
  transactionSync<T>(fn: () => T): T;
}

/** 能整库清空的存储（DO 的 `deleteAll()` 连 SQL 表一并删）：只给旧版 schema 重置用（见 `resetLegacyStorage`）。 */
export interface ResettableOwnerStorage extends OwnerStorage {
  deleteAll(): Promise<void>;
}
