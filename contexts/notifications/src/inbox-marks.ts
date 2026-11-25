import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  inboxEntryIdentity,
  type InboxEntry,
  type InboxEntryIdentity,
  type InboxMark,
  type InboxMarkAction,
  type InboxRequest,
  type InboxResolution,
  type TerminalInbox,
  type TerminalReference,
} from "@sigo/terminals/contract";
import { z } from "zod";

/** Agent 投影：当前快照与变化通知（由 terminals 的 AgentProjection 提供）。 */
export interface InboxSource {
  current():
    | { inbox: TerminalInbox; resolve(target: InboxRequest | TerminalReference): InboxResolution }
    | undefined;
  subscribe(listener: () => void): () => void;
}

/** 「1 小时后提醒」。 */
export const SNOOZE_MS: number = 60 * 60 * 1000;
/** 查看别的进程（桌面主进程与 Companion 共用这份文件）有没有写入的间隔。 */
const WATCH_MS = 500;

const rowSchema = z.object({
  coreId: z.string(),
  address: z.string(),
  kind: z.enum(["read", "snooze", "mute"]),
  createdAt: z.number().int().nullable(),
  turn: z.number().int().nullable(),
  state: z.string().nullable(),
  since: z.number().int().nullable(),
  until: z.number().int().nullable(),
  fired: z.number().int(),
});
type MarkRow = z.infer<typeof rowSchema>;

function terminalKey({ coreId, address }: { coreId: string; address: string }) {
  return JSON.stringify([coreId, address]);
}

/** 标记行记下的身份与条目当前身份一致（已读、稍后提醒按它算）。 */
function sameIdentity(row: MarkRow, entry: InboxEntryIdentity) {
  return (
    row.createdAt === entry.createdAt &&
    row.turn === entry.turn &&
    row.state === entry.state &&
    row.since === entry.since
  );
}

export interface InboxMarksOptions {
  /** 稍后提醒的时长，默认 1 小时。 */
  snoozeMs?: number;
  now?: () => number;
}

/**
 * 环境侧的 Inbox 标记（已读、稍后提醒、静音），存在 `notifications.sqlite` 的 `inbox_marks`。
 * 每个终端每种标记最多一行，新标记覆盖旧标记。Companion 与桌面主进程各开一个连接；
 * 有人订阅时按 `PRAGMA data_version` 发现另一进程的写入，所有受信设备看到同一份标记。
 */
export class InboxMarks {
  readonly #db: DatabaseSync;
  readonly #environmentId: string;
  readonly #snoozeMs: number;
  readonly #now: () => number;
  readonly #listeners = new Set<() => void>();
  #watch: ReturnType<typeof setInterval> | undefined;
  #version: unknown;
  #rows: MarkRow[] | undefined;

