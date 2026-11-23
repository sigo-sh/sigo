import type { RunRepository } from "@sigla/bot/server";
import { routineSourceUntrusted, type RoutineRepository } from "@sigla/routines/server";
import type { WriteOriginClaimsReader } from "@sigla/trade-execution/server";

import { runDeliveryOf } from "../routinePayloads";

/**
 * bot 申报给执行环境的来源事实（ADR-0320 §2「收紧类事实」）：按来源 Run 现读 Run 与所属 Routine。形状同执行环境的 `WriteOriginClaimsReader`，
 * 只是 Routine 的交易授权（放宽类，SIG-91 起住执行环境）不在这里：bot 只报「这个 Run 属于哪条 Routine」（`routineRef`），授权由执行环境自己读。
 */
export type RunOriginClaims = Omit<WriteOriginClaimsReader, "routineGrant"> & {
  /** 所属 Routine：`undefined` = 不是 Routine 来源（或 Run 已不在）；null = Routine 已删；webhook 来件唤起的 Run 同样是 Routine 来源。 */
  routineRef(runId: string | null): { readonly routineId: string } | null | undefined;
};

export function runWriteOriginClaims(stores: {
  readonly runs: RunRepository;
  readonly routines: RoutineRepository;
}): RunOriginClaims {
  const runOf = (runId: string | null) => (runId === null ? null : stores.runs.get(runId));
  const routineOfRun = (run: { readonly routineId: string | null } | null) =>
    run?.routineId == null ? null : stores.routines.get(run.routineId);
  const routineOf = (runId: string | null) => routineOfRun(runOf(runId));
  return {
    // 没有 Run / Run 已不在 → `app`：这时模型来源也读不到（null），闸已按 `custom_endpoint` 转人审，不会因此闸内自动（SIG-80）
    entry: (runId) => runOf(runId)?.entry ?? "app",
    modelOrigin: (runId) => runOf(runId)?.modelOrigin ?? null,
    routineRef: (runId) => {
      const run = runOf(runId);
      if (run === null || run.source !== "routine") return undefined;
      const routine = routineOfRun(run);
      return routine === null ? null : { routineId: routine.routineId };
    },
    // Run / Routine 查不到 → false：授权那一路已按「没开自动下单」（`routine_not_opted_in`）转人审，这里不再叠一条误报的理由
    routineTaskUntrusted: (runId) => {
      const routine = routineOf(runId);
      return routine === null ? false : routineSourceUntrusted(routine);
    },
    webhook: (runId) => {
      const run = runOf(runId);
      const delivery = run === null || run.source !== "routine" ? null : runDeliveryOf(run);
      if (run === null || delivery === null) return null;
      const routine = routineOfRun(run);
      return { delivery, routineName: routine?.name ?? null };
    },
    toolCalls: (runId) => stores.runs.listToolCalls(runId).map((call) => call.tool),
  };
}
