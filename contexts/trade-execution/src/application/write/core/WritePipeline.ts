import type { z } from "zod";

import {
  taintsContext,
  type ExecutionTargetKind,
  type SkillInContext,
  type TaintSource,
  type ToolNetwork,
  type WriteIntentSource,
} from "@sigla/agent-tooling";
import type { Address } from "@sigla/shared-kernel/server";
import { liveCloidOf, type LiveCloidLeg } from "@sigla/strategy/server";

import {
  deploymentOverrideDenials,
  type DeploymentOverride,
  type DeploymentOverrideDenial,
  type DeploymentWriteFacts,
} from "../../../domain/calculators/write/deploymentOverrideGate";
import {
  webhookSignalCheck,
  withWebhookSignal,
  type WebhookSignalCheck,
  type WebhookSignalLeg,
} from "../../../domain/calculators/write/webhookSignalGate";
import type {
  GateContext,
  GateVerdict,
  WriteApprovalReason,
  WriteDenialCode,
} from "../../../domain/calculators/write/writePolicyGate";
import type { Delegation } from "../../../domain/entities/delegation";
import type { TradingPolicy, TradingPolicySettings } from "../../../domain/entities/tradingPolicy";
import type { VenueExecution } from "../../../domain/entities/venueExecution";
import type { Venue } from "../../../domain/value-objects/venue";
import { executionTargetsOfTools } from "../../../domain/value-objects/write/executionTargets";
import { VENUE_WRITE_APPROVAL_TTL_MS } from "../../../domain/value-objects/write/venueWriteApprovalTtl";
import { skillsInContextAudit } from "../../../domain/value-objects/write/writeClaims";
import type { DelegateAccount } from "../../../infrastructure/crypto/delegationKeyCustody";
import type { VenueExecutionRepository } from "../../../infrastructure/sqlite/repositories/VenueExecutionRepository";
import { readGateContext } from "./gateContextReader";
import { readRunAutoTradeBudget } from "./routineAutoTradeReader";
import {
  venueAwaitingApprovalOutput,
  venueExecutedWithinPolicyOutput,
  type RunWebhook,
  type VenueAwaitingApprovalOutput,
  type VenueExecutedWithinPolicyOutput,
  type VenueWriteApproval,
  type VenueWriteApprovals,
  type WebhookApprovalContext,
  type WriteAuditLog,
  type WriteAuditStage,
  type WriteOriginClaimsReader,
} from "./writePorts";

// 写管线的 venue 无关骨架（ADR-0218 §1 单入口六段，SIGLA-1837 抽出；SIG-87 按 ADR-0320 §1 拆成本骨架 + `venues/<venue>` 的钩子）：意图 → 报价 → 策略闸 → 审批 → 执行账本 → 签名提交 → 回读 → 审计
// 的流程在这里写一遍，各写 tool（下单 / 平仓、撤单、改单、仓位止盈止损 …）只实现差异部分（怎么建意图、怎么报价 / 重报、过哪道闸、
// 发什么 L1 action、回执怎么归结论）。签名账户只在 `withSigner` 的回调里出现、只交给执行网关；本骨架与子类都不持有 key。

/** 写管线要的委托授权能力：选 key（只看网络）与签名口（`DelegationService`）。tool 层拿不到它们。 */
export interface WriteSigning {
  signing(venue: Venue): Delegation | null;
  withSigner<T>(
    venue: Venue,
    sign: (signer: {
      readonly delegation: Delegation;
      readonly account: DelegateAccount;
    }) => Promise<T>,
  ): Promise<{ readonly value: T } | null>;
}

