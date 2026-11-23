import { taintsContext, type WriteIntentSource } from "@sigla/agent-tooling";
import {
  ApprovalLifecycle,
  type ApprovalExecutor,
  type ApprovalKindSpecs,
  type ApprovalRecoverer,
  type SettlementSurface,
} from "@sigla/approval-protocol";

import type {
  ExecutionApproval,
  ExecutionApprovalKind,
} from "../../domain/entities/executionApproval";
import {
  LIVE_DEPLOYMENT_APPROVAL_TTL_MS,
  VENUE_WRITE_APPROVAL_TTL_MS,
} from "../../domain/value-objects/write/venueWriteApprovalTtl";
import type { ExecutionApprovalRepository } from "../../infrastructure/sqlite/repositories/ExecutionApprovalRepository";
import type { VenueWriteApprovalRequest, VenueWriteApprovals } from "../write/core/writePorts";

/**
 * 执行环境的审批种类声明（ADR-0321 §3）：资金写只能在手机上批准（ADR-0306 §7 / ADR-0338，SIG-186）；策略部署来源当场放行、从不等人，
 * 时长只兜驱逐后的收口，按聊天的短时长。开实盘（`live_deployment`，SIG-90，spec §11.7）同样只在手机上批，聊天来源 24 h（同持久变更：
 * 卡要能留到用户回来，过期即作废）；批准只写名册，不下单。
 */
export const EXECUTION_APPROVAL_KIND_SPECS: ApprovalKindSpecs<
  ExecutionApprovalKind,
  WriteIntentSource
> = {
  live_deployment: {
    kind: "live_deployment",
    ttlMs: () => LIVE_DEPLOYMENT_APPROVAL_TTL_MS,
    settleOn: ["mobile"],
    editable: false,
  },
  venue_write: {
    kind: "venue_write",
    ttlMs: (source) => VENUE_WRITE_APPROVAL_TTL_MS[source === "routine" ? "routine" : "user"],
    settleOn: ["mobile"],
    editable: false,
  },
};

export interface ExecutionApprovalsDeps {
  readonly repository: ExecutionApprovalRepository;
  /** 按动作（写 tool 名）分派执行 / 驱逐后回读。 */
  readonly executorFor: (action: string) => ApprovalExecutor<ExecutionApproval> | undefined;
  readonly recovererFor: (action: string) => ApprovalRecoverer<ExecutionApproval> | undefined;
  /** 来源 Run 所属 Routine（自动下单预算按它算已花）；不是 Routine 来源为 null。 */
  readonly routineOf: (runId: string | null) => string | null;
  /** deadline 的 schedule：DO 节拍按未结算卡的最早 deadline 拨 alarm，这里只请它重算。 */
  readonly rearm: () => Promise<void>;
  /** 结算之后（状态已落库）：投 `approval.changed`。 */
  readonly onResolved: (approval: ExecutionApproval) => void;
  readonly now: () => Date;
}

export type ExecutionAnswerResult =
  | { readonly ok: true; readonly approval: ExecutionApproval }
  | { readonly ok: false; readonly error: "not_found" | "not_pending" | "phone_required" };

/**
 * 交易审批的结算权威（ADR-0320 §5 D2）：通用生命周期（`ApprovalLifecycle`，ADR-0321）+ 执行环境的种类声明。写管线经
 * {@link VenueWriteApprovals} 端口用它；客户端会话直连执行环境答卡（`answer`）。回执锚点归投影方（bot），这里不挂。
 */
export class ExecutionApprovals implements VenueWriteApprovals {
  private readonly deps: ExecutionApprovalsDeps;
  private readonly lifecycle: ApprovalLifecycle<
    ExecutionApproval,
    ExecutionApprovalKind,
    WriteIntentSource
  >;

  constructor(deps: ExecutionApprovalsDeps) {
    this.deps = deps;
    this.lifecycle = new ApprovalLifecycle({
      repository: deps.repository,
      specs: EXECUTION_APPROVAL_KIND_SPECS,
      deadlines: { arm: () => deps.rearm() },
      executorFor: deps.executorFor,
      recovererFor: deps.recovererFor,
      receiptAnchor: () => Promise.resolve(null),
      failureResult: (reason) => (reason === "internal" ? internalResult() : interruptedResult()),
      onResolved: deps.onResolved,
      now: deps.now,
    });
  }

  get(id: string): ExecutionApproval | null {
    return this.deps.repository.get(id);
  }

