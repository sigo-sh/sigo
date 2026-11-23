import type { ToolNetwork } from "@sigla/agent-tooling";
import type {
  ApprovalExecutor,
  ApprovalRecoverer,
  SettlementSurface,
} from "@sigla/approval-protocol";
import type { KekRing } from "@sigla/shared-kernel/server";

import {
  liveDeploymentVerdict,
  type LiveDeploymentVerdict,
} from "../domain/calculators/write/liveDeploymentGate";
import {
  autoTradeWidens,
  type RoutineTradeGrantView,
} from "../domain/calculators/write/routineAutoTradeBudget";
import { delegationRenewalNoticeAt } from "../domain/entities/delegation";
import type { ExecutionApproval } from "../domain/entities/executionApproval";
import {
  LIVE_GRANT_TTL_MS,
  type LiveDeploymentGrant,
} from "../domain/entities/liveDeploymentGrant";
import {
  renewalNoticeLiveDeployments,
  type LiveDeploymentReport,
} from "../domain/entities/liveDeploymentReport";
import type { SessionClient } from "../domain/entities/tradingPolicy";
import type { ExecutionEvent } from "../domain/value-objects/executionEvents";
import {
  LiveDeploymentIntentSchema,
  START_LIVE_DEPLOYMENT_ACTION,
  type LiveDeploymentGrantResult,
} from "../domain/value-objects/write/liveDeploymentIntent";
import { RoutineGrantRequestSchema } from "../domain/value-objects/write/routineGrantProtocol";
import { storedRunClaimsOf } from "../domain/value-objects/write/writeOrigin";
import type { AttestationSigner } from "../infrastructure/crypto/agentAuthorizationAttestation";
import type { TradeExecutionRepositories } from "../infrastructure/sqlite/tradeExecutionDatabase";
import type { AgentApprovalGateway } from "../venues/hl/infrastructure/hlAgentApproval";
import type { HlReaders } from "../venues/hl/read/hlReaders";
import type { HlOrderGateway } from "../venues/hl/write/core/hlOrderPorts";
import { HlWriteLane } from "../venues/hl/write/core/hlWriteLane";
import type { HlWritePipelineDeps } from "../venues/hl/write/core/HlWritePipeline";
import { approvalProjectionOf } from "./approval/approvalProjection";
import { ExecutionApprovals, type ExecutionAnswerResult } from "./approval/ExecutionApprovals";
import { DelegationService } from "./delegation/DelegationService";
import { HlVenueWrites } from "./HlVenueWrites";
import {
  failureStatusOf,
  type AgentWriteOutcome,
  type AgentWriteRequest,
  type ExecutionApprovalProjection,
  type ExecutionReadiness,
  type LiveDeploymentProposal,
  type LiveDeploymentProposalOutcome,
  type LiveRetireRef,
  type ReadinessQuery,
  type TradeWriteOutcome,
  type TradeWriteRequest,
} from "./port/TradeExecutionPort";
import { readRoutineAutoTradeBudget } from "./write/core/routineAutoTradeReader";
import { storedClaimsReader } from "./write/core/storedClaimsReader";
import {
  TradingPolicyService,
  type SetKillSwitchResult,
  type UpdateTradingPolicyResult,
} from "./write/TradingPolicyService";

export type SetRoutineGrantResult =
  | { readonly ok: true; readonly grant: RoutineTradeGrantView | null }
  | { readonly ok: false; readonly error: "phone_required" }
  | { readonly ok: false; readonly error: "invalid_budget"; readonly message: string };

/** 交易执行环境的平台依赖（`apps/execution` 的 `ExecutionOwner` DO 装配）。 */
export interface TradeExecutionEnvironmentDeps {
  readonly repos: TradeExecutionRepositories;
  readonly ownerId: () => string;
  /** 部署 Worker 的 HL 网（委托授权签发的网；没有委托时 Routine 来源写意图的网）。 */
  readonly network: ToolNetwork;
  readonly keks: () => Promise<KekRing>;
  readonly attestation: () => Promise<AttestationSigner>;
  readonly approvalGateway: AgentApprovalGateway;
  readonly readers: (network: ToolNetwork) => Promise<HlReaders>;
  readonly orderGateway: HlOrderGateway;
  /** 一批下单至多几笔（缺省 10）。 */
  readonly maxOrders: () => Promise<number>;
  /** 会话签发端能否调松策略 / 解除 kill switch（只在手机，ADR-0197 §2）。 */
  readonly canRaiseLimit: (client: SessionClient) => boolean;
  /** 同步入事务 outbox（ADR-0330 §2），由 DO 节拍投 `EXECUTION_EVENTS`。 */
  readonly emit: (event: ExecutionEvent) => void;
  /** 状态里的下一拍变了（审批 deadline / 委托巡检）：请 DO 重拨 alarm。 */
  readonly rearm: () => Promise<void>;
  readonly reportVenueError: (stage: "submit" | "confirm", error: unknown) => void;
  readonly now: () => Date;
  readonly newId: () => string;
}

