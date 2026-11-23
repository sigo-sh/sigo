import { mergeTaintSources, TaintSourcesSchema } from "@sigla/agent-tooling";
import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import type {
  ArchivedSpan,
  ArchiveFailureReason,
  ThreadArchiveState,
} from "../../../../domain/entities/threadArchive";
import type { RepositoryContext } from "../context";

type ArchiveRow = {
  bot_id: string;
  archive_leaf_id: string | null;
  generations: number;
  archived_rows: number;
  taint_sources_json: string;
  custom_origin: number;
  last_archived_at: string | null;
  failures: number;
  last_failure_at: string | null;
  last_failure_reason: ArchiveFailureReason | null;
};

/**
 * `bot_thread_archive`（SIGLA-2009，ADR-0242 不变量 4 / 6）：归档叶子与失败留痕。搬家本身（改 SDK 私有表）在 `apps/bot` 的
 * Think adapter 里，与 `recordArchived` 同一个 `transactionSync`。
 */
export class ThreadArchiveRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  get(botId: string): ThreadArchiveState | null {
    const [row] = this.ctx.storage.sql
      .exec<ArchiveRow>(
        `SELECT bot_id, archive_leaf_id, generations, archived_rows, taint_sources_json, custom_origin, last_archived_at,
           failures, last_failure_at, last_failure_reason
         FROM bot_thread_archive WHERE bot_id = ?`,
        botId,
      )
      .toArray();
    if (row === undefined) return null;
    return {
      botId: row.bot_id,
      leafId: row.archive_leaf_id,
      generations: row.generations,
      archivedRows: row.archived_rows,
      taintSources: TaintSourcesSchema.parse(fromJson(row.taint_sources_json)),
      customOrigin: row.custom_origin === 1,
      lastArchivedAt: row.last_archived_at,
      failures: row.failures,
      lastFailureAt: row.last_failure_at,
      lastFailureReason: row.last_failure_reason,
    };
  }

  /** 一代搬家成功：推进叶子、代数、累计行数；污染来源与端点位只增不减；失败计数清零。 */
  recordArchived(botId: string, span: ArchivedSpan): void {
    const taintSources = mergeTaintSources(this.get(botId)?.taintSources ?? [], span.taintSources);
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_thread_archive (bot_id, archive_leaf_id, generations, archived_rows, taint_sources_json, custom_origin,
         last_archived_at)
       VALUES (?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT (bot_id) DO UPDATE SET archive_leaf_id = excluded.archive_leaf_id,
         generations = generations + 1, archived_rows = archived_rows + excluded.archived_rows,
         taint_sources_json = excluded.taint_sources_json, custom_origin = MAX(custom_origin, excluded.custom_origin),
         last_archived_at = excluded.last_archived_at,
         failures = 0, last_failure_at = NULL, last_failure_reason = NULL`,
      botId,
      span.leafId,
      span.rows,
      toJson(TaintSourcesSchema.parse(taintSources)),
      span.customOrigin ? 1 : 0,
      isoTime(this.ctx.now()),
    );
  }

  /** 搬家失败留痕：`reason` 是归一后的原因码，不含用户内容。 */
  recordFailure(botId: string, reason: ArchiveFailureReason): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_thread_archive (bot_id, failures, last_failure_at, last_failure_reason)
       VALUES (?, 1, ?, ?)
       ON CONFLICT (bot_id) DO UPDATE SET failures = failures + 1,
         last_failure_at = excluded.last_failure_at, last_failure_reason = excluded.last_failure_reason`,
      botId,
      isoTime(this.ctx.now()),
      reason,
    );
  }
}
