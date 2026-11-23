import { isoTime } from "@sigla/do-sqlite";

import type { RepositoryContext } from "../context";

/**
 * `routine_allowance_days`（SIGLA-1949）：Routine 日内上限的当日账。金额累加归调用方（BigNumber），这里只存取算好的十进制串；
 * DO 单线程，读 → 算 → 写之间没有 await 即原子。
 */
export class RoutineAllowanceDayRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 当日 Routine 托管花费；没有行 = "0"。 */
  spentUsd(day: string): string {
    const [row] = this.ctx.storage.sql
      .exec<{ spent_usd: string }>(
        "SELECT spent_usd FROM bot_routine_allowance_days WHERE day = ?",
        day,
      )
      .toArray();
    return row?.spent_usd ?? "0";
  }

  setSpent(day: string, spentUsd: string): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_routine_allowance_days (day, spent_usd, paused_notified_at, updated_at)
       VALUES (?, ?, NULL, ?)
       ON CONFLICT (day) DO UPDATE SET spent_usd = excluded.spent_usd, updated_at = excluded.updated_at`,
      day,
      spentUsd,
      isoTime(this.ctx.now()),
    );
  }

  /** 占当日通知位：本次占到（当日此前没投过）回 true，同日再调回 false。 */
  claimPausedNotice(day: string): boolean {
    const at = isoTime(this.ctx.now());
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_routine_allowance_days (day, spent_usd, paused_notified_at, updated_at)
       VALUES (?, '0', NULL, ?) ON CONFLICT (day) DO NOTHING`,
      day,
      at,
    );
    const claimed = this.ctx.storage.sql
      .exec(
        `UPDATE bot_routine_allowance_days SET paused_notified_at = ?, updated_at = ?
         WHERE day = ? AND paused_notified_at IS NULL RETURNING day`,
        at,
        at,
        day,
      )
      .toArray();
    return claimed.length > 0;
  }

  /** 释放当日通知位（投递失败）：同日下一次再试。 */
  releasePausedNotice(day: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_routine_allowance_days SET paused_notified_at = NULL, updated_at = ? WHERE day = ?",
      isoTime(this.ctx.now()),
      day,
    );
  }

  /** 保留期清理：早于 `day` 的行。 */
  deleteBefore(day: string): void {
    this.ctx.storage.sql.exec("DELETE FROM bot_routine_allowance_days WHERE day < ?", day);
  }
}