/** venue 无关的写管线依赖（venue 专属的读口 / 执行网关由 `venues/<venue>` 的子类再加）。 */
export interface WritePipelineDeps {
  readonly executions: VenueExecutionRepository;
  readonly audit: WriteAuditLog;
  /** 写意图来源 Run 的事实（入口 / 模型来源 / Routine 交易授权 / webhook 来件，ADR-0320 §2），由 bot 实现。 */
  readonly claims: WriteOriginClaimsReader;
  readonly approvals: () => VenueWriteApprovals;
  readonly signing: WriteSigning;
  /** （venue, 网络）串行队列：所有写 tool 共用同一条（同一把委托 key）。 */
  readonly lane: WriteLane;
  /** 所有者的交易策略与 kill switch（每次现读：批准 / 执行时用的是那一刻的设置）。 */
  readonly settings: () => TradingPolicySettings;
  /**
   * 没有 active 委托授权时 Routine 来源写意图的网络（= 读 tool 的网络：部署 Worker 的 `HL_NETWORK`，spec §6「网络」）：照样报价、
   * 进 inbox，用户开了授权再批准。聊天来源没授权直接回 `delegation_required`。
   */
  readonly deploymentNetwork: ToolNetwork;
  /**
   * Routine 来源的写意图转了人审（新建的审批，不含复用）：进 inbox + 推送（SIGLA-1835）。失败只吞掉——审批已落库，线程里看得到。
   */
  readonly onRoutineApproval?: (
    approval: VenueWriteApproval,
    reasons: readonly WriteApprovalReason[],
  ) => Promise<void>;
  readonly now: () => Date;
  /** 读完首个回执后再等多久做一次按单号回读（结果未知时；测试给 0）。 */
  readonly readBackDelayMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

/** 骨架要的串行车道（实现见 `venues/hl` 的 `HlWriteLane`）。 */
export interface WriteLane {
  serial<T>(key: string, task: () => Promise<T>): Promise<T>;
}

/** tool 调用的来源（写意图的 provenance）。 */
export interface WriteRequestContext {
  readonly botId: string;
  /** 所有者 master（被代理账户）。 */
  readonly owner: Address;
  readonly runId: string | null;
  readonly source: "user" | "routine";
  readonly toolCallId: string;
  /**
   * 发起它的模型上下文里的污染来源（含前面 Run 读进来的，ADR-0220 §4、ADR-0292 §1；端点上下文另带 `custom_endpoint` 一条）：
   * {@link taintsContext} 为真即过闸带 `tainted_context`（端点仍由 `customEndpointContext` 判）；随审批落库，确认卡列「本次读过：…」。
   */
  readonly taintSources: readonly TaintSource[];
  /**
   * 在场 skill（ADR-0307 §6.3）：harness 在发起这次写调用时算出的 skill 版本集合（不来自模型入参）。随审批落库、确认卡与自动执行回执列出、
   * `intent_created` 审计记 id + 版本 + 信任。策略部署来源没有模型上下文，缺省空。
   */
  readonly skillsInContext?: readonly SkillInContext[];
  /** 发起它的模型调用的输入上下文里还有自定义端点 Run 的输出（ADR-0241 §5 跨 Run 规则，SIGLA-1996）。 */
  readonly customEndpointContext: boolean;
  /**
   * 同一轮里与本写调用并行、还没落盘 `run_tool_calls` 的 tool 名（`beforeToolCall` 已登记）。
   * 只用来看执行端来源：并行发起的 `computer__*` 不该因为没有 `afterToolCall` 而漏标（ADR-0260 §2）。
   */
  readonly inFlightTools?: readonly string[];
}

export interface WriteToolFailure {
  readonly error: string;
  readonly message: string;
}

export type WriteRequestOutcome =
  | {
      readonly ok: true;
      readonly output: VenueAwaitingApprovalOutput | VenueExecutedWithinPolicyOutput;
    }
  | { readonly ok: false; readonly output: WriteToolFailure };

/** 意图共有的字段：venue、网络与被代理账户（执行前要与委托授权对上）。 */
export interface WriteIntentBase {
  readonly venue: string;
  readonly network: ToolNetwork;
  /** master，小写。 */
  readonly account: string;
}

/** 建意图那一刻的网络判定（委托网络；Routine 来源没授权时用部署网络）。 */
export interface ProposeScope {
  readonly network: ToolNetwork;
  readonly delegationActive: boolean;
}

/** 子类建好的意图 + 报价（`priced` 是子类自己的报价形状，含后续闸 / 执行要的读）。 */
export interface WriteProposal<I, P> {
  /** 审批的 action（= tool 名）：同一个管线可以服务多个 tool（下单 / 平仓）。 */
  readonly action: string;
  readonly intent: I;
  readonly priced: P;
}

/** 闸的调用口径：建审批时 `approval` 为 null；批准后重跑时是那张审批（下单据它量 mark 漂移）。 */
interface GateScope extends Pick<
  GateContext,
  "tainted" | "source" | "entry" | "routine" | "modelOrigin" | "customEndpointContext"
> {
  readonly approval: VenueWriteApproval | null;
}

/** 子类描述闸事实时可看的口径：`source` 供平仓豁免白名单等，`approval` 供量批准以来的漂移。 */
export interface GateFactsScope {
  readonly source: WriteIntentSource;
  readonly approval: VenueWriteApproval | null;
}

/** 批准后重报的结局：能继续执行（新的 `priced`）/ 不执行，直接以这个结果收（子类负责它的文案）。 */
export type Reprice<P, R> =
  | { readonly ok: true; readonly priced: P }
  | { readonly ok: false; readonly result: R; readonly error: string };

type ToolResult = { readonly ok: boolean };

/** 执行账本待登记的一行（ADR-0218 §6）：单号 + `request`（用量口径见 `tradingUsage.ts`）。 */
export interface LedgerEntry {
  readonly clientOrderId: string;
  readonly request: unknown;
}

/** 策略部署来源的写（SIGLA-2041）：哪个部署的哪一笔，在哪个网络、代哪个主账户下（委托已由调用方核过）。 */
export interface StrategyWriteContext {
  readonly deploymentId: string;
  /** 幂等键（`liveWriteKeyOf`）：记在审批的 `sourceToolCallId`，单号也由它派生。 */
  readonly writeKey: string;
  readonly owner: Address;
  readonly network: ToolNetwork;
  /** 部署覆盖层（spec §12 第 3 条）：随意图存进审批，批准执行前重报时再查一遍。 */
  readonly override: DeploymentOverride;
}

/** 策略部署来源的意图在审批里多存一份部署覆盖层（批准执行前重报时再查）。 */
interface StrategyIntentEnvelope {
  readonly deploymentOverride?: DeploymentOverride;
}

/** 策略部署来源的写的收口：没发出去（闸拒、意图不成立，带原因）/ 那张审批（新执行的或重发读回的，结果在 `result`）。 */
export type StrategyWriteOutcome =
  | { readonly kind: "denied"; readonly reasons: readonly string[] }
  | { readonly kind: "done"; readonly approval: VenueWriteApproval };

/** 入参 schema 校验：不过即 `invalid_input`（`subject` = 报错里怎么称呼它：「the order」/「the request」）。 */
export function parseWriteInput<S extends z.ZodType>(
  schema: S,
  input: unknown,
  subject: string,
):
  | { readonly ok: true; readonly data: z.output<S> }
  | { readonly ok: false; readonly failure: WriteRequestOutcome } {
  const parsed = schema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  return {
    ok: false,
    failure: writeFailure(
      "invalid_input",
      `${subject} does not match the tool's input schema: ${parsed.error.issues[0]?.message ?? "invalid"}`,
    ),
  };
}

export function writeFailure(error: string, message: string): WriteRequestOutcome {
  return { ok: false, output: { error, message } };
}

/**
 * 写 tool 的骨架：`I` = 意图（进 `intentHash`）、`P` = 报价（建审批与批准时各算一次）、`R` = 执行结果（`VenueWriteApproval.result`）、
 * `D` = 一次签名提交拿回来的东西（逐笔回执等）。
 *
 * 1. `requestWith`（tool handler 唯一入口）：委托网络 → 子类 `propose`（读 + 建意图 + 报价，失败直接回模型）→ 在（venue, 网络）
 *    串行槽里过闸：`allow` 当场执行（闸内自动档）/ `deny` 不建审批 / 其余建 `venue_write` 审批（Routine 来源进 inbox + 推送）。
 * 2. `execute`（审批批准后）：核委托授权 → 子类 `reprice` 现读重报 → 重跑闸（只看拒绝；策略放行的越了额度也不发）→ 执行账本登记
 *    （单号由 approvalId 派生）→ 签名提交（子类 `dispatch`）→ 子类 `conclude` 归结论并结案。
 * 3. `recover`（DO 驱逐后）：没发出 = 确定没做；已结案原样回；`submitted` 交子类 `recoverSubmitted` 只回读收口，永不重发。
 *
 * 每段落一条 `AuditEvent`。
 */
export abstract class WritePipeline<I extends WriteIntentBase, P, R extends ToolResult, D, G> {
  protected readonly deps: WritePipelineDeps;