/**
 * 一个所有者的交易执行环境（ADR-0320 §1 / §2，SIG-88）：委托授权、交易策略与 kill switch、策略闸 + HL 写管线、`venue_write` 审批结算
 * 权威、执行账本、外发事件。`apps/execution` 的所有者 DO 只做平台装配，用例都在这里。委托 key 只在本对象的签名口里出现。
 */
export class TradeExecutionEnvironment {
  readonly delegations: DelegationService;
  readonly tradingPolicy: TradingPolicyService;
  readonly approvals: ExecutionApprovals;
  private readonly writes: HlVenueWrites;
  private readonly deps: TradeExecutionEnvironmentDeps;

  constructor(deps: TradeExecutionEnvironmentDeps) {
    this.deps = deps;
    const { repos } = deps;
    this.delegations = new DelegationService({
      repository: repos.delegations,
      ownerId: deps.ownerId,
      network: deps.network,
      keks: deps.keks,
      attestation: deps.attestation,
      gateway: deps.approvalGateway,
      sweeps: {
        arm: async (at) => {
          repos.marks.set("delegation_sweep_at", at);
          await deps.rearm();
        },
        disarm: async () => {
          repos.marks.delete("delegation_sweep_at");
          await deps.rearm();
        },
      },
      // 推送策略（冷却 / 静音 / 配额）在 bot：这里只把事实入 outbox，入了即算投出（bot 侧按 noticeAt 幂等）
      notifyExpiring: (delegation) => {
        deps.emit({
          type: "delegation.expiring",
          ownerId: deps.ownerId(),
          noticeAt: new Date(delegationRenewalNoticeAt(delegation)).toISOString(),
          liveDeployments: renewalNoticeLiveDeployments(
            this.liveDeploymentReport(),
            deps.now().getTime(),
          ),
        });
        return Promise.resolve(true);
      },
      now: deps.now,
      newId: deps.newId,
      reportVenueError: deps.reportVenueError,
    });
    this.tradingPolicy = new TradingPolicyService({
      repository: repos.tradingPolicy,
      executions: repos.executions,
      audit: repos.audit,
      canRaiseLimit: deps.canRaiseLimit,
      tradingNetwork: () => this.delegations.activeNetwork("hl"),
      now: deps.now,
    });
    const pipelineDeps: HlWritePipelineDeps = {
      executions: repos.executions,
      audit: repos.audit,
      claims: storedClaimsReader(repos.runClaims, repos.routineGrants),
      approvals: () => this.approvals,
      readers: deps.readers,
      signing: this.delegations,
      gateway: deps.orderGateway,
      settings: () => this.tradingPolicy.settings(),
      deploymentNetwork: deps.network,
      lane: new HlWriteLane(deps.now),
      now: deps.now,
    };
    this.writes = new HlVenueWrites({
      pipeline: pipelineDeps,
      maxOrders: deps.maxOrders,
      delegations: () => this.delegations.view().delegations,
      liveRoster: (request, network) => this.liveRosterVerdict(request, network),
    });
    this.approvals = new ExecutionApprovals({
      repository: repos.approvals,
      executorFor: (action) =>
        action === START_LIVE_DEPLOYMENT_ACTION
          ? this.executeLiveGrant
          : this.writes.executorFor(action),
      // 开实盘的授权登记幂等（同一 grant_id 不重复登记），被驱逐打断的批准直接再跑一遍收口
      recovererFor: (action) =>
        action === START_LIVE_DEPLOYMENT_ACTION
          ? this.executeLiveGrant
          : this.writes.recovererFor(action),
      routineOf: (runId) =>
        runId === null ? null : (repos.runClaims.get(runId)?.routine?.routineId ?? null),
      rearm: deps.rearm,
      onResolved: (approval) => this.approvalChanged(approval),
      now: deps.now,
    });
  }

