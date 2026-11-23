import { isoTime } from "@sigla/do-sqlite";

import type { ArchiveLocation } from "../../../../domain/entities/threadArchive";
import type { RepositoryContext } from "../context";

/** 搬进一代时每条消息的索引行（根 → 叶，序号按数组下标）。 */
export interface ArchiveIndexRow {
  readonly messageId: string;
  readonly parentId: string | null;
  readonly role: string;
  /** Think 行的落盘时刻（ISO）。 */
  readonly recordedAt: string;
}

type LocationRow = { message_id: string; generation: number; ordinal: number };

const toLocation = (row: LocationRow): ArchiveLocation => ({
  messageId: row.message_id,
  generation: row.generation,
  ordinal: row.ordinal,
});

/**
 * `bot_archive_messages` / `bot_archive_purges`（SIG-138，ADR-0328 §1 §3）：冷归档的位置索引——哪条消息在哪一代、代内第几条。
 * 正文在 R2（`ArchiveStore`），这里只回位置；读路径按 `(generation, ordinal)` 排序翻页，跨代连续。删 bot 时 R2 删除失败记待办。
 */
export class ArchiveIndexRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 记一代（与搬家同一个事务）。撞主键 = 归档里已有同 id（调用方归 `duplicate_message_id`）。 */
  insert(botId: string, generation: number, rows: readonly ArchiveIndexRow[]): void {
    rows.forEach((row, ordinal) => {
      this.ctx.storage.sql.exec(
        `INSERT INTO bot_archive_messages (bot_id, message_id, generation, ordinal, parent_id, role, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        botId,
        row.messageId,
        generation,
        ordinal,
        row.parentId,
        row.role,
        row.recordedAt,
      );
    });
  }

  /** 这条消息已在归档里（主键查询）。 */
  has(botId: string, messageId: string): boolean {
    return (
      this.ctx.storage.sql
        .exec(
          "SELECT 1 FROM bot_archive_messages WHERE bot_id = ? AND message_id = ?",
          botId,
          messageId,
        )
        .toArray().length > 0
    );
  }

  /** `messageIds` 里已在归档里的那些。 */
  among(botId: string, messageIds: readonly string[]): Set<string> {
    return new Set(this.locate(botId, messageIds).map((location) => location.messageId));
  }

  /** 按 id 定位（找不到的不在结果里），按代、序号正序。 */
  locate(botId: string, messageIds: readonly string[]): ArchiveLocation[] {
    if (messageIds.length === 0) return [];
    return this.ctx.storage.sql
      .exec<LocationRow>(
        `SELECT message_id, generation, ordinal FROM bot_archive_messages
         WHERE bot_id = ? AND message_id IN (SELECT value FROM json_each(?))
         ORDER BY generation, ordinal`,
        botId,
        JSON.stringify(messageIds),
      )
      .toArray()
      .map(toLocation);
  }

  /** `before`（不含）之前的至多 `limit` 条，新的在前；`before` = null 从归档叶子起（含叶子）。 */
  olderThan(botId: string, before: ArchiveLocation | null, limit: number): ArchiveLocation[] {
    if (limit <= 0) return [];
    const rows =
      before === null
        ? this.ctx.storage.sql.exec<LocationRow>(
            `SELECT message_id, generation, ordinal FROM bot_archive_messages WHERE bot_id = ?
             ORDER BY generation DESC, ordinal DESC LIMIT ?`,
            botId,
            limit,
          )
        : this.ctx.storage.sql.exec<LocationRow>(
            `SELECT message_id, generation, ordinal FROM bot_archive_messages
             WHERE bot_id = ? AND (generation < ? OR (generation = ? AND ordinal < ?))
             ORDER BY generation DESC, ordinal DESC LIMIT ?`,
            botId,
            before.generation,
            before.generation,
            before.ordinal,
            limit,
          );
    return rows.toArray().map(toLocation);
  }

  /** `after`（不含）之后的全部，根 → 叶；`after` = null 为整个归档。 */
  newerThan(botId: string, after: ArchiveLocation | null): ArchiveLocation[] {
    const rows =
      after === null
        ? this.ctx.storage.sql.exec<LocationRow>(
            `SELECT message_id, generation, ordinal FROM bot_archive_messages WHERE bot_id = ?
             ORDER BY generation, ordinal`,
            botId,
          )
        : this.ctx.storage.sql.exec<LocationRow>(
            `SELECT message_id, generation, ordinal FROM bot_archive_messages
             WHERE bot_id = ? AND (generation > ? OR (generation = ? AND ordinal > ?))
             ORDER BY generation, ordinal`,
            botId,
            after.generation,
            after.generation,
            after.ordinal,
          );
    return rows.toArray().map(toLocation);
  }

  /** 落盘时刻落在任一窗口（ISO，含端点）里的 assistant 消息（connector 留存按调用时刻粗筛，ADR-0299 §2）。 */
  assistantsWithin(
    botId: string,
    windows: readonly { readonly from: string; readonly to: string }[],
  ): ArchiveLocation[] {
    if (windows.length === 0) return [];
    return this.ctx.storage.sql
      .exec<LocationRow>(
        `SELECT DISTINCT a.message_id, a.generation, a.ordinal FROM bot_archive_messages a, json_each(?) w
         WHERE a.bot_id = ? AND a.role = 'assistant'
           AND a.recorded_at BETWEEN json_extract(w.value, '$.from') AND json_extract(w.value, '$.to')
         ORDER BY a.generation, a.ordinal`,
        JSON.stringify(windows),
        botId,
      )
      .toArray()
      .map(toLocation);
  }

  /** 该 bot 归档里的消息条数（探针报告用）。 */
  count(botId: string): number {
    return this.ctx.storage.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM bot_archive_messages WHERE bot_id = ?", botId)
      .one().n;
  }

  /** 删 bot 时 R2 前缀没删成：记待办（已有则计次）。 */
  recordPurgePending(botId: string): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_archive_purges (bot_id, requested_at) VALUES (?, ?)
       ON CONFLICT (bot_id) DO UPDATE SET attempts = attempts + 1`,
      botId,
      isoTime(this.ctx.now()),
    );
  }

  /** 待重试的 R2 删除（旧的在前）。 */
  pendingPurges(limit: number): string[] {
    return this.ctx.storage.sql
      .exec<{ bot_id: string }>(
        "SELECT bot_id FROM bot_archive_purges ORDER BY requested_at LIMIT ?",
        limit,
      )
      .toArray()
      .map((row) => row.bot_id);
  }

  clearPurgePending(botId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM bot_archive_purges WHERE bot_id = ?", botId);
  }
}
