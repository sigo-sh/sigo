import { DurableObject } from "cloudflare:workers";
import { ZodError } from "zod";

import { migrateNamespaces } from "@sigla/do-sqlite";
import {
  drainOutbox,
  enqueue,
  ensureOutboxSchema,
  nextOutboxDueAt,
  runAlarm,
  type SinkRegistry,
} from "@sigla/durable-work";
import { currentTraceCarrierOrNull, reportDeadLetter } from "@sigla/observability/cloudflare";
import {
  approvalProjectionOf,
  createTradeExecutionRepositories,
  TRADE_EXECUTION_MIGRATIONS,
  TradeExecutionEnvironment,
  type AbandonDelegationResult,
  type DelegationsView,
  type ExecutionAnswerResult,
  type ExecutionApprovalProjection,
  type ExecutionEvent,
  type ExecutionReadiness,
  type IssueDelegationResult,
  type LiveDeploymentGrant,
  type LiveDeploymentProposal,
  type LiveDeploymentProposalOutcome,
  type LiveRetireRef,
  type ReadinessQuery,
  type RevokeDelegationResult,
  type RoutineTradeGrantView,
  type SessionClient,
  type SetKillSwitchResult,
  type SetRoutineGrantResult,
  type SubmitDelegationResult,
  type TradeWriteOutcome,
  type TradeWriteRequest,
  type TradingPolicyView,
  type UpdateTradingPolicyResult,
} from "@sigla/trade-execution/server";

import type { Env } from "../bindings";
import {
  createExecutionApprovalGateway,
  createExecutionOrderGateway,
  createExecutionReaders,
  deploymentNetworkOf,
  placeOrdersMaxOf,
  readAttestationSigner,
  readDelegationKekRing,
} from "../platform/hl";
import { EgressColo, HlRequestMeter } from "../platform/metrics";
import { executionOutboxSinks, topicOf } from "../platform/outboxSinks";

/** 会话路由交给 DO 的身份（会话已由 Worker 经 server 实时复验，ADR-0320 §5）。 */
export interface ExecutionIdentity {
  readonly userId: string;
  /** 会话钱包（所有者 master）。 */
  readonly masterAddress: string;
  readonly client: SessionClient;
}

/** 节拍兜底间隔：任一 task 抛错时一分钟后再来（ADR-0330 §2「先排后干」）。 */
const ALARM_FALLBACK_MS = 60_000;

/** 只放行能调松策略 / 解除 kill switch 的会话：手机（ADR-0197 §2，会话能力表 `raisePolicyLimit`）。 */
function canRaiseLimit(client: SessionClient): boolean {
  return client === "mobile";
}

function logFailure(event: string, error: unknown): void {
  console.error(
    JSON.stringify({ event, error: error instanceof Error ? error.name : String(error) }),
  );
}

/**
 * 交易执行环境的所有者 DO（ADR-0320 §1 / §5，SIG-88）：DO 名 = users 的 user_id。只做平台装配——迁移、密钥现读、HL 出站、事务 outbox、
 * alarm 节拍；用例全在 `@sigla/trade-execution/server` 的 {@link TradeExecutionEnvironment}。委托 key 只在这个 DO 里解密、只交给执行网关。
 * 节拍：未结算审批的最早 deadline、委托巡检、outbox 最早到期，三者取早（理由全在状态里，收尾按最新状态重算）。
 */