  request(
    input: VenueWriteApprovalRequest,
  ): Promise<{ readonly approval: ExecutionApproval; readonly duplicate: boolean }> {
    const { repository } = this.deps;
    return this.lifecycle.open(
      {
        scope: input.botId,
        kind: "venue_write",
        action: input.action,
        intent: input.intent,
        origin: input.source ?? "user",
        ...(input.ttlMs === undefined ? {} : { ttlCapMs: input.ttlMs }),
      },
      {
        // 同意图去重按 bot 算；策略部署来源按（部署, 幂等键）认（`strategyWrite`）
        findPending: (intentHash) =>
          input.botId === null ? null : repository.findPendingByIntent(input.botId, intentHash),
        create: ({ intentHash, deadline, createdAt }) =>
          repository.create({
            botId: input.botId,
            routineId: input.source === "routine" ? this.deps.routineOf(input.sourceRunId) : null,
            sourceDeploymentId: input.sourceDeploymentId ?? null,
            action: input.action,
            intentHash,
            intent: input.intent,
            preview: input.preview ?? null,
            sourceRunId: input.sourceRunId,
            sourceToolCallId: input.sourceToolCallId,
            reasonCodes:
              input.reasonCodes ??
              (taintsContext(input.taintSources) ? (["tainted_context"] as const) : []),
            taintSources: input.taintSources,
            skillsInContext: input.skillsInContext ?? [],
            deadline,
            createdAt,
          }),
      },
    );
  }

  /** 开实盘提议（SIG-90）：建一张只能在手机上批的 `live_deployment` 审批；同一 bot 同一意图已有待确认的 → 复用。 */
  requestLiveDeployment(input: {
    readonly botId: string;
    readonly action: string;
    readonly intent: unknown;
    readonly preview: unknown;
    readonly sourceRunId: string | null;
    readonly sourceToolCallId: string;
    readonly taintSources: VenueWriteApprovalRequest["taintSources"];
    readonly skillsInContext?: VenueWriteApprovalRequest["skillsInContext"];
  }): Promise<{ readonly approval: ExecutionApproval; readonly duplicate: boolean }> {
    const { repository } = this.deps;
    return this.lifecycle.open(
      {
        scope: input.botId,
        kind: "live_deployment",
        action: input.action,
        intent: input.intent,
        origin: "user",
      },
      {
        findPending: (intentHash) => repository.findPendingByIntent(input.botId, intentHash),
        create: ({ intentHash, deadline, createdAt }) =>
          repository.create({
            kind: "live_deployment",
            botId: input.botId,
            routineId: null,
            sourceDeploymentId: null,
            action: input.action,
            intentHash,
            intent: input.intent,
            preview: input.preview,
            sourceRunId: input.sourceRunId,
            sourceToolCallId: input.sourceToolCallId,
            reasonCodes: [],
            taintSources: input.taintSources,
            skillsInContext: input.skillsInContext ?? [],
            deadline,
            createdAt,
          }),
      },
    );
  }

  /** 闸内自动档（SIGLA-1833）：建审批 → `onCreated` → 由 `policy` 放行并当场执行；同一意图已有等人确认的卡 → 复用那张。 */
  async executeWithinPolicy(
    input: VenueWriteApprovalRequest,
    onCreated?: (approval: ExecutionApproval) => void,
  ): Promise<{ readonly approval: ExecutionApproval; readonly duplicate: boolean }> {
    const requested = await this.request({ ...input, reasonCodes: [] });
    if (requested.duplicate) return requested;
    onCreated?.(requested.approval);
    return {
      approval: await this.lifecycle.approveByPolicy(requested.approval),
      duplicate: false,
    };
  }

  strategyWrite(deploymentId: string, writeKey: string): ExecutionApproval | null {
    return this.deps.repository.findStrategyWrite(deploymentId, writeKey);
  }

  resumeStrategyWrite(existing: ExecutionApproval): Promise<ExecutionApproval> {
    return this.lifecycle.resume(existing);
  }

  /** 会话答卡（会话已由调用方实时复验）：批准即同步执行那份已存的意图；非手机批准回 `phone_required`、卡不动。 */
  async answer(
    approvalId: string,
    approved: boolean,
    surface: SettlementSurface,
  ): Promise<ExecutionAnswerResult> {
    const answer = await this.lifecycle.answer(approvalId, approved, surface);
    if (answer.ok) return answer;
    return {
      ok: false,
      error: answer.error === "surface_not_allowed" ? "phone_required" : answer.error,
    };
  }

  /** DO 起来后：卡在 approved、本实例没在执行的交回读收口（不重发）。 */
  recoverInterrupted(): Promise<number> {
    return this.lifecycle.recoverInterrupted();
  }

  /** 节拍：deadline 已到的逐张收口；回下一张的 deadline（没有为 null）。 */
  async expireDue(): Promise<number | null> {
    for (const approval of this.deps.repository.listDue(this.deps.now().getTime())) {
      await this.lifecycle.expire(approval.id);
    }
    return this.deps.repository.nextDeadline();
  }
}

function internalResult() {
  return {
    ok: false,
    error: "internal",
    message: "Nothing was changed: carrying it out failed unexpectedly. Suggest trying again.",
  } as const;
}

function interruptedResult() {
  return {
    ok: false,
    error: "interrupted",
    message:
      "Carrying it out was interrupted and was not retried; ask the user to check whether it took effect.",
  } as const;
}
