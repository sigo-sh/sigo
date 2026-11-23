import type {
  ExecutionTargetKind,
  ModelOrigin,
  RunEntry,
  SkillInContext,
  TaintSource,
  WriteIntentSource,
} from "@sigla/agent-tooling";
import type { ApprovalDecider, ApprovalStatus } from "@sigla/approval-protocol";

import type { WebhookGateSignal } from "../../../domain/calculators/write/webhookSignalGate";
import type { WriteApprovalReason } from "../../../domain/calculators/write/writePolicyGate";
import type { RoutineAutoTrade } from "../../../domain/entities/routineAutoTrade";

// 写管线的出站端口（ADR-0320 §2 / §5）：写管线要的 bot 事实（Run 的入口 / 模型来源 / Routine 视图 / webhook 来件）、审批存储与审计
// 存储都由调用方实现、注入。同一个所有者 DO 里由 bot 实现（SIG-87）；拆 Worker 后前者变成 RPC 入参，后两者归 execution 自有（SIG-88）。

// —— 来源 claims（「收紧类事实」，ADR-0320 §2）——

/** webhook 来件唤起的 Run 引用的那封来件（闸读信号三项、卡头读收到时刻）+ 所属 Routine 名（已删为 null）。 */
export interface RunWebhook {
  readonly delivery: {
    readonly deliveryId: string;
    readonly receivedAt: string;
    readonly signal: WebhookGateSignal;
  };
  readonly routineName: string | null;
}

/** 来源 Run 所属 Routine 的交易授权（「允许自动下单」开关与预算起点）。 */
export interface RunRoutineGrant {
  readonly routineId: string;
  /** 没开「允许自动下单」为 null。 */
  readonly autoTrade: RoutineAutoTrade | null;
}

/**
 * 写意图来源 Run 的事实（由 bot 实现）。每个方法都按 `runId` 现读：批准 / 执行时用的是那一刻的事实。
 * 没有 Run / Run 已不在的口径见各方法。
 */
export interface WriteOriginClaimsReader {
  /** 发起这一轮的入口（ADR-0320 §8，SIG-80）；没有 Run / Run 已不在 → `app`。 */
  entry(runId: string | null): RunEntry;
  /** 模型来源（ADR-0241 §5）；没有 Run / Run 已不在 → null（闸按自定义端点处理）。 */
  modelOrigin(runId: string | null): ModelOrigin | null;
  /**
   * 所属 Routine 的交易授权：`undefined` = 不是 Routine 来源（或 Run 已不在）；null = Routine 已删；webhook 来件唤起的 Run 同样是
   * Routine 来源（ADR-0305 §6）。
   */
  routineGrant(runId: string | null): RunRoutineGrant | null | undefined;
  /** 所属 Routine 的 task 来源不可信（SIGLA-2027）；Run / Routine 查不到 → false。 */
  routineTaskUntrusted(runId: string | null): boolean;
  /** 是不是 webhook 来件唤起的 Run（ADR-0305 §6）：是 → 那封来件；否 / Run 已不在 → null。 */
  webhook(runId: string | null): RunWebhook | null;
  /** 本 Run 已落盘的 tool 调用名（执行端来源标注，ADR-0260 §2）。 */
  toolCalls(runId: string): readonly string[];
}

// —— 审批存储（venue_write 种类）——

/** 写管线读到的一张 venue 写审批（审批存储里那张的子集；种类恒 `venue_write`）。 */
export interface VenueWriteApproval {
  readonly id: string;
  /** 提出它的 bot；策略部署来源的写没有 bot（SIGLA-2041），为 null。 */
  readonly botId: string | null;
  /** 策略部署来源时发起它的部署；bot 来源为 null。 */
  readonly sourceDeploymentId: string | null;
  /** 来源 Run 所属 Routine（执行账本记来源用，SIG-91）；非 Routine 来源 / 调用方没带为 null。 */
  readonly routineId?: string | null;
  readonly action: string;
  readonly intent: unknown;
  readonly preview: unknown;
  readonly sourceRunId: string | null;
  readonly sourceToolCallId: string;
  readonly reasonCodes: readonly string[];
  readonly taintSources: readonly TaintSource[];
  readonly skillsInContext: readonly SkillInContext[];
  /** 过期时刻（epoch ms）。 */
  readonly deadline: number;
  readonly status: ApprovalStatus;
  readonly result: unknown;
  readonly decidedBy: ApprovalDecider | null;
}

