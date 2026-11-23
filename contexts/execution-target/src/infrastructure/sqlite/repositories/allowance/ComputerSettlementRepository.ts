import { isoTime } from "@sigla/do-sqlite";

import type { ComputerUsageSettlement } from "../../../../domain/calculators/computer/computerMetering";
import type { RepositoryContext } from "../context";

/**
 * `computer_settlements`（SIGLA-2201，ADR-0255 §2）：云电脑运行秒结算的幂等账。扣费（FEFO）归 domain `platformAllowance`，
 * 这里只按 `settlement_id` 去重落账、按 UTC 日汇总运行秒。DO 单线程，查重 → 落账 → 扣桶之间没有 await 即原子。
 */
export class ComputerSettlementRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 落一笔结算；同一个 `settlementId` 已结过 → false（重报，不再扣）。 */
  record(settlement: ComputerUsageSettlement, day: string, costUsd: string): boolean {
    const inserted = this.ctx.storage.sql
      .exec(
        `INSERT INTO xt_computer_settlements (settlement_id, day, run_seconds, cost_usd, sources, ended_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (settlement_id) DO NOTHING RETURNING settlement_id`,
        settlement.settlementId,
        day,
        settlement.runSeconds,
        costUsd,
        JSON.stringify(settlement.sources),
        settlement.endedAt,
        isoTime(this.ctx.now()),
      )
      .toArray();
    return inserted.length > 0;
  }

  /** 某个 UTC 日各笔结算的运行秒（十进制串，求和归调用方 BigNumber）。 */
  runSecondsOn(day: string): string[] {
    return this.ctx.storage.sql
      .exec<{ run_seconds: string }>(
        "SELECT run_seconds FROM xt_computer_settlements WHERE day = ?",
        day,
      )
      .toArray()
      .map((row) => row.run_seconds);
  }

  /** 保留期清理：早于 `day` 的行。 */
  deleteBefore(day: string): void {
    this.ctx.storage.sql.exec("DELETE FROM xt_computer_settlements WHERE day < ?", day);
  }
}