export class ExecutionOwner extends DurableObject<Env> {
  private readonly environment: TradeExecutionEnvironment;
  private readonly outboxSinks: SinkRegistry;
  private readonly colo = new EgressColo();
  private readonly userId: string;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // 迁移是同步的：构造函数跑完之前 DO 不接任何请求。失败即构造失败、本次不服务。
    try {
      migrateNamespaces(ctx.storage, [TRADE_EXECUTION_MIGRATIONS], () => new Date());
      ensureOutboxSchema(ctx.storage.sql);
    } catch (error) {
      logFailure("execution_schema_migration_failed", error);
      throw error;
    }
    const repos = createTradeExecutionRepositories(ctx.storage);
    // 所有者 user_id（DO 名）：alarm 唤醒时没有名字，按名字寻址时记下、alarm 里读回。
    if (ctx.id.name !== undefined) repos.marks.set("owner_id", ctx.id.name);
    const remembered = repos.marks.get("owner_id");
    this.userId = ctx.id.name ?? (typeof remembered === "string" ? remembered : "unknown");
    this.outboxSinks = executionOutboxSinks(env);
    const meter = async () => {
      await this.colo.probe();
      return new HlRequestMeter(env.BOT_METRICS, this.userId, this.colo.current());
    };
    this.environment = new TradeExecutionEnvironment({
      repos,
      ownerId: () => this.userId,
      network: deploymentNetworkOf(env),
      keks: () => readDelegationKekRing(env),
      attestation: () => readAttestationSigner(env),
      approvalGateway: createExecutionApprovalGateway(meter),
      readers: createExecutionReaders(meter),
      orderGateway: createExecutionOrderGateway(meter),
      maxOrders: () => Promise.resolve(placeOrdersMaxOf(env)),
      canRaiseLimit,
      emit: (event) => this.emit(event),
      rearm: () => this.scheduleAlarm(),
      reportVenueError: (stage, error) => {
        logFailure(`delegation_${stage}_venue_error`, error);
      },
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
    });
    // 驱逐 / 发版重启后：卡在 approved 的审批按 cloid 回读收口（不重发），再按状态补挂 alarm。
    void ctx.blockConcurrencyWhile(async () => {
      try {
        await this.environment.recoverInterrupted();
      } catch (error) {
        logFailure("execution_recover_failed", error);
      }
      await this.scheduleAlarm();
    });
  }

  // —— 写意图端口（`TradeExecutionRpc` 转进来）——

  request(request: TradeWriteRequest): Promise<TradeWriteOutcome> {
    return this.environment.request(request);
  }

  readiness(query: ReadinessQuery): ExecutionReadiness {
    return this.environment.readiness(query);
  }

  approvals(ids: readonly string[]): ExecutionApprovalProjection[] {
    return this.environment.approvalProjections(ids);
  }

  // —— Routine 交易授权（SIG-91）——

  routineGrants(routineIds: readonly string[]): RoutineTradeGrantView[] {
    return this.environment.routineGrants(routineIds);
  }

  revokeRoutineGrant(routineId: string): boolean {
    const revoked = this.environment.revokeRoutineGrant(routineId);
    if (revoked) logRoutineGrantEvent(this.userId, "routine_grant_revoke", "bot");
    return revoked;
  }

  /** 所有者会话开 / 改预算：开与调高只在手机（判定在环境里按会话 `client` 做）。 */
  setRoutineGrant(
    identity: ExecutionIdentity,
    routineId: string,
    body: unknown,
  ): SetRoutineGrantResult {
    this.ensureOwner(identity);
    const result = this.environment.setRoutineGrant(routineId, body, identity.client);
    logRoutineGrantEvent(this.userId, "routine_grant_set", result.ok ? "ok" : result.error);
    return result;
  }

  /** 所有者会话关掉一条 Routine 的自动下单（三端都行）：回这次是否真的关了一条。 */
  closeRoutineGrant(identity: ExecutionIdentity, routineId: string): boolean {
    this.ensureOwner(identity);
    const closed = this.environment.revokeRoutineGrant(routineId);
    logRoutineGrantEvent(this.userId, "routine_grant_close", closed ? "ok" : "none");
    return closed;
  }

  /** 所有者会话查这些 Routine 的授权现值。 */
  routineGrantsOf(identity: ExecutionIdentity, routineIds: readonly string[]) {
    this.ensureOwner(identity);
    return this.environment.routineGrants(routineIds);
  }

  // —— 实盘部署名册（SIG-90）——

  proposeLiveDeployment(proposal: LiveDeploymentProposal): Promise<LiveDeploymentProposalOutcome> {
    return this.environment.proposeLiveDeployment(proposal);
  }

  grantLiveDeployment(request: { readonly coin: string; readonly scriptVersion: string }) {
    return this.environment.grantLiveDeployment(request);
  }

  liveDeploymentOfGrant(grantId: string): string | null {
    return this.environment.liveDeploymentOfGrant(grantId);
  }

  retireDeployment(ref: LiveRetireRef, reason: "stopped" | "start_failed"): boolean {
    const retired = this.environment.retireDeployment(ref, reason);
    if (retired) logLiveEvent(this.userId, `live_deployment_${reason}`, ref.deploymentId ?? null);
    return retired;
  }

  // —— 会话面（HTTP 路由转进来，会话已复验）——

  /** 答交易审批：批准即同步执行那份已存的意图；只认手机批准（拒绝不限端）。回结算后的投影，或失败码。 */
  async answerApproval(
    identity: ExecutionIdentity,
    approvalId: string,
    approved: boolean,
  ): Promise<ExecutionApprovalProjection | Exclude<ExecutionAnswerResult, { ok: true }>["error"]> {
    this.ensureOwner(identity);
    const result = await this.environment.answer(approvalId, approved, identity.client);
    return result.ok ? approvalProjectionOf(result.approval) : result.error;
  }

  /** `GET /delegations`：先巡检（过期即销毁 key、在途待核的核一次链），再回视图；不含任何 key 材料。 */
  async delegationsView(identity: ExecutionIdentity): Promise<DelegationsView> {
    this.ensureOwner(identity);
    await this.environment.delegations.sweep();
    return this.environment.delegations.view();
  }

  async issueDelegation(identity: ExecutionIdentity): Promise<IssueDelegationResult> {
    this.ensureOwner(identity);
    const result = await this.environment.delegations.issue({
      venue: "hl",
      master: identity.masterAddress,
    });
    logDelegationEvent(identity.userId, "delegation_issue", result.ok ? "ok" : result.error);
    return result;
  }

  async submitDelegation(
    identity: ExecutionIdentity,
    requestId: string,
    body: unknown,
  ): Promise<SubmitDelegationResult> {
    this.ensureOwner(identity);
    const result = await this.environment.delegations.submit({
      requestId,
      master: identity.masterAddress,
      body,
    });
    logDelegationEvent(
      identity.userId,
      "delegation_submit",
      result.ok ? result.delegation.status : result.error,
      result.ok ? undefined : result.detail,
    );
    return result;
  }

  async revokeDelegation(identity: ExecutionIdentity): Promise<RevokeDelegationResult> {
    this.ensureOwner(identity);
    const result = await this.environment.delegations.revoke({ venue: "hl" });
    logDelegationEvent(
      identity.userId,
      "delegation_revoke",
      result.request === null ? "no_request" : "ok",
    );
    return result;
  }

  async abandonDelegation(
    identity: ExecutionIdentity,
    requestId: string,
  ): Promise<AbandonDelegationResult> {
    this.ensureOwner(identity);
    const result = await this.environment.delegations.abandon({
      requestId,
      master: identity.masterAddress,
    });
    logDelegationEvent(
      identity.userId,
      "delegation_abandon",
      result.ok ? result.delegation.status : result.error,
    );
    return result;
  }

  tradingPolicyView(identity: ExecutionIdentity): TradingPolicyView {
    this.ensureOwner(identity);
    return this.environment.tradingPolicy.view(identity.client);
  }

  updateTradingPolicy(identity: ExecutionIdentity, body: unknown): UpdateTradingPolicyResult {
    this.ensureOwner(identity);
    const result = this.environment.updateTradingPolicy(body, identity.client);
    logPolicyEvent(identity, "trading_policy_update", result.ok ? "ok" : result.error);
    return result;
  }

  setKillSwitch(identity: ExecutionIdentity, engaged: boolean): SetKillSwitchResult {
    this.ensureOwner(identity);
    const result = this.environment.setKillSwitch(engaged, identity.client);
    logPolicyEvent(
      identity,
      engaged ? "kill_switch_engage" : "kill_switch_release",
      result.ok ? "ok" : result.error,
    );
    return result;
  }

  /** `GET /live-deployments`：没退役的实盘部署（授权中 + 运行中）。 */
  liveDeployments(identity: ExecutionIdentity): readonly LiveDeploymentGrant[] {
    this.ensureOwner(identity);
    return this.environment.liveDeployments();
  }

  /** 所有者撤销一个运行中的实盘部署：只在手机会话（同调松策略）；回撤掉的那行，没有 / 已退役为 null，非手机回 `phone_required`。 */
  revokeLiveDeployment(
    identity: ExecutionIdentity,
    deploymentId: string,
  ): LiveDeploymentGrant | null | "phone_required" {
    this.ensureOwner(identity);
    if (!canRaiseLimit(identity.client)) return "phone_required";
    const revoked = this.environment.revokeLiveDeployment(deploymentId);
    logLiveEvent(this.userId, "live_deployment_revoke", revoked === null ? "none" : deploymentId);
    return revoked;
  }

  // —— 节拍 ——

  override async alarm(): Promise<void> {
    await runAlarm(this.ctx.storage, {
      fallbackMs: ALARM_FALLBACK_MS,
      tasks: [
        { name: "environment", run: () => this.environment.tick() },
        { name: "outbox", run: () => this.drainOutbox() },
      ],
      reschedule: () => this.nextWakeAt(),
    });
  }

  /** 同步入 outbox（与触发它的状态变更同一同步段）；投递节拍在微任务里拨近。形状不合只记日志，不把状态变更拖回滚。 */
  private emit(event: ExecutionEvent): void {
    const now = Date.now();
    try {
      enqueue(this.ctx.storage.sql, topicOf(event), event, {
        now,
        trace: currentTraceCarrierOrNull(),
      });
    } catch (error) {
      if (!(error instanceof ZodError)) throw error;
      logFailure("execution_event_invalid", error);
      return;
    }
    queueMicrotask(() => {
      this.scheduleAlarm().catch((error: unknown) => {
        logFailure("execution_outbox_arm_failed", error);
      });
    });
  }

  private async drainOutbox(): Promise<number | null> {
    const { nextDueAt } = await drainOutbox({
      sql: this.ctx.storage.sql,
      sinks: this.outboxSinks,
      now: () => Date.now(),
      // 只记 topic 与异常类名，不记载荷（ADR-0330 §2）
      onDead: ({ topic, attempts, errorClass }) => {
        console.error(
          JSON.stringify({ event: "execution_outbox_dead", topic, attempts, errorClass }),
        );
        reportDeadLetter("execution_outbox_dead", { topic, attempts, errorClass });
      },
    });
    return nextDueAt;
  }

  private nextWakeAt(): number | null {
    const times = [this.environment.nextAt(), nextOutboxDueAt(this.ctx.storage.sql)].filter(
      (at): at is number => at !== null,
    );
    return times.length === 0 ? null : Math.min(...times);
  }

  private async scheduleAlarm(): Promise<void> {
    const at = this.nextWakeAt();
    if (at === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(at);
  }

  private ensureOwner(identity: ExecutionIdentity): void {
    if (identity.userId !== this.userId) throw new Error("identity does not own this object");
  }
}