  // —— 写意图端口（ADR-0320 §2 D3）——

  async request(request: TradeWriteRequest): Promise<TradeWriteOutcome> {
    if ("request" in request) {
      return { status: "strategy", outcome: await this.writes.strategy.submit(request.request) };
    }
    return this.agentRequest(request);
  }

  private async agentRequest(request: AgentWriteRequest): Promise<AgentWriteOutcome> {
    const { origin } = request;
    // 没有 Run 的写调用（极少数）也要一份快照：按 tool 调用 id 立一个只属于它的键
    const runKey = origin.runId ?? `call:${origin.toolCallId}`;
    this.deps.repos.runClaims.save(runKey, storedRunClaimsOf(origin));
    const outcome = await this.writes.request(request.action, request.input, {
      botId: origin.botId,
      owner: request.account.toLowerCase() as `0x${string}`,
      runId: runKey,
      source: origin.type,
      toolCallId: origin.toolCallId,
      taintSources: origin.claims.taintSources,
      skillsInContext: origin.claims.skillsInContext,
      customEndpointContext: origin.claims.customEndpointContext,
      inFlightTools: origin.claims.toolCalls,
    });
    if (!outcome.ok)
      return { status: failureStatusOf(outcome.output.error), output: outcome.output };
    const createdAt =
      this.deps.repos.approvals.get(outcome.output.approvalId)?.createdAt ??
      this.deps.now().toISOString();
    return outcome.output.status === "awaiting_approval"
      ? { status: "awaiting_approval", output: outcome.output, createdAt }
      : { status: "executed_within_policy", output: outcome.output, createdAt };
  }

  // —— 实盘部署名册（SIG-90，ADR-0320 §6）——

  /** 开实盘提议：建一张 `live_deployment` 审批（只认手机批准）；批准后 {@link executeLiveGrant} 写名册。 */
  async proposeLiveDeployment(
    proposal: LiveDeploymentProposal,
  ): Promise<LiveDeploymentProposalOutcome> {
    const requested = await this.approvals.requestLiveDeployment({
      botId: proposal.botId,
      action: START_LIVE_DEPLOYMENT_ACTION,
      intent: {
        coin: proposal.coin,
        scriptVersion: proposal.scriptVersion,
        request: proposal.request,
      },
      preview: proposal.preview,
      sourceRunId: proposal.sourceRunId,
      sourceToolCallId: proposal.sourceToolCallId,
      taintSources: proposal.taintSources,
      ...(proposal.skillsInContext === undefined
        ? {}
        : { skillsInContext: proposal.skillsInContext }),
    });
    const { approval, duplicate } = requested;
    return {
      status: "awaiting_approval",
      approvalId: approval.id,
      authority: "execution",
      preview: approval.preview,
      deadline: new Date(approval.deadline).toISOString(),
      createdAt: approval.createdAt,
      duplicate,
    };
  }

  /** 批准后的执行：写名册 `granted`（授权 id = 审批 id，10 分钟内 strategy 必须带着它绑部署）。 */
  private readonly executeLiveGrant: ApprovalExecutor<ExecutionApproval> &
    ApprovalRecoverer<ExecutionApproval> = (approval) => {
    const intent = LiveDeploymentIntentSchema.safeParse(approval.intent);
    if (!intent.success) {
      return Promise.resolve({
        ok: false,
        result: {
          ok: false,
          error: "invalid_intent",
          message: "The live start request is malformed.",
        },
      });
    }
    const grant = this.grantLive({
      grantId: approval.id,
      coin: intent.data.coin,
      scriptVersion: intent.data.scriptVersion,
    });
    return Promise.resolve({
      ok: true,
      result: {
        ok: true,
        grantId: grant.grantId,
        expiresAt: new Date(grant.expiresAt).toISOString(),
      } satisfies LiveDeploymentGrantResult,
    });
  };

  /** 手机会话在 App 里直接开实盘：会话本身就是批准（strategy 已验会话是手机），直接发授权。 */
  grantLiveDeployment(request: { readonly coin: string; readonly scriptVersion: string }): {
    readonly grantId: string;
  } {
    const { grantId } = this.grantLive({
      grantId: this.deps.newId(),
      coin: request.coin,
      scriptVersion: request.scriptVersion,
    });
    return { grantId };
  }