export interface VenueWriteApprovalRequest {
  readonly botId: string | null;
  readonly sourceDeploymentId?: string | null;
  readonly kind: "venue_write";
  readonly action: string;
  readonly intent: unknown;
  readonly preview?: unknown;
  readonly reasonCodes?: readonly WriteApprovalReason[];
  /** 来源：按它定 deadline（聊天与策略部署短、Routine 长）。 */
  readonly source?: WriteIntentSource;
  readonly sourceRunId: string | null;
  readonly sourceToolCallId: string;
  readonly taintSources: readonly TaintSource[];
  readonly skillsInContext?: readonly SkillInContext[];
  /** 更短的审批时长（webhook 来件，ADR-0305 §6）。 */
  readonly ttlMs?: number;
}

/** 审批存储（ADR-0321 的生命周期 + venue 写的闸内自动 / 策略部署来源幂等）。 */
export interface VenueWriteApprovals {
  /** 建一张待确认的审批；同一意图已有未过期的待确认卡 → 复用（`duplicate`）。 */
  request(
    input: VenueWriteApprovalRequest,
  ): Promise<{ readonly approval: VenueWriteApproval; readonly duplicate: boolean }>;
  /** 闸内自动档：建审批 → `onCreated` → 由 `policy` 放行并当场执行；同一意图已有等人确认的卡 → 复用那张。 */
  executeWithinPolicy(
    input: VenueWriteApprovalRequest,
    onCreated?: (approval: VenueWriteApproval) => void,
  ): Promise<{ readonly approval: VenueWriteApproval; readonly duplicate: boolean }>;
  /** 策略部署来源的那笔（按部署 + 幂等键）；没有为 null。 */
  strategyWrite(deploymentId: string, writeKey: string): VenueWriteApproval | null;
  /** strategy 重发已有的那笔：不新建、不重发。 */
  resumeStrategyWrite(existing: VenueWriteApproval): Promise<VenueWriteApproval>;
}

// —— 审计 ——

/** 写管线与交易策略落的审计段（ADR-0218 §8）：写管线每段一条 + 所有者级的 kill switch / 策略变化。 */
export type WriteAuditStage =
  | "intent_created"
  | "quoted"
  | "gated"
  | "approved"
  | "denied"
  | "expired"
  | "requoted"
  | "submitted"
  | "settled"
  | "unresolved"
  | "recovered"
  | "kill_switch"
  | "policy_changed";

/** 只追加的审计存储。 */
export interface WriteAuditLog {
  append(event: {
    readonly botId: string | null;
    readonly approvalId: string | null;
    readonly stage: WriteAuditStage;
    readonly detail: Readonly<Record<string, unknown>>;
  }): void;
}

// —— 写 tool 的即时输出（审批线上契约里 venue 写的那两种，ADR-0218 §3）——

/** webhook 审批卡的来件上下文。信号只带闸读的三项（`size` 闸不读）。 */
export interface WebhookApprovalContext {
  /** 建卡那一刻的 Routine 名；Routine 已删为 null。 */
  readonly routineName: string | null;
  readonly deliveryId: string;
  /** 收到来件的时刻（ISO）。 */
  readonly receivedAt: string;
  readonly signal: {
    readonly ticker?: string;
    readonly action?: "buy" | "sell" | "close";
    readonly price?: string;
  };
  /** 信号价相对 mark 的偏离（百分数，2 位）；来件没给 price 为 null。 */
  readonly deviationPct: string | null;
}