/** 抹掉 HL 原文里的地址再截断。原文只进这条日志，不进用户文案。 */
function scrubVenueDetail(detail: string): string {
  return detail.replace(/0x[0-9a-fA-F]+/g, "0x…").slice(0, 200);
}

/** 委托授权运营日志：事件名、user_id、结局码，以及抹过地址的 HL 原文（SIGLA-1646；无地址、无签名、无 key 材料）。 */
function logDelegationEvent(userId: string, event: string, outcome: string, detail?: string): void {
  console.warn(
    JSON.stringify({
      event,
      user_id: userId,
      outcome,
      ...(detail === undefined ? {} : { detail: scrubVenueDetail(detail) }),
    }),
  );
}

/** 实盘名册的运营日志：事件名、user_id、部署 id（不含策略内容）。 */
function logRoutineGrantEvent(userId: string, event: string, outcome: string): void {
  console.log(JSON.stringify({ event, user_id: userId, outcome }));
}

function logLiveEvent(userId: string, event: string, deploymentId: string | null): void {
  console.warn(JSON.stringify({ event, user_id: userId, deployment_id: deploymentId }));
}

/** 策略 / kill switch 的运营日志：只记事件名、端与结局码（SIGLA-1646，不含策略数值）。 */
function logPolicyEvent(identity: ExecutionIdentity, event: string, outcome: string): void {
  console.warn(
    JSON.stringify({ event, user_id: identity.userId, client: identity.client, outcome }),
  );
}
