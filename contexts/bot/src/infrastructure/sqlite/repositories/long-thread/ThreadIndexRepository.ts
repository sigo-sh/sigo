import { isoTime } from "@sigla/do-sqlite";

import {
  RECALL_MAX_PARTS,
  recallDocumentsOf,
  recallMatchQuery,
} from "../../../../domain/calculators/recall/threadRecall";
import type { RepositoryContext } from "../context";

/** 一条要写进回读索引的消息（正文已按 `recallTextOf` 取好；null = 只记映射、不进 FTS）。 */
export interface ThreadIndexEntry {
  readonly botId: string;
  readonly messageId: string;
  readonly role: "user" | "assistant";
  readonly runId: string | null;
  readonly recordedAt: Date;
  /** Think 行上的 `content_hash`（对账口径）。Think 没盖章的老行为 null：只索引一次，SDK 下次改写该行时会盖章，对账随之重写。 */
  readonly contentHash: string | null;
  readonly text: string | null;
}

export interface ThreadIndexQuery {
  /** 查哪些 bot（默认本 bot；`all_bots` 由调用方给全集）。 */
  readonly botIds: readonly string[];
  /** 1–5 个关键词，OR；空 / 缺省 = 不按正文过滤，按时间倒序。 */
  readonly keywords?: readonly string[];
  /** Run 级标签过滤（不区分大小写）。 */
  readonly coin?: string;
  readonly oid?: string;
  readonly since?: Date;
  readonly until?: Date;
  readonly limit: number;
}

/** 候选命中：正文不在索引里（contentless），调用方回 Think 取原文、顺带滤掉跨标点的假阳性。 */
export interface ThreadIndexHit {
  readonly botId: string;
  readonly messageId: string;
  readonly role: "user" | "assistant";
  readonly runId: string | null;
  readonly recordedAt: string;
}

type HitRow = {
  bot_id: string;
  message_id: string;
  role: "user" | "assistant";
  run_id: string | null;
  recorded_at: string;
};

/**
 * 线程回读索引（SIGLA-2019，ADR-0242 §12）：`bot_thread_index` 映射 + `bot_thread_fts`（逐字 + `unicode61`，contentless）。
 * 写入幂等：同一条消息再写一次 = 替换它的 FTS 文档段（rowid 区间 rid × 16 起）。删除只经映射行（触发器连带删 FTS 行），删 bot 走外键级联。
 */
