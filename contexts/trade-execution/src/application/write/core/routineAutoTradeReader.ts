import {
  routineAutoTradeBudgetOf,
  type RoutineAutoTradeBudget,
} from "../../../domain/calculators/write/routineAutoTradeBudget";
import { submittedExecutionOf } from "../../../domain/calculators/write/tradingUsage";
import type { RoutineAutoTrade } from "../../../domain/entities/routineAutoTrade";
import type { VenueExecutionRepository } from "../../../infrastructure/sqlite/repositories/VenueExecutionRepository";
import type { WriteOriginClaimsReader } from "./writePorts";

/** Routine 自动下单预算的现值（SIGLA-1835）：没开 → null；已花按执行账本里该 Routine 策略放行的提交现算。 */
export function readRoutineAutoTradeBudget(
  executions: VenueExecutionRepository,
  routine: { readonly routineId: string; readonly autoTrade: RoutineAutoTrade | null },
): RoutineAutoTradeBudget | null {
  if (routine.autoTrade === null) return null;
  return routineAutoTradeBudgetOf(
    routine.autoTrade.budgetUsd,
    executions
      .autoSubmittedForRoutine(routine.routineId, routine.autoTrade.since)
      .flatMap((execution) => submittedExecutionOf(execution) ?? []),
  );
}

/**
 * 来源 Run 所属 Routine 的自动下单预算现值。`undefined` = 不是 Routine 来源（或 Run 已不在）；null = Routine 没开自动下单 / 已删。
 * webhook 来件唤起的 Run 同样按 Routine 的开关与预算（ADR-0305 §6）。
 */
export function readRunAutoTradeBudget(
  stores: {
    readonly claims: WriteOriginClaimsReader;
    readonly executions: VenueExecutionRepository;
  },
  runId: string | null,
): RoutineAutoTradeBudget | null | undefined {
  const grant = stores.claims.routineGrant(runId);
  if (grant === undefined) return undefined;
  return grant === null ? null : readRoutineAutoTradeBudget(stores.executions, grant);
}
