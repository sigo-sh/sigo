import { isoTime } from "@sigla/do-sqlite";

import type { ThreadHead } from "../../../domain/calculators/threadSync";
import type { RepositoryContext } from "./context";

/**
 * `thread_heads` + `thread_versions`（SIGLA-1896，schema v16）：线程增量同步的版本号。bump 的来源在 apps/bot：Think 的
 * `message` 事件、审批结算（回执锚点）、Run 收尾（首尾消息）；reset / transcript 事件记重置点。
 */
export class ThreadVersionRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 没 bump 过 = 0 / 0。 */
  head(botId: string): ThreadHead {
    const [row] = this.ctx.storage.sql
      .exec<{ version: number; reset_version: number }>(
        "SELECT version, reset_version FROM bot_thread_heads WHERE bot_id = ?",
        botId,
      )
      .toArray();
    return row === undefined
      ? { version: 0, resetVersion: 0 }
      : { version: row.version, resetVersion: row.reset_version };
  }

  /**
   * 计数器 +1，这些消息升到新版本；回新版本号。空列表不动计数器，回当前版本。
   * `source: "think"`（Think 落盘事件）首次插入时记下消息进线程的时刻（schema v17）；已有行的时刻不再改。
   */
  bump(botId: string, messageIds: readonly string[], source: "think" | "projection"): number {
    if (messageIds.length === 0) return this.head(botId).version;
    const createdAt = source === "think" ? isoTime(this.ctx.now()) : null;
    return this.ctx.storage.transactionSync(() => {
      const version = this.advance(botId);
      for (const messageId of new Set(messageIds)) {
        this.ctx.storage.sql.exec(
          `INSERT INTO bot_thread_versions (bot_id, message_id, version, created_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (bot_id, message_id) DO UPDATE SET version = excluded.version`,
          botId,
          messageId,
          version,
          createdAt,
        );
      }
      return version;
    });
  }

  /** 这些消息进线程的时刻（有记录的才在表里）。id 列表经 `json_each` 一个绑定参数传入（DO SQLite 绑定参数上限 100）。 */
  createdAtOf(botId: string, messageIds: readonly string[]): ReadonlyMap<string, string> {
    if (messageIds.length === 0) return new Map();
    const rows = this.ctx.storage.sql
      .exec<{ message_id: string; created_at: string }>(
        `SELECT message_id, created_at FROM bot_thread_versions
         WHERE bot_id = ? AND created_at IS NOT NULL
           AND message_id IN (SELECT value FROM json_each(?))`,
        botId,
        JSON.stringify(messageIds),
      )
      .toArray();
    return new Map(rows.map((row) => [row.message_id, row.created_at]));
  }

  /** 线程被重置（Think reset / transcript）：计数器 +1 并记为重置点，早于它的游标一律 reset。 */
  markReset(botId: string): number {
    return this.ctx.storage.transactionSync(() => {
      const version = this.advance(botId);
      this.ctx.storage.sql.exec(
        "UPDATE bot_thread_heads SET reset_version = ? WHERE bot_id = ?",
        version,
        botId,
      );
      return version;
    });
  }

  /** 版本号大于 `since` 的消息 id，按版本先后、至多 `limit` 条（走 `(bot_id, version)` 索引）。 */
  changedSince(botId: string, since: number, limit: number): string[] {
    return this.ctx.storage.sql
      .exec<{ message_id: string }>(
        `SELECT message_id FROM bot_thread_versions WHERE bot_id = ? AND version > ?
         ORDER BY version, message_id LIMIT ?`,
        botId,
        since,
        limit,
      )
      .toArray()
      .map((row) => row.message_id);
  }

  private advance(botId: string): number {
    return this.ctx.storage.sql
      .exec<{ version: number }>(
        `INSERT INTO bot_thread_heads (bot_id, version) VALUES (?, 1)
         ON CONFLICT (bot_id) DO UPDATE SET version = version + 1
         RETURNING version`,
        botId,
      )
      .one().version;
  }
}
