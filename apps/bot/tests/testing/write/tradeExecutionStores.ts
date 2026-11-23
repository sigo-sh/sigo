import type {
  ApprovalExecutor,
  ApprovalRecoverer,
  SettlementSurface,
} from "@sigla/approval-protocol";
import type { RunRepository } from "@sigla/bot/server";
import { migrateNamespaces, type OwnerStorage } from "@sigla/do-sqlite";
import type { RoutineRepository } from "@sigla/routines/server";
import {
  createTradeExecutionRepositories,
  ExecutionApprovals,
  TRADE_EXECUTION_MIGRATIONS,
  type ExecutionApproval,
  type RoutineTradeGrantRepository,
  type WriteOriginClaimsReader,
} from "@sigla/trade-execution/server";

import { runWriteOriginClaims } from "../../../src/owner/write/runWriteOriginClaims";

// 写管线主缝测（SIG-88 起）：venue 写的审批与账本归交易执行环境——同一份 node:sqlite 存储上并进 trade-execution 的迁移集，审批换成执行环境的
// 结算权威（`ExecutionApprovals`）。来源 claims 仍由 bot 的 Run / Routine 现读（`runWriteOriginClaims`）：这组测的就是「bot 申报的事实 +
// 执行环境的管线与审批」这一组合；Worker 之间的那条缝在 apps/execution 与 apps/bot 的集成测。

/** bot 的所有者库 + trade-execution 自有表（审批 / 审计换成执行环境的）。 */
export function withTradeExecution<
  D extends { readonly storage: OwnerStorage; readonly repos: object; readonly now: () => Date },
>(db: D) {
  migrateNamespaces(db.storage, [TRADE_EXECUTION_MIGRATIONS], db.now);
  let seq = 0;
  const te = createTradeExecutionRepositories(db.storage, {
    now: db.now,
    newId: () => `te-${String((seq += 1)).padStart(3, "0")}`,
  });
  const approvals = {
    get: (id: string) => te.approvals.get(id),
    findStrategyWrite: (deploymentId: string, writeKey: string) =>
      te.approvals.findStrategyWrite(deploymentId, writeKey),
    listUnresolved: (botId: string) => te.approvals.listUnresolved(botId),
    transition: te.approvals.transition.bind(te.approvals),
    /** bot 侧旧用例建卡的形状（缺省补上执行环境要的几项）。 */
    create: (input: {
      readonly botId: string | null;
      readonly sourceDeploymentId?: string | null;
      readonly kind?: "venue_write";
      readonly action: string;
      readonly intentHash: string;
      readonly intent: unknown;
      readonly preview: unknown;
      readonly sourceRunId: string | null;
      readonly sourceToolCallId: string;
      readonly reasonCodes: readonly string[];
      readonly deadline: number;
    }) =>
      te.approvals.create({
        botId: input.botId,
        action: input.action,
        intentHash: input.intentHash,
        intent: input.intent,
        preview: input.preview,
        sourceRunId: input.sourceRunId,
        sourceToolCallId: input.sourceToolCallId,
        reasonCodes: input.reasonCodes,
        deadline: input.deadline,
        sourceDeploymentId: input.sourceDeploymentId ?? null,
        routineId: null,
        taintSources: [],
        skillsInContext: [],
        createdAt: db.now(),
      }),
  };
  const botRepos = db.repos as Omit<D["repos"], "audit" | "approvals">;
  const repos = {
    ...botRepos,
    delegations: te.delegations,
    executions: te.executions,
    tradingPolicy: te.tradingPolicy,
    audit: te.audit,
    approvals,
    runClaims: te.runClaims,
    routineGrants: te.routineGrants,
    executionApprovals: te.approvals,
  };
  // 显式去掉 `repos` 再补：泛型展开会把新旧 `repos` 交成一个（审计 / 审批两份仓储交出 never）
  return { ...(db as Omit<D, "repos">), repos };
}

/**
 * 执行环境的审批结算权威（写管线经 `VenueWriteApprovals` 端口用它），外加 bot 旧用例的答卡形状：`answer(botId, id, approved, surface)`
 *（botId 只为旧签名对齐，执行环境按卡 id 结算）。
 */
export function executionApprovals(deps: {
  readonly repository: ConstructorParameters<typeof ExecutionApprovals>[0]["repository"];
  readonly executors: Readonly<Record<string, ApprovalExecutor<ExecutionApproval>>>;
  readonly recoverers: Readonly<Record<string, ApprovalRecoverer<ExecutionApproval>>>;
  readonly routineOf: (runId: string | null) => string | null;
  readonly onResolved: (approval: ExecutionApproval) => void;
  readonly now: () => Date;
}) {
  const authority = new ExecutionApprovals({
    repository: deps.repository,
    executorFor: (action) => deps.executors[action],
    recovererFor: (action) => deps.recoverers[action],
    routineOf: deps.routineOf,
    rearm: () => Promise.resolve(),
    onResolved: deps.onResolved,
    now: deps.now,
  });
  return {
    authority,
    answer: (
      _botId: string | null,
      approvalId: string,
      approved: boolean,
      surface: SettlementSurface,
    ) => authority.answer(approvalId, approved, surface),
    recoverInterrupted: () => authority.recoverInterrupted(),
    expireDue: () => authority.expireDue(),
  };
}

/**
 * 写管线要的来源事实：bot 申报（Run / Routine 现读）+ 执行环境自己的 Routine 交易授权（SIG-91，放宽类不由调用方报）。这组测试里 bot 与执行环境同库，
 * 授权直接读 `te_routine_trade_grants`。
 */
export function executionClaims(repos: {
  readonly runs: RunRepository;
  readonly routines: RoutineRepository;
  readonly routineGrants: RoutineTradeGrantRepository;
}): WriteOriginClaimsReader {
  const bot = runWriteOriginClaims(repos);
  return {
    ...bot,
    routineGrant: (runId) => {
      const routine = bot.routineRef(runId);
      return routine == null
        ? routine
        : { routineId: routine.routineId, autoTrade: repos.routineGrants.get(routine.routineId) };
    },
  };
}
