// SocialDirectConversation DO 存储的最小端口：Cloudflare `DurableObjectStorage` 的子集（`sql.exec` + `transactionSync`，
// https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/），`ctx.storage` 可直接传入，context 包因此不依赖
// `@cloudflare/workers-types`。形状与 `contexts/bot` / `contexts/strategy` 的同名端口一致（各 context 自持，不互引）。
//
// 约定：每次 `exec` 只放一条语句；事务只走 `transactionSync`（DO 的 `sql.exec()` 不能执行 `BEGIN` / `SAVEPOINT`）。

export type SqlValue = ArrayBuffer | string | number | null;
export type SqlRow = Record<string, SqlValue>;

export interface SqlCursor<T extends SqlRow> {
  toArray(): T[];
  one(): T;
}

export interface SqlExecutor {
  exec<T extends SqlRow = SqlRow>(query: string, ...bindings: SqlValue[]): SqlCursor<T>;
}

export interface ChannelStorage {
  readonly sql: SqlExecutor;
  transactionSync<T>(fn: () => T): T;
}
