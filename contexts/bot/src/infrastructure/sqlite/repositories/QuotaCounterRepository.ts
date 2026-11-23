import type { QuotaKind } from "../../../domain/value-objects/enums";
import type { RepositoryContext } from "./context";

/**
 * `quota_counters`（SIGLA-1648 §1.9）：按所有者 × UTC 日 × 种类计数。DO 单线程 + 单条 upsert，
 * 计数天然原子。`day` 是 UTC `YYYY-MM-DD`，由调用方从同一时钟取。
 */
export class QuotaCounterRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  get(day: string, kind: QuotaKind): number {
    const [row] = this.ctx.storage.sql
      .exec<{ count: number }>(
        "SELECT count FROM bot_quota_counters WHERE day = ? AND kind = ?",
        day,
        kind,
      )
      .toArray();
    return row?.count ?? 0;
  }

  /** 加一并返回加后的值。 */
  increment(day: string, kind: QuotaKind): number {
    return this.ctx.storage.sql
      .exec<{ count: number }>(
        `INSERT INTO bot_quota_counters (day, kind, count) VALUES (?, ?, 1)
         ON CONFLICT (day, kind) DO UPDATE SET count = count + 1 RETURNING count`,
        day,
        kind,
      )
      .one().count;
  }

  /**
   * 还没到 `limit` 就加一并返回 true；已到（或 `limit` ≤ 0）不动、返回 false。单条 upsert，判定与计数不可分。
   */
  incrementIfBelow(day: string, kind: QuotaKind, limit: number): boolean {
    if (limit <= 0) return false;
    return (
      this.ctx.storage.sql
        .exec<{ count: number }>(
          `INSERT INTO bot_quota_counters (day, kind, count) VALUES (?, ?, 1)
           ON CONFLICT (day, kind) DO UPDATE SET count = count + 1 WHERE count < ? RETURNING count`,
          day,
          kind,
          limit,
        )
        .toArray().length > 0
    );
  }

  /** 保留期清理（今天 − 2 天之前，SIGLA-1648 §1.12）。 */
  deleteBefore(day: string): void {
    this.ctx.storage.sql.exec("DELETE FROM bot_quota_counters WHERE day < ?", day);
  }
}