  constructor(deps: WritePipelineDeps) {
    this.deps = deps;
  }

  // —— venue 钩子（`venues/<venue>` 的中间类一次给齐）——

  /** 这条管线写哪个 venue（委托授权、执行账本与串行车道都按它分）。 */
  protected abstract readonly venue: Venue;
  /** 非策略部署来源的单号：由审批 id（与腿）派生。 */
  protected abstract venueCloidOf(seed: string): Promise<`0x${string}`>;
  /** 这次写开不开仓（日亏底线只约束开仓，骨架据此决定读不读日亏）。 */
  protected abstract opensPosition(facts: G): boolean;
  /** 闸事实 + 策略 + 上下文 → 结论。 */
  protected abstract verdictOf(facts: G, policy: TradingPolicy, context: GateContext): GateVerdict;
  /** 账户近 24 h 盈亏（日亏底线用）；读不到抛错，骨架按 null（fail-closed）收。 */
  protected abstract readDayPnl(network: ToolNetwork, account: Address): Promise<string | null>;

  // —— 子类差异 ——

  /**
   * 闸事实（纯、同步）：这次写是哪种、策略闸要看的交易所事实。闸上下文（kill switch / 用量 / 日亏 / 来源）由骨架统一组装，日亏只在
   * `opensPositionOf(facts)` 为真时读。
   */
  protected abstract gateFactsOf(intent: I, priced: P, scope: GateFactsScope): G;
  /** `VenueWriteApproval.preview`（确认卡渲染它）。 */
  protected abstract previewOf(priced: P): unknown;
  /** 审计 `quoted` 段的内容；null = 这种写不落 `quoted`（撤单）。 */
  protected abstract quotedDetail(priced: P): Readonly<Record<string, unknown>> | null;
  /** 闸拒绝 → 给模型的说明。 */
  protected abstract denialText(code: WriteDenialCode, priced: P | null): string;
  /** 闸 `deny` 不建审批时审计里多记的字段。 */
  protected denyDetail(_intent: I): Readonly<Record<string, unknown>> {
    return {};
  }
  /** 批准后现读重报；不成立的直接给结果（不发）。 */
  protected abstract reprice(approval: VenueWriteApproval, intent: I): Promise<Reprice<P, R>>;
  /** 审计 `requoted` 段在闸结论之外多记的（报价等）。 */
  protected abstract requotedDetail(priced: P): Readonly<Record<string, unknown>>;
  /** 批准后重跑闸被拒：不发。 */
  protected abstract deniedResult(code: WriteDenialCode, priced: P): R;
  /** 策略放行（没经人审）的写，重报后越了自动档额度：不发，要人审。 */
  protected abstract outOfPolicyResult(priced: P): R;
  /** 执行账本 `request`（用量口径见 `tradingUsage.ts`；驱逐收口也读它）。 */
  protected abstract executionRequest(priced: P, approval: VenueWriteApproval): unknown;
  /**
   * 这次提交要登记的账本行：缺省一行、单号由 approvalId 派生。批量下单（SIGLA-2209，ADR-0260 §3）一个 action 里每笔一行、单号 =
   * approvalId + 序号。
   */
  protected async ledgerEntriesOf(
    priced: P,
    approval: VenueWriteApproval,
  ): Promise<readonly LedgerEntry[]> {
    return [
      {
        clientOrderId: await this.cloidOf(approval),
        request: this.executionRequest(priced, approval),
      },
    ];
  }
  /**
   * 这次写的单号：策略部署来源由（部署, 幂等键）派生（与 strategy 共用一份，它重发 / 自己查单都对得上，SIGLA-2041），其余由 approvalId
   * 派生；`leg` = 一次挂两张时的腿（仓位级止盈 / 止损）。
   */
  protected cloidOf(
    approval: VenueWriteApproval,
    leg: LiveCloidLeg | null = null,
  ): Promise<`0x${string}`> {
    if (approval.sourceDeploymentId !== null)
      return liveCloidOf(approval.sourceDeploymentId, approval.sourceToolCallId, leg);
    return this.venueCloidOf(leg === null ? approval.id : `${approval.id}:${leg}`);
  }
  /** 骨架替子类结案某一行（确定没发出）时落进该行的结论：缺省就是整次的结果；多行的写按行拆。 */
  protected ledgerOutcomeOf(result: R, _execution: VenueExecution): unknown {
    return result;
  }
  /** 全部行都已结案（驱逐后重进）：整次的结果。缺省 = 唯一那一行的结论。 */
  protected settledResult(_approval: VenueWriteApproval, ledger: readonly VenueExecution[]): R {
    return ledger[0]!.outcome as R;
  }
  /** 审计 `submitted` 段在网络 / 签名者之外多记的。 */
  protected abstract submittedDetail(
    priced: P,
    execution: VenueExecution,
  ): Readonly<Record<string, unknown>>;
  /** 签名提交（在车道里、委托账户只在这里出现）。`execution` = 首行，`ledger` = 这次登记的全部行（多数写只有一行）。 */
  protected abstract dispatch(
    account: DelegateAccount,
    intent: I,
    priced: P,
    execution: VenueExecution,
    ledger: readonly VenueExecution[],
  ): Promise<D>;
  /** 回执 + 回读 → 结论，并把执行账本结案（settle / unresolve）、落审计。 */
  protected abstract conclude(
    intent: I,
    priced: P,
    execution: VenueExecution,
    dispatched: D,
    submittedAtMs: number,
    approval: VenueWriteApproval,
    ledger: readonly VenueExecution[],
  ): Promise<R>;
  /** 委托授权已不在（撤销 / 到期 / 续签在途 / 网络不对）：没发。 */
  protected abstract tradingOffResult(priced: P | null, execution: VenueExecution | null): R;
  /** 确定没发出（驱逐时还停在 pending / 没登记过）。 */
  protected abstract notSentResult(
    approval: VenueWriteApproval,
    execution: VenueExecution | null,
  ): R;
  /** 驱逐时已 `submitted`：只回读收口（并结案），永不重发。`ledger` = 该审批的全部行（含已结案的）。 */
  protected abstract recoverSubmitted(
    approval: VenueWriteApproval,
    intent: I,
    execution: VenueExecution,
    ledger: readonly VenueExecution[],
  ): Promise<R>;
  /**
   * 部署覆盖层要看的事实（SIGLA-2042）：支持策略部署来源的写各自给（一笔写可能涉及几个币，如撤单的各目标）。不支持的写不会走到这里。
   */
  protected strategyFacts(_intent: I, _priced: P): readonly DeploymentWriteFacts[] {
    throw new Error("this write does not take strategy deployment writes");
  }
  /**
   * webhook 交易闸（ADR-0305 §6，SIGLA-2445）：这次写的各笔（方向 / 标的 / mark），与来件信号比对。null = 这种写没定义信号规则（缺省）：
   * 按方向不一致转人审。
   */
  protected webhookLegsOf(_intent: I, _priced: P): readonly WebhookSignalLeg[] | null {
    return null;
  }
  /** 审计 `recovered` 段（`submitted` 收口后）的内容。 */
  protected recoveredDetail(result: R): Readonly<Record<string, unknown>> {
    return { ok: result.ok };
  }

