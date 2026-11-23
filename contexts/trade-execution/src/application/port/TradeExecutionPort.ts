import { z } from "zod";

import { TaintSourcesSchema, type SkillInContext, type TaintSource } from "@sigla/agent-tooling";
import type { ApprovalProjection } from "@sigla/approval-protocol";
import {
  LiveReadinessReportSchema,
  LiveWriteRequestSchema,
  type LiveReadiness,
  type LiveReadinessReport,
  type LiveWriteOutcome,
  type LiveWriteRequest,
} from "@sigla/strategy/server";

import type { RoutineTradeGrantView } from "../../domain/calculators/write/routineAutoTradeBudget";
import {
  WRITE_DENIAL_CODES,
  type WriteApprovalReason,
} from "../../domain/calculators/write/writePolicyGate";
import type { ExecutionApprovalKind } from "../../domain/entities/executionApproval";
import { VENUES, type Venue } from "../../domain/value-objects/venue";
import {
  SkillInContextSchema,
  WriteOriginSchema,
  type WriteOrigin,
} from "../../domain/value-objects/write/writeOrigin";
import type { WriteToolFailure } from "../write/core/WritePipeline";
import type {
  VenueAwaitingApprovalOutput,
  VenueExecutedWithinPolicyOutput,
} from "../write/core/writePorts";

// 写意图端口（ADR-0320 §2 D3）：bot 与 strategy 经 service binding 调交易执行环境的唯一入口。端口上没有 `execute` / `recover`——结算后
// 执行与驱逐后回读只由执行环境自己发起，调用方碰不到签名。命名入口 `TradeExecutionRpc`（apps/execution）实现它，末位另带 TraceCarrier。

/** bot 写 tool 的一次写意图：`action` = tool 名，`input` = 模型给的入参（执行环境按 tool 的 schema 校验、规范化）。 */
export interface AgentWriteRequest {
  readonly venue: Venue;
  readonly action: string;
  readonly input: unknown;
  /** 被代理账户（所有者 master，小写）：与委托授权对不上即 `delegation_required`。 */
  readonly account: string;
  readonly origin: Exclude<WriteOrigin, { readonly type: "strategy_deployment" }>;
}

/** strategy 实盘部署的一笔写（SIGLA-2041）：幂等键在 `origin.writeKey`（与 `request.key` 派生同源）。 */
export interface StrategyWriteRequest {
  readonly venue: Venue;
  readonly request: LiveWriteRequest;
  readonly origin: Extract<WriteOrigin, { readonly type: "strategy_deployment" }>;
}

export type TradeWriteRequest = AgentWriteRequest | StrategyWriteRequest;

/** 调用方的 tool 输出（失败）：`denied` = 策略闸拒（底线），`not_sent` = 意图不成立 / 没授权 / 读不到行情等。 */
export type AgentWriteOutcome =
  | {
      readonly status: "awaiting_approval";
      readonly output: VenueAwaitingApprovalOutput;
      /** 审批建立时刻（ISO）：投影与执行环境同一个时长基准（deadline − createdAt = 审批时长）。 */
      readonly createdAt: string;
    }
  | {
      readonly status: "executed_within_policy";
      readonly output: VenueExecutedWithinPolicyOutput;
      readonly createdAt: string;
    }
  | { readonly status: "denied"; readonly output: WriteToolFailure }
  | { readonly status: "not_sent"; readonly output: WriteToolFailure };

export type TradeWriteOutcome =
  AgentWriteOutcome | { readonly status: "strategy"; readonly outcome: LiveWriteOutcome };

const DENIAL_CODES: ReadonlySet<string> = new Set(WRITE_DENIAL_CODES);

/** 写管线的失败输出归到 `denied` / `not_sent`。 */
export function failureStatusOf(error: string): "denied" | "not_sent" {
  return DENIAL_CODES.has(error) ? "denied" : "not_sent";
}

/** 执行环境的就绪状态（strategy 的 `LiveReadiness` 原样；bot 读 tool 的网络也读它）。 */
export type ExecutionReadiness = LiveReadiness;

export interface ReadinessQuery {
  readonly venue: Venue;
  /** strategy 顺带报的实盘部署数（SIGLA-2152）。 */
  readonly report?: LiveReadinessReport | undefined;
}

/** 执行环境审批的投影（客户端卡与 bot 投影共用的线上形状，ADR-0321 §2）。 */
export type ExecutionApprovalProjection = ApprovalProjection<
  ExecutionApprovalKind,
  WriteApprovalReason
>;

/** bot 的开实盘提议（SIG-90）：在执行环境建一张只能在手机上批的 `live_deployment` 审批，批准后写实盘部署名册。 */
export interface LiveDeploymentProposal {
  readonly venue: Venue;
  readonly botId: string;
  /** 确认卡上的币 / 策略版本：写进名册的就是这两项（与卡面一致）。 */
  readonly coin: string;
  readonly scriptVersion: string | null;
  /** 批准后 bot 原样交给 strategy 的开部署入参（执行环境不解）。 */
  readonly request: unknown;
  /** 确认卡快照（`strategy.deployment`，客户端按它渲染）。 */
  readonly preview: unknown;
  readonly sourceRunId: string | null;
  readonly sourceToolCallId: string;
  readonly taintSources: readonly TaintSource[];
  readonly skillsInContext?: readonly SkillInContext[] | undefined;
}

export type LiveDeploymentProposalOutcome =
  | {
      readonly status: "awaiting_approval";
      readonly approvalId: string;
      readonly authority: "execution";
      readonly preview: unknown;
      /** ISO。 */
      readonly deadline: string;
      readonly createdAt: string;
      readonly duplicate: boolean;
    }
  | { readonly status: "not_sent"; readonly error: "invalid_request" };

