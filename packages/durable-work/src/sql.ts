// DO SQLite 与 alarm 的最小结构端口：Cloudflare `SqlStorage` / `DurableObjectStorage` 的子集
// （https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/），`ctx.storage.sql` / `ctx.storage` 可直接传入，
// 本包因此不依赖 `@cloudflare/workers-types`。
//
// 约定同各 context 的 `sqlStorage.ts`：每次 `exec` 只放一条语句；事务由调用方用 `transactionSync` 包。

export type SqlValue = ArrayBuffer | string | number | null;
export type SqlRow = Record<string, SqlValue>;

export interface DurableSql {
  exec<T extends SqlRow = SqlRow>(query: string, ...bindings: SqlValue[]): { toArray(): T[] };
}

/** DO 的 alarm 端口（同一时刻每个 DO 只有一个 alarm）。 */
export interface AlarmStorage {
  setAlarm(scheduledTime: number): Promise<void>;
  deleteAlarm(): Promise<void>;
}

/**
 * 跨 Worker 的 trace 载体（ADR-0317 §4：`{ sentryTrace, baggage }`）。
 * SIG-55 还没落 `packages/observability`，这里先声明同形状的结构类型；SIG-55 落地后改为
 * `import type { TraceCarrier } from "@sigla/observability"` 并删掉本声明。
 */
export interface TraceCarrier {
  readonly sentryTrace: string;
  readonly baggage: string;
}

/** 只记异常类名，不记 message 原文（ADR-0317 §5）。 */
export function errorClassOf(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}