  // —— 骨架 ——

  /** 串行车道的键：（venue, 网络）一条。 */
  private laneKey(network: ToolNetwork): string {
    return `${this.venue}:${network}`;
  }

  /** 委托网络（聊天来源没授权直接拒；Routine 来源照样建审批进 inbox，用部署网络，ADR-0218 §5 ①）。 */
  protected networkOf(
    context: WriteRequestContext,
  ):
    | { readonly ok: true; readonly scope: ProposeScope }
    | { readonly ok: false; readonly outcome: WriteRequestOutcome } {
    const delegation = this.deps.signing.signing(this.venue);
    const delegationActive =
      delegation !== null && delegation.principal === context.owner.toLowerCase();
    if (!delegationActive && context.source !== "routine")
      return {
        ok: false,
        outcome: writeFailure(
          "delegation_required",
          "Bot trading is not enabled for this account (or a renewal is being confirmed). Ask the user to turn on bot trading on their phone (Bot settings › Trading), then try again.",
        ),
      };
    return {
      ok: true,
      scope: {
        network: delegationActive ? delegation.network : this.deps.deploymentNetwork,
        delegationActive,
      },
    };
  }

  /** 建意图 → 报价 → 闸 → 闸内自动执行 / 建审批（入参已由子类校验过）。 */
  protected async requestWith(
    context: WriteRequestContext,
    propose: (scope: ProposeScope) => Promise<WriteProposal<I, P> | WriteRequestOutcome>,
  ): Promise<WriteRequestOutcome> {
    const resolved = this.networkOf(context);
    if (!resolved.ok) return resolved.outcome;
    const proposal = await propose(resolved.scope);
    if (!("intent" in proposal)) return proposal;
    const { action, intent, priced } = proposal;
    const executionTargets = this.executionTargetsOf(context);
    // webhook 来件唤起的 Run（ADR-0305 §6）：四条件之后再过三条信号校验；审批卡 5 min 过期、卡头带来件上下文
    const webhook = context.source === "routine" ? this.deps.claims.webhook(context.runId) : null;
    const webhookCheck = webhook === null ? null : this.webhookCheckOf(webhook, intent, priced);
    const request = {
      botId: context.botId,
      kind: "venue_write" as const,
      action,
      intent,
      preview: this.previewOf(priced),
      source: context.source,
      sourceRunId: context.runId,
      sourceToolCallId: context.toolCallId,
      taintSources: context.taintSources,
      skillsInContext: context.skillsInContext ?? [],
      ...(webhook === null ? {} : { ttlMs: VENUE_WRITE_APPROVAL_TTL_MS.webhook }),
    };
    const routine =
      context.source === "routine"
        ? {
            delegationActive: resolved.scope.delegationActive,
            remainingBudgetUsd:
              readRunAutoTradeBudget(this.deps, context.runId)?.remainingUsd ?? null,
            taskUntrusted: this.deps.claims.routineTaskUntrusted(context.runId),
          }
        : null;
    // 闸内自动档：过闸与执行在同一个（venue, 网络）串行槽里——用量判定与提交之间不插队（并发的两笔不会都按旧用量放行）
    const gated = await this.deps.lane.serial(this.laneKey(intent.network), async () => {
      const gated = await this.gate(intent, priced, {
        tainted: taintsContext(context.taintSources),
        source: context.source,
        // Telegram 来文发起的一轮（ADR-0320 §8，SIG-80）：读 Run 的持久入口位，任何档位都转手机审批
        entry: this.deps.claims.entry(context.runId),
        routine,
        modelOrigin: this.deps.claims.modelOrigin(context.runId),
        customEndpointContext: context.customEndpointContext,
        approval: null,
      });
      const verdict =
        webhookCheck === null ? gated : withWebhookSignal(gated, webhookCheck.reasons);
      if (verdict.verdict !== "allow") return { verdict, executed: null };
      return {
        verdict,
        executed: await this.deps
          .approvals()
          .executeWithinPolicy(request, (approval) =>
            this.recordIntent(context, approval.id, intent, priced, verdict, executionTargets),
          ),
      };
    });
    const { verdict } = gated;
    if (gated.executed !== null) {
      const { approval, duplicate } = gated.executed;
      return {
        ok: true,
        output: duplicate
          ? venueAwaitingApprovalOutput(
              approval,
              true,
              executionTargets,
              webhookContextOf(webhook, webhookCheck),
            )
          : venueExecutedWithinPolicyOutput(approval, executionTargets),
      };
    }
    if (verdict.verdict === "deny") {
      this.record(context.botId, null, "gated", {
        verdict: "deny",
        reasons: verdict.reasons,
        ...this.denyDetail(intent),
      });
      return writeFailure(verdict.reasons[0]!, this.denialText(verdict.reasons[0]!, priced));
    }
    if (verdict.verdict === "allow")
      throw new Error("unreachable: allow is executed in the serial slot");
    const { approval, duplicate } = await this.deps.approvals().request({
      ...request,
      reasonCodes: verdict.reasons,
    });
    if (!duplicate) {
      this.recordIntent(context, approval.id, intent, priced, verdict, executionTargets);
      // Routine 来源转人审：进 inbox + 推送（没人在线程里等它）
      if (context.source === "routine")
        await this.deps.onRoutineApproval?.(approval, verdict.reasons).catch(() => undefined);
    }
    return {
      ok: true,
      output: venueAwaitingApprovalOutput(
        approval,
        duplicate,
        executionTargets,
        webhookContextOf(webhook, webhookCheck),
      ),
    };
  }