  constructor(directory: string, environmentId: string, options: InboxMarksOptions = {}) {
    this.#environmentId = environmentId;
    this.#snoozeMs = options.snoozeMs ?? SNOOZE_MS;
    this.#now = options.now ?? Date.now;
    this.#db = new DatabaseSync(join(directory, "notifications.sqlite"));
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS inbox_marks (
        core_id TEXT NOT NULL, address TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('read', 'snooze', 'mute')),
        created_at INTEGER, turn INTEGER, state TEXT, since INTEGER,
        until INTEGER, fired INTEGER NOT NULL DEFAULT 0, marked_at INTEGER NOT NULL,
        PRIMARY KEY (core_id, address, kind)
      );
    `);
    this.#version = this.#dataVersion();
  }

  /** 记一次用户操作。已读与稍后提醒记条目身份，静音记终端；稍后提醒的到点时间由环境算，不信客户端时钟。 */
  mark(action: InboxMarkAction, entry: InboxEntryIdentity): void {
    const { coreId, address } = entry.reference;
    if (action === "unmute") {
      this.#db
        .prepare("DELETE FROM inbox_marks WHERE core_id = ? AND address = ? AND kind = 'mute'")
        .run(coreId, address);
    } else {
      const now = this.#now();
      const identity = action === "mute" ? [entry.createdAt, null, null, null] : identityOf(entry);
      this.#db
        .prepare(
          `INSERT OR REPLACE INTO inbox_marks
             (core_id, address, kind, created_at, turn, state, since, until, fired, marked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        )
        .run(
          coreId,
          address,
          action,
          ...identity,
          action === "snooze" ? now + this.#snoozeMs : null,
          now,
        );
    }
    this.#changed();
  }

  /** 给投影里的条目套上标记；只看行与条目，不看时钟（到点由 `settle` 写回）。 */
  decorate(inbox: TerminalInbox): TerminalInbox {
    const rows = this.#load();
    if (!rows.length) return inbox;
    const byTerminal = new Map<string, MarkRow[]>();
    for (const row of rows) {
      const key = terminalKey(row);
      byTerminal.set(key, [...(byTerminal.get(key) ?? []), row]);
    }
    return {
      ...inbox,
      entries: inbox.entries.map((entry) => {
        const marks = byTerminal.get(terminalKey(entry.reference));
        return marks ? { ...entry, mark: markOf(entry, marks) } : entry;
      }),
    };
  }

  /** 带标记的 Inbox 来源：投影变化或标记变化都通知。 */
  marked(source: InboxSource): InboxSource {
    return {
      current: () => {
        const projected = source.current();
        return projected && { ...projected, inbox: this.decorate(projected.inbox) };
      },
      subscribe: (listener) => {
        const offSource = source.subscribe(listener);
        const offMarks = this.subscribe(listener);
        return () => {
          offSource();
          offMarks();
        };
      },
    };
  }

  /** 标记变化（本进程或另一进程写入）后调用 listener；返回取消订阅。 */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    this.#watch ??= setInterval(() => {
      const version = this.#dataVersion();
      if (version === this.#version) return;
      this.#version = version;
      this.#rows = undefined;
      this.#notify();
    }, WATCH_MS);
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size || !this.#watch) return;
      clearInterval(this.#watch);
      this.#watch = undefined;
    };
  }

  /**
   * 按投影收拾标记：到点的稍后提醒，请求仍有效就回到未读并留下「已提醒」，否则丢掉；
   * 终端已结束（core 在、终端不在）的标记全部删除，静音随之失效。core 断开时不动。
   */
  settle(source: InboxSource): void {
    const projected = source.current();
    if (!projected) return;
    const now = this.#now();
    const entries = new Map(
      projected.inbox.entries.map((entry) => [terminalKey(entry.reference), entry]),
    );
    const remove = this.#db.prepare(
      "DELETE FROM inbox_marks WHERE core_id = ? AND address = ? AND kind = ?",
    );
    const fire = this.#db.prepare(
      "UPDATE inbox_marks SET fired = 1 WHERE core_id = ? AND address = ? AND kind = 'snooze'",
    );
    let changed = false;
    for (const row of this.#load()) {
      const entry = entries.get(terminalKey(row));
      const gone =
        !entry &&
        projected.resolve({
          environmentId: this.#environmentId,
          coreId: row.coreId,
          address: row.address,
        }).status === "terminal_unavailable";
      if (gone) {
        remove.run(row.coreId, row.address, row.kind);
        changed = true;
        continue;
      }
      if (row.kind !== "snooze" || !entry) continue;
      const current = sameIdentity(row, entry);
      if (row.fired ? !current : row.until !== null && row.until <= now && !current) {
        // 到点时请求已经变了（被处理、换了 turn），或补推之后条目又变了：这次提醒作废。
        remove.run(row.coreId, row.address, "snooze");
        changed = true;
      } else if (!row.fired && row.until !== null && row.until <= now) {
        fire.run(row.coreId, row.address);
        const read = this.#load().find(
          (other) => other.kind === "read" && terminalKey(other) === terminalKey(row),
        );
        if (read && sameIdentity(read, entry)) remove.run(row.coreId, row.address, "read");
        changed = true;
      }
    }
    if (changed) this.#changed();
  }

  /**
   * 最早一个还没到点的稍后提醒。已过点却没处理的（条目所在 core 断开）不算，等投影变化再收拾。
   */
  nextDue(): number | undefined {
    const now = this.#now();
    const due = this.#load()
      .filter(({ kind, fired, until }) => kind === "snooze" && !fired && until !== null)
      .map(({ until }) => until ?? 0)
      .filter((until) => until > now);
    return due.length ? Math.min(...due) : undefined;
  }

  /** 跟着投影与标记收拾标记，并在最早的稍后提醒到点时醒来。 */
  async run(source: InboxSource, signal: AbortSignal): Promise<void> {
    let wake = new AbortController();
    const poke = () => wake.abort();
    const offSource = source.subscribe(poke);
    const offMarks = this.subscribe(poke);
    try {
      while (!signal.aborted) {
        wake = new AbortController();
        this.settle(source);
        const due = this.nextDue();
        await sleep(due === undefined ? undefined : due - this.#now() + 1, signal, wake.signal);
      }
    } finally {
      offSource();
      offMarks();
    }
  }

  close(): void {
    if (this.#watch) clearInterval(this.#watch);
    this.#watch = undefined;
    this.#listeners.clear();
    this.#db.close();
  }

  #load(): MarkRow[] {
    this.#rows ??= this.#db
      .prepare(
        `SELECT core_id AS coreId, address, kind, created_at AS createdAt, turn, state, since,
           until, fired
         FROM inbox_marks`,
      )
      .all()
      .map((row) => rowSchema.parse(row));
    return this.#rows;
  }

  #dataVersion(): unknown {
    return this.#db.prepare("PRAGMA data_version").get()?.data_version;
  }

  #changed() {
    this.#rows = undefined;
    this.#version = this.#dataVersion();
    this.#notify();
  }

  #notify() {
    for (const listener of this.#listeners) listener();
  }
}

function identityOf(entry: InboxEntryIdentity) {
  const { createdAt, turn, state, since } = inboxEntryIdentity(entry);
  return [createdAt, turn, state, since];
}

function markOf(entry: InboxEntry, rows: readonly MarkRow[]): InboxMark {
  const find = (kind: MarkRow["kind"]) => rows.find((row) => row.kind === kind);
  const read = find("read");
  const snooze = find("snooze");
  const mute = find("mute");
  const snoozed = snooze && sameIdentity(snooze, entry) ? snooze : undefined;
  return {
    read: !!read && sameIdentity(read, entry),
    snoozedUntil: snoozed && !snoozed.fired ? snoozed.until : null,
    remindedAt: snoozed?.fired ? snoozed.until : null,
    muted: !!mute && mute.createdAt === entry.createdAt,
  };
}

function sleep(ms: number | undefined, signal: AbortSignal, wake: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = ms === undefined ? undefined : setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      wake.removeEventListener("abort", done);
      resolve();
    }
    if (signal.aborted || wake.aborted) return done();
    signal.addEventListener("abort", done, { once: true });
    wake.addEventListener("abort", done, { once: true });
  });
}