  private grantLive(input: {
    readonly grantId: string;
    readonly coin: string;
    readonly scriptVersion: string | null;
  }): LiveDeploymentGrant {
    const grant = this.deps.repos.liveDeployments.grant({
      ...input,
      network: this.delegations.activeNetwork("hl") ?? this.deps.network,
      expiresAt: this.deps.now().getTime() + LIVE_GRANT_TTL_MS,
    });
    void this.deps.rearm();
    return grant;
  }

  /**
   * 策略部署来源的写过名册闸（SIG-90）：名册里已绑定的部署看状态与币 / 网络；首笔带着授权来的在这里绑定（同一同步段内读 + 绑，没有
   * 并发窗口）。
   */
  private liveRosterVerdict(
    request: {
      readonly deploymentId: string;
      readonly grantId?: string | undefined;
      readonly override: { readonly coin: string };
    },
    network: ToolNetwork,
  ): LiveDeploymentVerdict {
    const roster = this.deps.repos.liveDeployments;
    const verdict = liveDeploymentVerdict({
      byDeployment: roster.byDeployment(request.deploymentId),
      byGrant: request.grantId === undefined ? null : roster.byGrant(request.grantId),
      coin: request.override.coin,
      network,
      nowMs: this.deps.now().getTime(),
    });
    if (verdict.kind === "bind" && roster.bind(verdict.grantId, request.deploymentId) === null) {
      return { kind: "deny", reason: "deployment_not_granted" };
    }
    return verdict;
  }

  /** 退役（停止 / 启动没成）：先按部署找，再按授权找（只退还没绑部署的授权，已绑的只认部署 id）。幂等。 */
  retireDeployment(ref: LiveRetireRef, reason: "stopped" | "start_failed"): boolean {
    const roster = this.deps.repos.liveDeployments;
    const retired =
      (ref.deploymentId === undefined
        ? null
        : roster.retire({ deploymentId: ref.deploymentId }, reason)) ??
      (ref.grantId === undefined ? null : roster.retire({ grantId: ref.grantId }, reason));
    return retired !== null;
  }

  /** 这份授权绑上的部署（开部署幂等用，SIG-47）：没这份授权 / 还没绑 → null。 */
  liveDeploymentOfGrant(grantId: string): string | null {
    return this.deps.repos.liveDeployments.byGrant(grantId)?.deploymentId ?? null;
  }

  /** 所有者在手机上撤销一个运行中的实盘部署：名册作废，它之后的写一律被拒。 */
  revokeLiveDeployment(deploymentId: string): LiveDeploymentGrant | null {
    return this.deps.repos.liveDeployments.retire({ deploymentId }, "revoked");
  }

  /** 没退役的实盘部署（授权中 + 运行中）。 */
  liveDeployments(): readonly LiveDeploymentGrant[] {
    return this.deps.repos.liveDeployments.listOpen();
  }

  readiness(query: ReadinessQuery): ExecutionReadiness {
    // strategy 顺带报的实盘部署数：续期提醒据此注明依赖它的部署数（SIGLA-2152）
    if (query.report !== undefined) {
      this.deps.repos.marks.set("live_deployment_report", {
        count: query.report.liveDeployments,
        reportedAt: this.deps.now().toISOString(),
      } satisfies LiveDeploymentReport);
    }
    return this.writes.strategy.readiness();
  }

  approvalProjections(ids: readonly string[]): ExecutionApprovalProjection[] {
    return this.deps.repos.approvals.listByIds(ids).map(approvalProjectionOf);
  }

  // —— Routine 交易授权（SIG-91，ADR-0320 §7）——

  /** 这些 Routine 的授权现值（没开的不回）：预算已花按执行账本现算。 */
  routineGrants(routineIds: readonly string[]): RoutineTradeGrantView[] {
    return this.deps.repos.routineGrants.list(routineIds).flatMap(({ routineId, autoTrade }) => {
      const budget = readRoutineAutoTradeBudget(this.deps.repos.executions, {
        routineId,
        autoTrade,
      });
      return budget === null ? [] : [{ ...budget, routineId, since: autoTrade.since }];
    });
  }