  /**
   * 策略部署来源的写（SIGLA-2041，spec §12 第 2、4、7 条）：子类 `propose`（读 + 建意图 + 报价，不成立即拒）→ 在（venue, 网络）串行槽里
   * 先认重发（同一笔已有审批就接着它收口，不重发）→ 过闸（策略来源：跳过模型在环的检查）→ 放行就以 `policy` 建审批当场执行；闸给的
   * 不是放行（拒 / 要审批）都按拒回——策略单不等人确认。没有 bot、没有 Run，审计与执行账本记部署 id。
   */
  protected async requestStrategyWith(
    context: StrategyWriteContext,
    propose: (scope: ProposeScope) => Promise<WriteProposal<I, P> | WriteRequestOutcome>,
  ): Promise<StrategyWriteOutcome> {
    const proposal = await propose({ network: context.network, delegationActive: true });
    if (!("intent" in proposal))
      return { kind: "denied", reasons: [proposal.ok ? "internal" : proposal.output.error] };
    const { action, intent, priced } = proposal;
    const approvals = this.deps.approvals();
    return this.deps.lane.serial(this.laneKey(intent.network), async () => {
      const known = approvals.strategyWrite(context.deploymentId, context.writeKey);
      if (known !== null)
        return { kind: "done", approval: await approvals.resumeStrategyWrite(known) };
      const verdict = await this.gate(intent, priced, {
        tainted: false,
        source: "strategy_deployment",
        entry: "app",
        routine: null,
        modelOrigin: null,
        customEndpointContext: false,
        approval: null,
      });
      // 部署覆盖层只会多拒（SIGLA-2042）：所有者那层的拒 / 要审批与它的拒一起回
      const overrideDenials = this.overrideDenialsOf(context.override, intent, priced);
      const provenance = {
        source: "strategy_deployment",
        deploymentId: context.deploymentId,
        writeKey: context.writeKey,
      };
      if (verdict.verdict !== "allow" || overrideDenials.length > 0) {
        const reasons = [...overrideDenials, ...verdict.reasons];
        this.record(null, null, "gated", {
          verdict: overrideDenials.length > 0 ? "deny" : verdict.verdict,
          reasons,
          ...provenance,
          ...this.denyDetail(intent),
        });
        return { kind: "denied", reasons };
      }
      const { approval } = await approvals.executeWithinPolicy(
        {
          botId: null,
          sourceDeploymentId: context.deploymentId,
          kind: "venue_write",
          action,
          intent: { ...intent, deploymentOverride: context.override },
          preview: this.previewOf(priced),
          source: "strategy_deployment",
          sourceRunId: null,
          sourceToolCallId: context.writeKey,
          taintSources: [],
        },
        (created) => {
          this.record(null, created.id, "intent_created", {
            intent: created.intent,
            ...provenance,
          });
          const quoted = this.quotedDetail(priced);
          if (quoted !== null) this.record(null, created.id, "quoted", quoted);
          this.record(null, created.id, "gated", { verdict: "allow", reasons: verdict.reasons });
        },
      );
      return { kind: "done", approval };
    });
  }