export class ThreadIndexRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 这个 bot 的映射行数（含只记映射、不进 FTS 的行）。 */
  count(botId: string): number {
    return this.ctx.storage.sql
      .exec<{ total: number }>(
        "SELECT COUNT(*) AS total FROM bot_thread_index WHERE bot_id = ?",
        botId,
      )
      .one().total;
  }

  /** 已索引消息的 `content_hash`（按 message id；没索引过的不在结果里）。 */
  hashesOf(botId: string, messageIds: readonly string[]): Map<string, string | null> {
    if (messageIds.length === 0) return new Map();
    return new Map(
      this.ctx.storage.sql
        .exec<{ message_id: string; content_hash: string | null }>(
          `SELECT message_id, content_hash FROM bot_thread_index
           WHERE bot_id = ? AND message_id IN (SELECT value FROM json_each(?))`,
          botId,
          JSON.stringify(messageIds),
        )
        .toArray()
        .map((row) => [row.message_id, row.content_hash]),
    );
  }

  /** 一批写入，同一个事务：映射行 upsert（rid 不变），FTS 行先删后插。 */
  upsert(entries: readonly ThreadIndexEntry[]): void {
    if (entries.length === 0) return;
    const sql = this.ctx.storage.sql;
    this.ctx.storage.transactionSync(() => {
      for (const entry of entries) {
        const indexed = entry.text === null ? 0 : 1;
        const [previous] = sql
          .exec<{ rid: number; indexed: number }>(
            "SELECT rid, indexed FROM bot_thread_index WHERE bot_id = ? AND message_id = ?",
            entry.botId,
            entry.messageId,
          )
          .toArray();
        if (previous === undefined) {
          const { rid } = sql
            .exec<{ rid: number }>(
              `INSERT INTO bot_thread_index (bot_id, message_id, role, run_id, recorded_at, content_hash, indexed)
               VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING rid`,
              entry.botId,
              entry.messageId,
              entry.role,
              entry.runId,
              isoTime(entry.recordedAt),
              entry.contentHash,
              indexed,
            )
            .one();
          if (entry.text !== null) this.insertFts(rid, entry.text);
          continue;
        }
        if (previous.indexed === 1) {
          this.deleteFts(previous.rid);
        }
        sql.exec(
          `UPDATE bot_thread_index SET role = ?, run_id = COALESCE(?, run_id), content_hash = ?, indexed = ?
           WHERE rid = ?`,
          entry.role,
          entry.runId,
          entry.contentHash,
          indexed,
          previous.rid,
        );
        if (entry.text !== null) this.insertFts(previous.rid, entry.text);
      }
    });
  }

  /**
   * 候选命中。有 `keywords`：bm25 升序（FTS5 的 bm25 越小越相关）、同分取新；没有：时间倒序。排序 / 去重 / 截断等
   * 产品规则（同 Run 最多 2 条、跳过热尾）归 `thread_search`（SIGLA-2020）。
   */
  search(query: ThreadIndexQuery): ThreadIndexHit[] {
    if (query.botIds.length === 0 || query.limit <= 0) return [];
    const match =
      query.keywords === undefined || query.keywords.length === 0
        ? null
        : recallMatchQuery(query.keywords);
    if (query.keywords !== undefined && query.keywords.length > 0 && match === null) return [];
    const where: string[] = ["i.bot_id IN (SELECT value FROM json_each(?))"];
    const bindings: (string | number)[] = [JSON.stringify(query.botIds)];
    if (match === null) where.push("i.indexed = 1");
    for (const [kind, value] of [
      ["coin", query.coin],
      ["oid", query.oid],
    ] as const) {
      if (value === undefined) continue;
      where.push(
        `i.run_id IN (SELECT run_id FROM bot_run_labels
           WHERE bot_id = i.bot_id AND kind = ? AND value = ?)`,
      );
      bindings.push(kind, value);
    }
    if (query.since !== undefined) {
      where.push("i.recorded_at >= ?");
      bindings.push(isoTime(query.since));
    }
    if (query.until !== undefined) {
      where.push("i.recorded_at <= ?");
      bindings.push(isoTime(query.until));
    }
    const sql =
      match === null
        ? `SELECT i.bot_id, i.message_id, i.role, i.run_id, i.recorded_at FROM bot_thread_index i
           WHERE ${where.join(" AND ")} ORDER BY i.recorded_at DESC, i.rid DESC LIMIT ?`
        : // 一条消息可能有多段文档（rowid = rid × 16 + 段号）：按消息聚合，取最相关的一段的分数
          `WITH scored AS MATERIALIZED (
             SELECT rowid / ${String(RECALL_MAX_PARTS)} AS rid, bm25(bot_thread_fts) AS score
             FROM bot_thread_fts WHERE bot_thread_fts MATCH ?),
           matched AS (SELECT rid, MIN(score) AS score FROM scored GROUP BY rid)
           SELECT i.bot_id, i.message_id, i.role, i.run_id, i.recorded_at
           FROM matched JOIN bot_thread_index i ON i.rid = matched.rid
           WHERE ${where.join(" AND ")} ORDER BY matched.score, i.recorded_at DESC LIMIT ?`;
    return this.ctx.storage.sql
      .exec<HitRow>(sql, ...(match === null ? [] : [match]), ...bindings, query.limit)
      .toArray()
      .map(toHit);
  }

  /**
   * 展开前后文（`thread_search` 的 `aroundMessageId`，SIGLA-2020）：锚点所在 bot 里、按时间紧挨着它的 `before` 条与 `after` 条（只取进了
   * FTS 的行，Routine 输入这类只记映射的跳过），正序，含锚点本身。锚点不在这些 bot 的索引里 → null。
   */
  around(
    botIds: readonly string[],
    messageId: string,
    window: { readonly before: number; readonly after: number },
  ): ThreadIndexHit[] | null {
    const sql = this.ctx.storage.sql;
    const [anchor] = sql
      .exec<HitRow & { rid: number }>(
        `SELECT rid, bot_id, message_id, role, run_id, recorded_at FROM bot_thread_index
         WHERE bot_id IN (SELECT value FROM json_each(?)) AND message_id = ?`,
        JSON.stringify(botIds),
        messageId,
      )
      .toArray();
    if (anchor === undefined) return null;
    const columns = "bot_id, message_id, role, run_id, recorded_at";
    const before = sql
      .exec<HitRow>(
        `SELECT ${columns} FROM bot_thread_index
         WHERE bot_id = ? AND indexed = 1 AND (recorded_at < ? OR (recorded_at = ? AND rid < ?))
         ORDER BY recorded_at DESC, rid DESC LIMIT ?`,
        anchor.bot_id,
        anchor.recorded_at,
        anchor.recorded_at,
        anchor.rid,
        window.before,
      )
      .toArray()
      .reverse();
    const after = sql
      .exec<HitRow>(
        `SELECT ${columns} FROM bot_thread_index
         WHERE bot_id = ? AND indexed = 1 AND (recorded_at > ? OR (recorded_at = ? AND rid > ?))
         ORDER BY recorded_at, rid LIMIT ?`,
        anchor.bot_id,
        anchor.recorded_at,
        anchor.recorded_at,
        anchor.rid,
        window.after,
      )
      .toArray();
    return [...before, anchor, ...after].map(toHit);
  }

  /** 后台回填完成了没有（单行标记）。 */
  backfillCompleted(): boolean {
    return (
      this.ctx.storage.sql.exec("SELECT 1 FROM bot_thread_index_backfill WHERE id = 1").toArray()
        .length > 0
    );
  }

  markBackfillCompleted(): void {
    this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO bot_thread_index_backfill (id, completed_at) VALUES (1, ?)",
      isoTime(this.ctx.now()),
    );
  }

  /** 一条消息 = 至多 `RECALL_MAX_PARTS` 段 FTS 文档（DO SQLite 单个字符串约 2 MB 上限，长消息切段写）。 */
  private insertFts(rid: number, text: string): void {
    recallDocumentsOf(text).forEach((body, part) => {
      this.ctx.storage.sql.exec(
        "INSERT INTO bot_thread_fts (rowid, body) VALUES (?, ?)",
        rid * RECALL_MAX_PARTS + part,
        body,
      );
    });
  }

  /** 与 schema 触发器 `bot_thread_index_purge` 同一个 rowid 区间。 */
  private deleteFts(rid: number): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM bot_thread_fts WHERE rowid BETWEEN ? AND ?",
      rid * RECALL_MAX_PARTS,
      rid * RECALL_MAX_PARTS + RECALL_MAX_PARTS - 1,
    );
  }
}

function toHit(row: HitRow): ThreadIndexHit {
  return {
    botId: row.bot_id,
    messageId: row.message_id,
    role: row.role,
    runId: row.run_id,
    recordedAt: row.recorded_at,
  };
}
