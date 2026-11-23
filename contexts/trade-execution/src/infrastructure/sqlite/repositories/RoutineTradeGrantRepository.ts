import { isoTime } from "@sigla/do-sqlite";

import type { RoutineAutoTrade } from "../../../domain/entities/routineAutoTrade";
import type { RepositoryContext } from "./context";

type GrantRow = { routine_id: string; budget_usd: string; since: string };

/** `te_routine_trade_grants`（SIG-91，ADR-0320 §7）：Routine 的「允许自动下单」授权（预算 + 起算时刻）。 */
export class RoutineTradeGrantRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  get(routineId: string): RoutineAutoTrade | null {
    const [row] = this.ctx.storage.sql
      .exec<GrantRow>(
        `SELECT routine_id, budget_usd, since FROM te_routine_trade_grants WHERE routine_id = ?`,
        routineId,
      )
      .toArray();
    return row === undefined ? null : toGrant(row);
  }

  /** 按 id 批量读；没开的不在结果里。 */
  list(routineIds: readonly string[]): { routineId: string; autoTrade: RoutineAutoTrade }[] {
    return routineIds.flatMap((routineId) => {
      const autoTrade = this.get(routineId);
      return autoTrade === null ? [] : [{ routineId, autoTrade }];
    });
  }

  /**
   * 开 / 改预算：预算没变沿用原起算时刻（只是重提交了表单）；`keepSince`（调低）也沿用——已花的不因调低而清零；新开 / 调高自此刻重新起算。
   * 回落库后的授权。
   */
  set(
    routineId: string,
    budgetUsd: string,
    options: { readonly keepSince?: boolean } = {},
  ): RoutineAutoTrade {
    const at = isoTime(this.ctx.now());
    const current = this.get(routineId);
    if (current?.budgetUsd === budgetUsd) return current;
    const since = current !== null && options.keepSince === true ? current.since : at;
    this.ctx.storage.sql.exec(
      `INSERT INTO te_routine_trade_grants (routine_id, budget_usd, since, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (routine_id) DO UPDATE SET budget_usd = excluded.budget_usd, since = excluded.since,
         updated_at = excluded.updated_at`,
      routineId,
      budgetUsd,
      since,
      at,
    );
    return { budgetUsd, since };
  }

  /** 关 / 撤销（Routine 删了、触发器改成 webhook）；本来就没开 → false。 */
  revoke(routineId: string): boolean {
    return (
      this.ctx.storage.sql
        .exec(
          `DELETE FROM te_routine_trade_grants WHERE routine_id = ? RETURNING routine_id`,
          routineId,
        )
        .toArray().length > 0
    );
  }
}

function toGrant(row: GrantRow): RoutineAutoTrade {
  return { budgetUsd: row.budget_usd, since: row.since };
}