  /**
   * 批准后执行那份已存的意图（`ApprovalService` 执行表）。策略放行（闸内自动档）的那份是 `requestWith` 在串行槽里调进来的，直接
   * 执行——再排一次队会等自己。
   */
  async execute(
    approval: VenueWriteApproval,
  ): Promise<{ readonly ok: boolean; readonly result: R }> {
    const intent = approval.intent as I;
    this.record(approval.botId, approval.id, "approved", { by: approval.decidedBy });
    if (approval.decidedBy === "policy") return this.executeNow(approval, intent);
    return this.deps.lane.serial(this.laneKey(intent.network), () =>
      this.executeNow(approval, intent),
    );
  }

  /** 驱逐后收口：没登记过 / 停在 `pending` = 确定没发出；已结案原样回；`submitted` 只回读。永不重发。 */
  async recover(
    approval: VenueWriteApproval,
  ): Promise<{ readonly ok: boolean; readonly result: R }> {
    const intent = approval.intent as I;
    const ledger = this.deps.executions.listByApproval(approval.id);
    const execution = ledger[0] ?? null;
    // 多行在同一个同步段里一起置 submitted：不会一半 pending 一半 submitted
    if (execution === null || ledger.every((row) => row.status === "pending")) {
      const result = this.notSentResult(approval, execution);
      for (const row of ledger)
        this.deps.executions.advance(row, "settle", this.ledgerOutcomeOf(result, row));
      this.record(approval.botId, approval.id, "recovered", {
        status: execution?.status ?? "none",
      });
      return { ok: false, result };
    }
    if (ledger.every((row) => row.status === "settled" || row.status === "unresolved")) {
      const result = this.settledResult(approval, ledger);
      return { ok: result.ok, result };
    }
    const result = await this.recoverSubmitted(approval, intent, execution, ledger);
    this.record(approval.botId, approval.id, "recovered", {
      status: "submitted",
      ...this.recoveredDetail(result),
    });
    return { ok: result.ok, result };
  }