/** 实盘部署退役的指向：部署 id（已绑）与 / 或授权 id（还没绑部署的授权）。 */
export interface LiveRetireRef {
  readonly deploymentId?: string | undefined;
  readonly grantId?: string | undefined;
}

export interface TradeExecutionPort {
  request(ownerId: string, request: TradeWriteRequest): Promise<TradeWriteOutcome>;
  readiness(ownerId: string, query: ReadinessQuery): Promise<ExecutionReadiness>;
  /** 投影对账：这些 id 的当前状态（不认识的不回）。 */
  approvals(
    ownerId: string,
    ids: readonly string[],
  ): Promise<readonly ExecutionApprovalProjection[]>;
  /** 这些 Routine 的交易授权现值（bot 渲染视图用，SIG-91）：没开的不在结果里；已花按执行账本现算。 */
  routineGrants(
    ownerId: string,
    routineIds: readonly string[],
  ): Promise<readonly RoutineTradeGrantView[]>;
  /** 撤掉一条 Routine 的交易授权（bot 删 Routine / 触发器改成 webhook，SIG-91）：幂等，回这次是否真的撤了一条。 */
  revokeRoutineGrant(ownerId: string, routineId: string): Promise<{ readonly revoked: boolean }>;
  /** 开实盘提议（bot，SIG-90）：建 `live_deployment` 审批。 */
  proposeLiveDeployment(
    ownerId: string,
    proposal: LiveDeploymentProposal,
  ): Promise<LiveDeploymentProposalOutcome>;
  /** 手机会话在 App 里直接开实盘（strategy，SIG-90）：会话本身就是批准，直接发一份授权。 */
  grantLiveDeployment(
    ownerId: string,
    request: { readonly venue: Venue; readonly coin: string; readonly scriptVersion: string },
  ): Promise<{ readonly grantId: string }>;
  /**
   * 开实盘授权绑上的部署（SIG-47）：strategy 收到带授权的开部署先问它，已绑就把那个部署当这次的结果（批准事件重投 / 对账重放不再开第二个、
   * 也不因「授权已用过」判失败）。没这份授权 / 还没绑 → `deploymentId: null`。
   */
  liveDeploymentOfGrant(
    ownerId: string,
    grantId: string,
  ): Promise<{ readonly deploymentId: string | null }>;
  /**
   * 实盘部署 / 授权退役（strategy 停止 / 启动失败，bot 启动没成，SIG-90）：幂等，回这次是否真的退了一条。按授权只退还没绑部署的（已绑的
   * 只认部署 id，SIG-47）。
   */
  retireDeployment(
    ownerId: string,
    ref: LiveRetireRef,
    reason: "stopped" | "start_failed",
  ): Promise<{ readonly retired: boolean }>;
}

/** 对账一次最多问几张（投影里未终结的卡至多几张，留余量）。 */
export const APPROVALS_QUERY_MAX = 100;

export const ApprovalIdsSchema = z.array(z.string().min(1).max(128)).max(APPROVALS_QUERY_MAX);

// —— 入参校验（RPC 两端各自发版：入口按 zod 再校验一遍，对不上回 not_sent / denied，不抛）——

const AgentWriteRequestSchema = z.strictObject({
  venue: z.enum(VENUES),
  action: z.string().min(1).max(128),
  input: z.unknown(),
  account: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  origin: WriteOriginSchema,
});

const StrategyWriteRequestSchema = z.strictObject({
  venue: z.enum(VENUES),
  request: LiveWriteRequestSchema,
  origin: WriteOriginSchema,
});

/** 校验写意图：形状不对回 null（入口按 `not_sent` / strategy 按 `denied` 回）。 */
export function parseTradeWriteRequest(value: unknown): TradeWriteRequest | null {
  if (typeof value === "object" && value !== null && "request" in value) {
    const parsed = StrategyWriteRequestSchema.safeParse(value);
    if (!parsed.success || parsed.data.origin.type !== "strategy_deployment") return null;
    return parsed.data as StrategyWriteRequest;
  }
  const parsed = AgentWriteRequestSchema.safeParse(value);
  if (!parsed.success || parsed.data.origin.type === "strategy_deployment") return null;
  return parsed.data as AgentWriteRequest;
}

export const LiveDeploymentProposalSchema = z.strictObject({
  venue: z.enum(VENUES),
  botId: z.string().min(1).max(128),
  coin: z.string().min(1).max(64),
  scriptVersion: z.string().min(1).max(128).nullable(),
  request: z.unknown(),
  preview: z.unknown(),
  sourceRunId: z.string().min(1).max(128).nullable(),
  sourceToolCallId: z.string().min(1).max(128),
  taintSources: TaintSourcesSchema,
  skillsInContext: z.array(SkillInContextSchema).max(64).optional(),
});

export const LiveGrantRequestSchema = z.strictObject({
  venue: z.enum(VENUES),
  coin: z.string().min(1).max(64),
  scriptVersion: z.string().min(1).max(128),
});

export const LiveGrantIdSchema = z.string().min(1).max(128);

export const LiveRetireRefSchema = z
  .strictObject({
    deploymentId: z.string().min(1).max(128).optional(),
    grantId: z.string().min(1).max(128).optional(),
  })
  .refine((ref) => ref.deploymentId !== undefined || ref.grantId !== undefined);

export const LiveRetireReasonSchema = z.enum(["stopped", "start_failed"]);

export const ReadinessQuerySchema = z.strictObject({
  venue: z.enum(VENUES),
  report: LiveReadinessReportSchema.optional(),
});

export const RoutineIdsSchema = z.array(z.string().min(1).max(128)).max(APPROVALS_QUERY_MAX);

export const RoutineIdSchema = z.string().min(1).max(128);