/** venue 写建审批后的即时输出：模型读 `message`，确认卡按 `intent` 结构渲染。 */
export interface VenueAwaitingApprovalOutput {
  readonly status: "awaiting_approval";
  readonly approvalId: string;
  /** 结算权威（`ApprovalRef.authority`，ADR-0320 §5）：客户端据它选 API 基址；venue 写恒在执行环境。 */
  readonly authority: "execution";
  readonly kind: "venue_write";
  readonly intent: unknown;
  readonly preview: unknown;
  readonly reasonCodes: readonly string[];
  readonly executionTargets: readonly ExecutionTargetKind[];
  readonly taintSources?: readonly TaintSource[];
  readonly skillsInContext?: readonly SkillInContext[];
  readonly webhook?: WebhookApprovalContext;
  readonly deadline: string;
  readonly duplicate: boolean;
  readonly message: string;
}

/** 闸内自动档（SIGLA-1833）：策略闸放行、当场执行完的即时输出。 */
export interface VenueExecutedWithinPolicyOutput {
  readonly status: "executed_within_policy";
  readonly approvalId: string;
  readonly authority: "execution";
  readonly kind: "venue_write";
  readonly intent: unknown;
  readonly preview: unknown;
  readonly executionTargets: readonly ExecutionTargetKind[];
  readonly skillsInContext?: readonly SkillInContext[];
  /** 这一刻的审批状态：`executed` / `failed`（极少数没结算完的为 `approved`）。 */
  readonly approvalStatus: ApprovalStatus;
  readonly result: unknown;
  readonly message: string;
}

function skillsInContextField(approval: Pick<VenueWriteApproval, "skillsInContext">): {
  readonly skillsInContext?: readonly SkillInContext[];
} {
  return approval.skillsInContext.length === 0 ? {} : { skillsInContext: approval.skillsInContext };
}

export function venueAwaitingApprovalOutput(
  approval: VenueWriteApproval,
  duplicate: boolean,
  executionTargets: readonly ExecutionTargetKind[] = [],
  webhook: WebhookApprovalContext | null = null,
): VenueAwaitingApprovalOutput {
  return {
    status: "awaiting_approval",
    approvalId: approval.id,
    authority: "execution",
    kind: "venue_write",
    intent: approval.intent,
    preview: approval.preview,
    reasonCodes: approval.reasonCodes,
    executionTargets,
    ...(approval.taintSources.length === 0 ? {} : { taintSources: approval.taintSources }),
    ...skillsInContextField(approval),
    ...(webhook === null ? {} : { webhook }),
    deadline: new Date(approval.deadline).toISOString(),
    duplicate,
    message: duplicate
      ? "An identical order is already waiting for the user's confirmation; do not place it again. Nothing is traded until they approve, and the outcome will appear later as an approval receipt in the conversation."
      : "The user now sees a confirmation card with the priced order (`preview`). Nothing is traded until they approve before the deadline; the order is re-priced and checked again at that moment, and the outcome will appear later as an approval receipt in the conversation. Tell the user it is waiting for their confirmation.",
  };
}

export function venueExecutedWithinPolicyOutput(
  approval: VenueWriteApproval,
  executionTargets: readonly ExecutionTargetKind[] = [],
): VenueExecutedWithinPolicyOutput {
  return {
    status: "executed_within_policy",
    approvalId: approval.id,
    authority: "execution",
    kind: "venue_write",
    intent: approval.intent,
    preview: approval.preview,
    executionTargets,
    ...skillsInContextField(approval),
    approvalStatus: approval.status,
    result: approval.result,
    message:
      approval.status === "executed"
        ? "The order was within the user's automatic trading limits, so it was placed without asking; `result` has the outcome. Tell the user what was done."
        : approval.status === "failed"
          ? "The order was within the user's automatic trading limits, but it was not placed; `result` says why. Tell the user."
          : "The order was within the user's automatic trading limits and was being placed when it was interrupted; the outcome will appear later as an approval receipt in the conversation. Do not place it again.",
  };
}