  private async executeNow(
    approval: VenueWriteApproval,
    intent: I,
  ): Promise<{ readonly ok: boolean; readonly result: R }> {
    const delegation = this.deps.signing.signing(this.venue);
    if (
      delegation === null ||
      delegation.network !== intent.network ||
      delegation.principal !== intent.account
    )
      return { ok: false, result: this.tradingOffResult(null, null) };
    const repriced = await this.reprice(approval, intent);
    if (!repriced.ok) {
      this.record(approval.botId, approval.id, "requoted", { ok: false, error: repriced.error });
      return { ok: false, result: repriced.result };
    }
    const { priced } = repriced;
    // 批准时只看拒绝：人已经确认过（或策略刚放行），越界类理由不再转审批；底线照拦。策略放行的 Routine 单按 Routine 来源重判；授权
    // 上面刚核过、污染在建审批时判过（策略只放未污染的），这里写死 true / false
    const strategy = approval.sourceDeploymentId !== null;
    const routineBudget =
      approval.decidedBy === "policy" && !strategy
        ? readRunAutoTradeBudget(this.deps, approval.sourceRunId)
        : undefined;
    const gated = await this.gate(intent, priced, {
      tainted: false,
      source: strategy ? "strategy_deployment" : routineBudget === undefined ? "user" : "routine",
      // 同模型来源现读；Telegram 入口的单只会人审（批准时不看 needs_approval），这里只为审计口径一致
      entry: strategy ? "app" : this.deps.claims.entry(approval.sourceRunId),
      routine:
        routineBudget === undefined
          ? null
          : {
              delegationActive: true,
              remainingBudgetUsd: routineBudget?.remainingUsd ?? null,
              // 同污染：策略只放 task 可信的，建审批时判过
              taskUntrusted: false,
            },
      // 模型来源现读：策略放行的单若 Run 已转到自定义端点，下面按超出策略收口；人审过的只记进审计，不挡
      modelOrigin: this.deps.claims.modelOrigin(approval.sourceRunId),
      // 同污染：策略只放端点输出不在上下文里的，建审批时判过
      customEndpointContext: false,
      approval,
    });
    // webhook 来件唤起的 Run（ADR-0305 §6）：现价重报后信号校验重算（偏离按此刻 mark）。策略放行的越了即不发；人审过的只记进审计
    const webhook = strategy ? null : this.deps.claims.webhook(approval.sourceRunId);
    const webhookCheck = webhook === null ? null : this.webhookCheckOf(webhook, intent, priced);
    const verdict = webhookCheck === null ? gated : withWebhookSignal(gated, webhookCheck.reasons);
    // 策略部署来源：现价重报后再过一遍部署覆盖层（SIGLA-2042）
    const override = (approval.intent as StrategyIntentEnvelope).deploymentOverride;
    const overrideDenials =
      strategy && override !== undefined ? this.overrideDenialsOf(override, intent, priced) : [];
    this.record(approval.botId, approval.id, "requoted", {
      ...this.requotedDetail(priced),
      verdict: verdict.verdict,
      reasons: verdict.reasons,
      ...(overrideDenials.length > 0 ? { deploymentDenials: overrideDenials } : {}),
      ...(webhookCheck === null ? {} : { webhookDeviationPct: webhookCheck.deviationPct }),
    });
    if (verdict.verdict === "deny")
      return { ok: false, result: this.deniedResult(verdict.reasons[0]!, priced) };
    // 策略放行的（没经人审）：现价重报后越了额度（或部署覆盖层）就不发——超额必须人审（ADR-0218 §2），策略单直接不发
    if (
      approval.decidedBy === "policy" &&
      (verdict.verdict !== "allow" || overrideDenials.length > 0)
    )
      return { ok: false, result: this.outOfPolicyResult(priced) };

    const entries = await this.ledgerEntriesOf(priced, approval);
    const ledger: VenueExecution[] = [];
    for (const [leg, entry] of entries.entries()) {
      const registered = this.deps.executions.register({
        clientOrderId: entry.clientOrderId,
        approvalId: approval.id,
        leg,
        botId: approval.botId,
        deploymentId: approval.sourceDeploymentId,
        venue: this.venue,
        network: intent.network,
        account: intent.account,
        request: entry.request,
        routineId: approval.routineId ?? null,
        auto: approval.decidedBy === "policy",
      });
      if (registered === null) break;
      ledger.push(registered);
    }
    // 同一审批已登记过（重复执行）：不再发，按账本收口
    const execution = ledger[0];
    if (execution === undefined || ledger.length !== entries.length) return this.recover(approval);

    let submitted: readonly VenueExecution[] | null = null;
    let submittedAtMs = 0;
    const signed = await this.deps.signing.withSigner(
      this.venue,
      async ({ delegation: signer, account }) => {
        if (signer.network !== intent.network) return null;
        // 发出前一刻置 submitted（多行同一个同步段）：之后任何结局（含被驱逐）都只能回读、不重发
        const advanced = ledger.map((row) => this.deps.executions.advance(row, "submit"));
        if (advanced.some((row) => row === null)) return null;
        submitted = advanced as VenueExecution[];
        submittedAtMs = this.deps.now().getTime();
        this.record(approval.botId, approval.id, "submitted", {
          ...this.submittedDetail(priced, execution),
          network: intent.network,
          signer: signer.delegateAddress,
        });
        return {
          dispatched: await this.dispatch(account, intent, priced, submitted[0]!, submitted),
        };
      },
    );
    const sent: readonly VenueExecution[] | null = submitted;
    if (signed === null || signed.value === null || sent === null) {
      const result = this.tradingOffResult(priced, execution);
      // 没发出：按行现读再结案（上面置 submitted 半途失败的行也在内）
      for (const row of ledger)
        this.deps.executions.advance(
          this.deps.executions.get(row.clientOrderId) ?? row,
          "settle",
          this.ledgerOutcomeOf(result, row),
        );
      return { ok: false, result };
    }
    const result = await this.conclude(
      intent,
      priced,
      sent[0],
      signed.value.dispatched,
      submittedAtMs,
      approval,
      sent,
    );
    return { ok: result.ok, result };
  }

