// NotificationStream DO 的 SQLite 存储（fills 合并窗口、账户恢复进度、连接健康）。每次 `exec` 只放一条语句（建表除外）；
// 需要原子的多语句写由调用方用 `transactionSync` 包。窗口规则在 domain/fillWindows。
import type { FillIntentSink, FillStreamStore } from "../../application/fillStream";
import {
  fillIntentOfWindow,
  fillWindowDueAt,
  fillWindowFreshAfter,
  isFillAdmissible,
  type NotificationFill,
} from "../../domain/fillWindows";
import { NOTICE_TTL_MS } from "../../domain/pushKinds";

export type FillSqlValue = ArrayBuffer | string | number | null;
export type FillSqlRow = Record<string, FillSqlValue>;

/** Cloudflare `SqlStorage` 的子集（`ctx.storage.sql` 可直接传入）。 */
export interface FillSql {
  exec<T extends FillSqlRow = FillSqlRow>(
    query: string,
    ...bindings: FillSqlValue[]
  ): { toArray(): T[]; one(): T };
}

interface FillWindow extends FillSqlRow {
  id: string;
  account: string;
  coin: string;
  due_at: number;
}

export function initializeFillWindows(sql: FillSql): void {
  sql.exec(`CREATE TABLE IF NOT EXISTS seen (event_key TEXT PRIMARY KEY, occurred_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS windows (id TEXT PRIMARY KEY, account TEXT NOT NULL, coin TEXT NOT NULL, due_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS windows_due ON windows(due_at);
    CREATE TABLE IF NOT EXISTS members (event_key TEXT PRIMARY KEY, window_id TEXT NOT NULL, occurred_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS accounts (account TEXT PRIMARY KEY, enabled_at INTEGER NOT NULL, recovered_until INTEGER NOT NULL, recovery_needed INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS health (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
}

/** 收一批成交：按规则过滤、按 `eventKey` 持久去重，并进同账户同币种未到期的窗口（没有就开一个）。 */
export function recordNotificationFills(
  sql: FillSql,
  fills: readonly NotificationFill[],
  now: number,
): void {
  for (const fill of fills) {
    const account = sql
      .exec<{ enabled_at: number }>("SELECT enabled_at FROM accounts WHERE account=?", fill.account)
      .toArray()[0];
    if (!isFillAdmissible(fill, account?.enabled_at, now)) continue;
    if (
      sql
        .exec(
          "INSERT OR IGNORE INTO seen(event_key,occurred_at) VALUES (?,?) RETURNING event_key",
          fill.eventKey,
          fill.occurredAt,
        )
        .toArray().length === 0
    )
      continue;
    let window = sql
      .exec<FillWindow>(
        "SELECT * FROM windows WHERE account=? AND coin=? AND due_at>? ORDER BY due_at LIMIT 1",
        fill.account,
        fill.coin,
        now,
      )
      .toArray()[0];
    if (!window) {
      window = {
        id: crypto.randomUUID(),
        account: fill.account,
        coin: fill.coin,
        due_at: fillWindowDueAt(now),
      };
      sql.exec(
        "INSERT INTO windows VALUES (?,?,?,?)",
        window.id,
        window.account,
        window.coin,
        window.due_at,
      );
    }
    sql.exec("INSERT INTO members VALUES (?,?,?)", fill.eventKey, window.id, fill.occurredAt);
  }
}

/**
 * 到期窗口 → 每个窗口一条 fills 推送意图入 outbox（与 bot 意图同一条消费路径）。意图入表与删窗口同一事务（ADR-0330 §3）：
 * 要么都成要么都不成，投出交给 outbox 的 drain；重投仍是同一个 `intentId`，消费者按它去重。
 */
export function exportNotificationWindows(
  storage: FillStreamStorage,
  sink: FillIntentSink,
  owners: ReadonlyMap<string, string>,
  now: number,
): void {
  const { sql } = storage;
  const windows = sql
    .exec<FillWindow>("SELECT * FROM windows WHERE due_at<=? ORDER BY due_at LIMIT 100", now)
    .toArray();
  for (const window of windows) {
    const occurredAt = sql
      .exec<{ occurred_at: number | null }>(
        "SELECT MAX(occurred_at) AS occurred_at FROM members WHERE window_id=? AND occurred_at>?",
        window.id,
        fillWindowFreshAfter(now),
      )
      .one().occurred_at;
    const userId = owners.get(window.account);
    storage.transactionSync(() => {
      if (occurredAt !== null && userId !== undefined)
        sink.enqueue(
          fillIntentOfWindow({ windowId: window.id, userId, coin: window.coin, occurredAt }),
        );
      sql.exec("DELETE FROM members WHERE window_id=?", window.id);
      sql.exec("DELETE FROM windows WHERE id=?", window.id);
    });
  }
  sql.exec("DELETE FROM seen WHERE occurred_at<=?", now - NOTICE_TTL_MS);
}

/** DO 存储里 NotificationStream 要用的那部分（`ctx.storage` 可直接传入）。 */
export interface FillStreamStorage {
  readonly sql: FillSql;
  transactionSync<T>(fn: () => T): T;
}

/** fills 流的账户 / 恢复 / 健康状态读写（窗口之外的那部分 DO 状态）。 */
export function createFillStreamStore(storage: FillStreamStorage): FillStreamStore {
  const { sql } = storage;
  return {
    initialize: () => initializeFillWindows(sql),
    accounts: () =>
      sql
        .exec<{ account: string }>("SELECT account FROM accounts")
        .toArray()
        .map((r) => r.account),
    dropAccount(account: string): void {
      storage.transactionSync(() => {
        sql.exec(
          "DELETE FROM members WHERE window_id IN (SELECT id FROM windows WHERE account=?)",
          account,
        );
        sql.exec("DELETE FROM windows WHERE account=?", account);
        sql.exec("DELETE FROM seen WHERE event_key LIKE ?", `${account}|%`);
        sql.exec("DELETE FROM accounts WHERE account=?", account);
      });
    },
    upsertAccount(account: string, enabledAt: number): void {
      sql.exec(
        `INSERT INTO accounts(account,enabled_at,recovered_until) VALUES (?,?,?)
        ON CONFLICT(account) DO UPDATE SET enabled_at=excluded.enabled_at`,
        account,
        enabledAt,
        enabledAt,
      );
    },
    requireRecovery(account?: string): void {
      if (account === undefined) sql.exec("UPDATE accounts SET recovery_needed=recovery_needed+1");
      else
        sql.exec("UPDATE accounts SET recovery_needed=recovery_needed+1 WHERE account=?", account);
    },
    progress: (account: string) =>
      sql
        .exec<{ recovered_until: number; recovery_needed: number }>(
          "SELECT * FROM accounts WHERE account=?",
          account,
        )
        .one(),
    markRecovered(account: string, until: number, debt: number): void {
      sql.exec(
        "UPDATE accounts SET recovered_until=?,recovery_needed=0 WHERE account=? AND recovery_needed=?",
        until,
        account,
        debt,
      );
    },
    recoveringCount: () =>
      sql
        .exec<{ total: number }>("SELECT COUNT(*) AS total FROM accounts WHERE recovery_needed>0")
        .one().total,
    setConnection(online: boolean): void {
      sql.exec(
        "INSERT OR REPLACE INTO health VALUES ('connection',?)",
        online ? "online" : "reconnecting",
      );
    },
    setLastError(reason: string): void {
      sql.exec("INSERT OR REPLACE INTO health VALUES ('last_error',?)", reason);
    },
    clearLastError(): void {
      sql.exec("DELETE FROM health WHERE key='last_error'");
    },
    health(): { connection: string; error: string | null } {
      const rows = sql.exec<{ key: string; value: string }>("SELECT * FROM health").toArray();
      return {
        connection: rows.find((r) => r.key === "connection")?.value ?? "idle",
        error: rows.find((r) => r.key === "last_error")?.value ?? null,
      };
    },
    record(fills: readonly NotificationFill[], now: number): void {
      storage.transactionSync(() => recordNotificationFills(sql, fills, now));
    },
    exportDue: (sink: FillIntentSink, owners: ReadonlyMap<string, string>, now: number) =>
      exportNotificationWindows(storage, sink, owners, now),
    nextWindowDue: () =>
      sql.exec<{ due_at: number | null }>("SELECT MIN(due_at) AS due_at FROM windows").one().due_at,
  };
}
