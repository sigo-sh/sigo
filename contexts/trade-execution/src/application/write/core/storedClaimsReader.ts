import type { RoutineTradeGrantRepository } from "../../../infrastructure/sqlite/repositories/RoutineTradeGrantRepository";
import type { RunClaimsRepository } from "../../../infrastructure/sqlite/repositories/RunClaimsRepository";
import type { WriteOriginClaimsReader } from "./writePorts";

/**
 * 调用方申报的来源 claims 快照读回（ADR-0320 §2，SIG-88）：执行环境不回调 bot，批准 / 执行时读建卡（或同一 Run 最近一次写调用）那一刻
 * 报来的收紧类事实。口径同各方法的缺省：没有快照 = 入口 `app`、模型来源 null（闸按自定义端点处理）、不是 Routine 来源。
 * Routine 的交易授权（放宽类）不在快照里：按快照里的 routineId 现读执行环境自己的 `te_routine_trade_grants`（SIG-91）——调用方报什么都
 * 不能让没授权的 Routine 自动执行。
 */
export function storedClaimsReader(
  claims: RunClaimsRepository,
  grants: RoutineTradeGrantRepository,
): WriteOriginClaimsReader {
  const of = (runId: string | null) => (runId === null ? null : claims.get(runId));
  return {
    entry: (runId) => of(runId)?.entry ?? "app",
    modelOrigin: (runId) => of(runId)?.claims.modelOrigin ?? null,
    routineGrant: (runId) => {
      const routine = of(runId)?.routine;
      if (routine == null) return undefined;
      // Routine 已删：回 null（按没开，转人审）
      return routine.routineId === null
        ? null
        : { routineId: routine.routineId, autoTrade: grants.get(routine.routineId) };
    },
    routineTaskUntrusted: (runId) => of(runId)?.routine?.taskUntrusted ?? false,
    webhook: (runId) => of(runId)?.routine?.webhook ?? null,
    toolCalls: (runId) => of(runId)?.claims.toolCalls ?? [],
  };
}