  private webhookCheckOf(webhook: RunWebhook, intent: I, priced: P): WebhookSignalCheck {
    return webhookSignalCheck(
      intent.venue,
      webhook.delivery.signal,
      this.webhookLegsOf(intent, priced) ?? [],
      // 信号闸算的是来件 price 与 mark 的绝对偏离（不分顺逆），阈值借用交易策略的「最大不利偏离」
      this.deps.settings().policy.maxAdverseDeviationPct,
    );
  }

  private overrideDenialsOf(
    override: DeploymentOverride,
    intent: I,
    priced: P,
  ): DeploymentOverrideDenial[] {
    const facts = this.strategyFacts(intent, priced);
    return [...new Set(facts.flatMap((write) => deploymentOverrideDenials(override, write)))];
  }

  /** 过策略闸（建审批时与批准后重跑共用）：子类给闸事实 → 判开不开仓 → 组装闸上下文（开仓才读日亏）→ 按 `kind` 分派到对应的 `gateHl*`。 */
  private async gate(intent: I, priced: P, scope: GateScope): Promise<GateVerdict> {
    const gateFacts = this.gateFactsOf(intent, priced, {
      source: scope.source,
      approval: scope.approval,
    });
    const { policy, context } = await readGateContext(
      { ...this.deps, readDayPnl: (network, account) => this.readDayPnl(network, account) },
      { network: intent.network, account: intent.account as Address },
      scope,
      this.opensPosition(gateFacts),
    );
    return this.verdictOf(gateFacts, policy, context);
  }

  private recordIntent(
    context: WriteRequestContext,
    approvalId: string | null,
    intent: I,
    priced: P,
    verdict: GateVerdict,
    executionTargets: readonly ExecutionTargetKind[],
  ): void {
    this.record(context.botId, approvalId, "intent_created", {
      intent,
      source: context.source,
      runId: context.runId,
      executionTargets,
      skillsInContext: skillsInContextAudit(context.skillsInContext ?? []),
    });
    const quoted = this.quotedDetail(priced);
    if (quoted !== null) this.record(context.botId, approvalId, "quoted", quoted);
    this.record(context.botId, approvalId, "gated", {
      verdict: verdict.verdict,
      reasons: verdict.reasons,
    });
  }

  /** 本 Run 用过的执行端（ADR-0260 §2：服务端按 tool 调用判，不由模型提供）：已落盘的 + 同一轮还在跑的。 */
  private executionTargetsOf(context: WriteRequestContext): ExecutionTargetKind[] {
    const persisted = context.runId === null ? [] : this.deps.claims.toolCalls(context.runId);
    return executionTargetsOfTools([...persisted, ...(context.inFlightTools ?? [])]);
  }

  protected record(
    /** null = 策略部署来源的写（没有 bot，SIGLA-2041）。 */
    botId: string | null,
    approvalId: string | null,
    stage: WriteAuditStage,
    detail: Readonly<Record<string, unknown>>,
  ): void {
    this.deps.audit.append({ botId, approvalId, stage, detail });
  }
}

/** 卡头的来件上下文（ADR-0305 §6）：信号只带闸读的三项。 */
function webhookContextOf(
  webhook: RunWebhook | null,
  check: WebhookSignalCheck | null,
): WebhookApprovalContext | null {
  if (webhook === null || check === null) return null;
  const { ticker, action, price } = webhook.delivery.signal;
  return {
    routineName: webhook.routineName,
    deliveryId: webhook.delivery.deliveryId,
    receivedAt: webhook.delivery.receivedAt,
    signal: {
      ...(ticker === undefined ? {} : { ticker }),
      ...(action === undefined ? {} : { action }),
      ...(price === undefined ? {} : { price }),
    },
    deviationPct: check.deviationPct,
  };
}