  /**
   * 开 / 改 Routine 的自动下单预算（会话面）：开与调高是放宽，只在手机会话（ADR-0197 §2）；调低三端都行（沿用起算时刻，已花不清零）。
   * 授权键是 bot 那边的 routineId，这里不核对 Routine 在不在（不在的 id 永远没有 Run 来源，授权无处可用）。
   */
  setRoutineGrant(routineId: string, body: unknown, client: SessionClient): SetRoutineGrantResult {
    const parsed = RoutineGrantRequestSchema.safeParse(body);
    if (!parsed.success) {
      return {
        ok: false,
        error: "invalid_budget",
        message: parsed.error.issues[0]?.message ?? "invalid budget",
      };
    }
    const { budgetUsd } = parsed.data;
    const { routineGrants } = this.deps.repos;
    const current = routineGrants.get(routineId);
    const widens = autoTradeWidens(current, { budgetUsd });
    if (widens && !this.deps.canRaiseLimit(client)) return { ok: false, error: "phone_required" };
    routineGrants.set(routineId, budgetUsd, { keepSince: !widens });
    return { ok: true, grant: this.routineGrants([routineId])[0] ?? null };
  }

  /** 关 / 撤销（会话面关三端都行；bot 删 Routine / 改 webhook 经 RPC 调）：幂等，回这次是否真的撤了一条。 */
  revokeRoutineGrant(routineId: string): boolean {
    return this.deps.repos.routineGrants.revoke(routineId);
  }

  // —— 会话面（HTTP 路由经 DO 调）——

  answer(
    approvalId: string,
    approved: boolean,
    surface: SettlementSurface,
  ): Promise<ExecutionAnswerResult> {
    return this.approvals.answer(approvalId, approved, surface);
  }

  updateTradingPolicy(body: unknown, client: SessionClient): UpdateTradingPolicyResult {
    return this.tradingPolicy.update(body, client);
  }

  setKillSwitch(engaged: boolean, client: SessionClient): SetKillSwitchResult {
    const was = this.tradingPolicy.settings().killSwitch.engaged;
    const result = this.tradingPolicy.setKillSwitch(engaged, client);
    // 拉下 / 解除那一刻通知 strategy（SIGLA-2051；消费端 SIG-90）；没通知到的，strategy 问 readiness 时兜底
    if (result.ok && was !== engaged) {
      this.deps.emit({
        type: "kill_switch.changed",
        ownerId: this.deps.ownerId(),
        engaged,
        at: this.deps.now().toISOString(),
      });
    }
    return result;
  }

  // —— DO 生命周期 ——

  /** DO 起来后：驱逐打断的审批按回读收口（不重发）。 */
  recoverInterrupted(): Promise<number> {
    return this.approvals.recoverInterrupted();
  }

  /** 节拍：到点的审批收口、到点的委托巡检；回状态里的下一拍。 */
  async tick(): Promise<number | null> {
    await this.approvals.expireDue();
    this.deps.repos.liveDeployments.expireDue(this.deps.now().getTime());
    const sweepAt = this.sweepAt();
    if (sweepAt !== null && sweepAt <= this.deps.now().getTime()) await this.delegations.sweep();
    return this.nextAt();
  }

  /** 状态里的下一拍：未结算审批的最早 deadline 与委托巡检时刻取早。 */
  nextAt(): number | null {
    const times = [
      this.deps.repos.approvals.nextDeadline(),
      this.deps.repos.liveDeployments.nextExpiry(),
      this.sweepAt(),
    ].filter((at): at is number => at !== null);
    return times.length === 0 ? null : Math.min(...times);
  }

  private sweepAt(): number | null {
    const at = this.deps.repos.marks.get("delegation_sweep_at");
    return typeof at === "number" ? at : null;
  }

  private liveDeploymentReport(): LiveDeploymentReport | null {
    const value = this.deps.repos.marks.get(
      "live_deployment_report",
    ) as LiveDeploymentReport | null;
    return value === null || typeof value.count !== "number" ? null : value;
  }

  /** 结算后投 `approval.changed`：bot 来源的才有投影要推（策略部署来源没有线程）。 */
  private approvalChanged(approval: ExecutionApproval): void {
    if (approval.botId === null) return;
    this.deps.emit({
      type: "approval.changed",
      event: {
        ownerId: this.deps.ownerId(),
        ref: { authority: "execution", id: approval.id },
        status: approval.status,
        version: approval.version,
        decidedBy: approval.decidedBy,
        result: approval.result,
      },
    });
  }
}
