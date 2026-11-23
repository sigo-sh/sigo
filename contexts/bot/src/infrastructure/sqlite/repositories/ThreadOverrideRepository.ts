import { isoTime } from "@sigla/do-sqlite";

import type { ThreadOverrideRecord } from "../../../domain/entities/threadOverride";
import type { RepositoryContext } from "./context";

type OverrideRow = {
  message_id: string;
  body: string | null;
  edited_at: string | null;
  removed_at: string | null;
};

/** 一次编辑 / 撤回的结果：墓碑已经存在时拒绝（撤回不可逆，编辑不能把墓碑改活）。 */
export type ThreadOverrideWriteResult =
  | { readonly ok: true; readonly record: ThreadOverrideRecord }
  | { readonly ok: false; readonly error: "already_removed" };

const toRecord = (row: OverrideRow): ThreadOverrideRecord => ({
  messageId: row.message_id,
  body: row.body,
  editedAt: row.edited_at,
  removedAt: row.removed_at,
});

/**
 * `bot_thread_overrides`（SIG-256，schema v3）：线程消息的编辑 / 撤回覆写，按 message id 一行。
 * 消息本体不在这里（仍在 Think session），本表只被读出时的投影使用。撤回后正文置 NULL，墓碑不可再编辑。
 */
export class ThreadOverrideRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 编辑一条消息的正文；墓碑已存在 → `already_removed`，不写。多次编辑覆盖上一版正文。 */
  edit(botId: string, messageId: string, body: string): ThreadOverrideWriteResult {
    return this.ctx.storage.transactionSync((): ThreadOverrideWriteResult => {
      const existing = this.get(botId, messageId);
      if (existing?.removedAt != null) return { ok: false, error: "already_removed" };
      const editedAt = isoTime(this.ctx.now());
      this.ctx.storage.sql.exec(
        `INSERT INTO bot_thread_overrides (bot_id, message_id, body, edited_at, removed_at)
         VALUES (?, ?, ?, ?, NULL)
         ON CONFLICT (bot_id, message_id) DO UPDATE
           SET body = excluded.body, edited_at = excluded.edited_at`,
        botId,
        messageId,
        body,
        editedAt,
      );
      return {
        ok: true,
        record: {
          messageId,
          body,
          editedAt,
          removedAt: null,
        },
      };
    });
  }

  /** 撤回一条消息：正文置 NULL，记墓碑时刻；已撤回 → `already_removed`。 */
  remove(botId: string, messageId: string): ThreadOverrideWriteResult {
    return this.ctx.storage.transactionSync((): ThreadOverrideWriteResult => {
      const existing = this.get(botId, messageId);
      if (existing?.removedAt != null) return { ok: false, error: "already_removed" };
      const removedAt = isoTime(this.ctx.now());
      this.ctx.storage.sql.exec(
        `INSERT INTO bot_thread_overrides (bot_id, message_id, body, edited_at, removed_at)
         VALUES (?, ?, NULL, ?, ?)
         ON CONFLICT (bot_id, message_id) DO UPDATE
           SET body = NULL, removed_at = excluded.removed_at`,
        botId,
        messageId,
        existing?.editedAt ?? null,
        removedAt,
      );
      return {
        ok: true,
        record: {
          messageId,
          body: null,
          editedAt: existing?.editedAt ?? null,
          removedAt,
        },
      };
    });
  }

  /** 这些消息的覆写（id 列表经 `json_each` 一个绑定参数传入）；没有覆写的不在 map 里。 */
  of(botId: string, messageIds: readonly string[]): ReadonlyMap<string, ThreadOverrideRecord> {
    if (messageIds.length === 0) return new Map();
    const rows = this.ctx.storage.sql
      .exec<OverrideRow>(
        `SELECT message_id, body, edited_at, removed_at FROM bot_thread_overrides
         WHERE bot_id = ? AND message_id IN (SELECT value FROM json_each(?))`,
        botId,
        JSON.stringify(messageIds),
      )
      .toArray();
    return new Map(rows.map((row) => [row.message_id, toRecord(row)]));
  }

  private get(botId: string, messageId: string): ThreadOverrideRecord | null {
    const [row] = this.ctx.storage.sql
      .exec<OverrideRow>(
        `SELECT message_id, body, edited_at, removed_at FROM bot_thread_overrides
         WHERE bot_id = ? AND message_id = ?`,
        botId,
        messageId,
      )
      .toArray();
    return row === undefined ? null : toRecord(row);
  }
}
