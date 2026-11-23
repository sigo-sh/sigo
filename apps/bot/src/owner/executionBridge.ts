import type { ToolNetwork } from "@sigla/agent-tooling";
import {
  approvalBotId,
  routineApprovalPushReason,
  type Approval,
  type ApprovalService,
} from "@sigla/bot/server";
import type { RoutineService } from "@sigla/routines/server";
import {
  strategyCallerOf,
  StrategyToolService,
  type StrategyCallerBot,
} from "@sigla/strategy/server";
import {
  LiveDeploymentGrantResultSchema,
  START_LIVE_DEPLOYMENT_ACTION,
  type AgentWriteOutcome,
  type ExecutionApprovalProjection,
  type ExecutionEvent,
} from "@sigla/trade-execution/server";

import { deploymentNetworkOf } from "../platform/hlInfo";
import { executionRpc, strategyRpc } from "../platform/rpcClients";
import type { OwnerKernel } from "./kernel/OwnerKernel";
import { recordPushOutcome } from "./pushes";
import { ReadNetworkCache } from "./readNetworkCache";
import type { ThinkRuntimeDeps } from "./think/deps";
import { agentWriteOriginOf, type AgentWriteCall } from "./write/agentWriteOrigin";

type ExecutionChange = Parameters<ApprovalService["applyExecutionChange"]>[0];

/**
 * 交易执行环境（SIG-88，ADR-0320）在 bot 这一侧的桥：写意图经 `EXECUTION` binding 提交，bot 只存交易审批的投影（事件与对账推进）；读网络、
 * Routine 交易授权、开实盘的提议与批准后开部署（经 strategy）。bot 碰不到委托 key 与签名器。
 */
export class ExecutionBridge {
  private readonly k: OwnerKernel;
  private strategyToolService: StrategyToolService | undefined;
  /** 开实盘批准后的开部署，按审批 id 串行（同一张卡的事件与对账可能同时到：开部署至多一次）。 */
  private readonly liveStarts = new Map<string, Promise<void>>();
  private readonly networkCache = new ReadNetworkCache(() => this.loadReadNetwork());

  constructor(k: OwnerKernel) {
    this.k = k;
  }

  /** 交易执行环境的写意图端口（端口形状，末位 trace 由适配器补）。 */
  private rpc() {
    return executionRpc(this.k.env);
  }

  /**
   * `hl__*` 读 tool 的网络：执行环境的就绪状态（active 委托网络，无委托 = 部署网络），DO 内短 TTL 缓存（SIG-47，见 `ReadNetworkCache`）；
   * 不可达时退回部署网络（读不动钱）。
   */
  async readNetwork(): Promise<ToolNetwork> {
    return (await this.networkCache.get()) ?? deploymentNetworkOf(this.k.env);
  }

  private async loadReadNetwork(): Promise<ToolNetwork | null> {
    try {
      return (await this.rpc().readiness(this.k.ownerId(), { venue: "hl" })).network;
    } catch {
      console.error(
        JSON.stringify({ event: "execution_readiness_failed", user_id: this.k.ownerId() }),
      );
      return null;
    }
  }

  /**
   * Routine 的交易授权住交易执行环境（SIG-91，ADR-0320 §7）：bot 只读现值（视图 / 引用约束）、在 Routine 删除 / 改 webhook 时撤销。执行环境
   * 不可达：读回 null（视图标「暂时读不到」、不按没开渲染，SIG-47；不挡别的字段）、撤销尽力而为（孤行不会被无 Routine 来源的写读到）。
   */
  routineTradeGrants(): ConstructorParameters<typeof RoutineService>[0]["tradeGrants"] {
    const { k } = this;
    return {
      list: async (routineIds) => {
        try {
          return await this.rpc().routineGrants(k.ownerId(), routineIds);
        } catch {
          console.error(JSON.stringify({ event: "execution_grants_failed", user_id: k.ownerId() }));
          return null;
        }
      },
      revoke: async (routineId) => {
        try {
          await this.rpc().revokeRoutineGrant(k.ownerId(), routineId);
        } catch {
          console.error(
            JSON.stringify({ event: "execution_grant_revoke_failed", user_id: k.ownerId() }),
          );
        }
      },
    };
  }

  /**
   * venue 写 tool 的一次调用（ADR-0320 §2 D1 / D3）：申报来源的收紧类事实、经 `EXECUTION` 提交写意图；回 `awaiting_approval` /
   * `executed_within_policy` 时落投影（`ApprovalRef.authority = "execution"`），Routine 来源新转人审的推送把人叫回来。
   */
  async venueWrite(
    name: string,
    input: unknown,
    call: AgentWriteCall & { readonly account: string },
  ): Promise<AgentWriteOutcome> {
    const { k } = this;
    const { account, ...writeCall } = call;
    const origin = agentWriteOriginOf(k.db, writeCall);
    const outcome = await this.rpc().request(k.ownerId(), {
      venue: "hl",
      action: name,
      input,
      account,
      origin,
    });
    if (!("output" in outcome)) throw new Error("unexpected strategy outcome for an agent write");
    if (outcome.status === "awaiting_approval" || outcome.status === "executed_within_policy") {
      const { output } = outcome;
      const approval = k.approvals.projectExecution({
        id: output.approvalId,
        botId: call.botId,
        action: name,
        intent: output.intent,
        preview: output.preview,
        sourceRunId: call.runId,
        sourceToolCallId: call.toolCallId,
        reasonCodes: output.status === "awaiting_approval" ? output.reasonCodes : [],
        taintSources: output.status === "awaiting_approval" ? (output.taintSources ?? []) : [],
        skillsInContext: output.skillsInContext ?? [],
        deadline: output.status === "awaiting_approval" ? Date.parse(output.deadline) : Date.now(),
        status: output.status === "awaiting_approval" ? "pending" : output.approvalStatus,
        result: output.status === "awaiting_approval" ? null : output.result,
        decidedBy: output.status === "awaiting_approval" ? null : "policy",
        version: 0,
        createdAt: outcome.createdAt,
      });
      // Routine 来源转人审（新建的卡）：进 inbox + 推送（没人在线程里等它，SIGLA-1835）
      if (output.status === "awaiting_approval" && !output.duplicate && origin.type === "routine") {
        const pushed = await k.pushes
          .routineApproval(approval, routineApprovalPushReason(approval.reasonCodes))
          .catch(() => "failed" as const);
        recordPushOutcome(k.metrics, pushed, "routine_approval", k.ownerId());
      }
    }
    return outcome;
  }

  /**
   * 开实盘提议（SIG-90，ADR-0320 §6）：在交易执行环境建 `live_deployment` 审批（只认手机批准，批准后写实盘部署名册）、bot 落投影（bot 侧按
   * `persistent_change` 存，`authority = execution`）。执行环境不可达 / 不收 → null。
   */
  async proposeLiveStart(
    input: Parameters<ThinkRuntimeDeps["proposeLiveStart"]>[0],
  ): Promise<{ readonly approval: Approval; readonly duplicate: boolean } | null> {
    const { k } = this;
    let outcome;
    try {
      outcome = await this.rpc().proposeLiveDeployment(k.ownerId(), {
        venue: "hl",
        botId: input.botId,
        coin: input.live.coin,
        scriptVersion: input.live.versionId,
        request: input.intent,
        preview: input.card,
        sourceRunId: input.sourceRunId,
        sourceToolCallId: input.sourceToolCallId,
        taintSources: input.taintSources,
        skillsInContext: input.skillsInContext,
      });
    } catch {
      console.error(JSON.stringify({ event: "live_propose_failed", user_id: k.ownerId() }));
      return null;
    }
    if (outcome.status !== "awaiting_approval") return null;
    const approval = k.approvals.projectExecution({
      id: outcome.approvalId,
      botId: input.botId,
      kind: "persistent_change",
      action: START_LIVE_DEPLOYMENT_ACTION,
      intent: input.intent,
      preview: input.card,
      sourceRunId: input.sourceRunId,
      sourceToolCallId: input.sourceToolCallId,
      reasonCodes: ["persistent_change"],
      taintSources: input.taintSources,
      skillsInContext: input.skillsInContext,
      deadline: Date.parse(outcome.deadline),
      status: "pending",
      result: null,
      decidedBy: null,
      version: 0,
      createdAt: outcome.createdAt,
    });
    return { approval, duplicate: outcome.duplicate };
  }

  /**
   * 交易执行环境投来的事件（Queue `EXECUTION_EVENTS`，入口按 `ownerId` 分派，ADR-0320 §5）：`approval.changed` 按（id, version）推进投影、
   * 挂回执；`delegation.expiring` 用 bot 的推送策略（冷却 / 静音 / 配额）推续期提醒；`kill_switch.changed` 归 strategy（SIG-90）。
   */
  async applyEvent(event: ExecutionEvent): Promise<void> {
    const { k } = this;
    if (k.purger.purged) return;
    if (event.type === "approval.changed") {
      await this.applyApprovalChange({ id: event.event.ref.id, ...event.event });
      return;
    }
    if (event.type === "delegation.expiring") {
      const outcome = await k.pushes
        .delegationExpiringNotice(event.liveDeployments, event.noticeAt)
        .catch(() => "failed" as const);
      recordPushOutcome(k.metrics, outcome, "delegation_expiring", k.ownerId());
    }
  }

  /**
   * 未终结的交易审批投影向执行环境对账（线程打开 / 重连 / DO 唤醒，ADR-0320 §5）：Queue 事件丢了也能把投影推到终态。执行环境不可达只留痕，
   * 下次再对。
   */
  async reconcile(botId?: string): Promise<void> {
    const { k } = this;
    if (k.purger.purged) return;
    const open = k.db.approvals.listOpenExecutionProjections(botId);
    if (open.length === 0) return;
    let projections: readonly ExecutionApprovalProjection[];
    try {
      projections = await this.rpc().approvals(
        k.ownerId(),
        open.map((approval) => approval.id),
      );
    } catch {
      console.error(JSON.stringify({ event: "execution_reconcile_failed", user_id: k.ownerId() }));
      return;
    }
    for (const projection of projections) {
      await this.applyApprovalChange({ id: projection.ref.id, ...projection });
    }
  }

  /**
   * 策略脚本 tool 的用例服务（SIGLA-1876）：经 `STRATEGY` service binding 代所有者调 strategy Worker。tool 执行与部署确认卡批准后的执行
   * （SIGLA-1880）共用一个。
   */
  strategyTools(): StrategyToolService {
    return (this.strategyToolService ??= new StrategyToolService({
      strategy: () => strategyRpc(this.k.env),
      // 只记事件名、tool 与异常类名（运营日志不含用户内容，SIGLA-1646）。
      onUnreachable: (tool, error) => {
        console.error(
          JSON.stringify({
            event: "strategy_rpc_failed",
            user_id: this.k.ownerId(),
            tool,
            error: error instanceof Error ? error.name : "unknown",
          }),
        );
      },
    }));
  }

  /**
   * 建这张卡的 Bot 与对话（SIGLA-2188）：开部署时带给 strategy 记出处，Routine 建的卡只带 Bot。审批随 Bot 级联删除，Bot 没了卡也就没了。
   */
  strategyCallerOfApproval(approval: Approval): StrategyCallerBot {
    const { db } = this.k;
    const bot = db.bots.get(approvalBotId(approval));
    if (bot === null) throw new Error("bot no longer exists");
    const run = approval.sourceRunId === null ? null : db.runs.get(approval.sourceRunId);
    return strategyCallerOf(bot, run?.source ?? "user");
  }

  /**
   * 执行环境的一张审批变了：开实盘那张批准（`executed` = 授权已发）时先带着授权调 strategy 开部署，把开部署的结果当回执推进投影（成了
   * `executed`、没成 `failed` 并向执行环境退役授权）；其余照常推进。后到的看到已结算就只推进投影。
   */
  private async applyApprovalChange(change: ExecutionChange): Promise<void> {
    const pending = this.liveStarts.get(change.id);
    if (pending !== undefined) await pending.catch(() => undefined);
    const before = this.k.db.approvals.get(change.id);
    if (
      before?.action === START_LIVE_DEPLOYMENT_ACTION &&
      before.botId !== null &&
      change.status === "executed" &&
      before.status === "pending"
    ) {
      const run = this.settleLiveStart(before, change);
      this.liveStarts.set(change.id, run);
      try {
        await run;
      } finally {
        this.liveStarts.delete(change.id);
      }
      return;
    }
    await this.k.approvals.applyExecutionChange(change);
  }

  private async settleLiveStart(approval: Approval, change: ExecutionChange): Promise<void> {
    const { k } = this;
    const grant = LiveDeploymentGrantResultSchema.safeParse(change.result);
    const executed = grant.success
      ? await this.strategyTools().executeDeploymentChange(
          START_LIVE_DEPLOYMENT_ACTION,
          approval.intent,
          {
            ownerId: k.ownerId(),
            bot: this.strategyCallerOfApproval(approval),
            grantId: grant.data.grantId,
          },
        )
      : { ok: false, result: { ok: false, error: "invalid_input" } };
    // 没开成：授权没绑部署的话立刻作废。按授权退役只退还没绑的（SIG-47）：重投 / 对账重放时同一授权已绑着运行中的部署，strategy 那边
    // 按授权幂等回那个部署；即便没回成功，这里也碰不到它
    if (!executed.ok && grant.success) {
      await this.rpc()
        .retireDeployment(k.ownerId(), { grantId: grant.data.grantId }, "start_failed")
        .catch(() => {
          console.error(JSON.stringify({ event: "live_retire_failed", user_id: k.ownerId() }));
        });
    }
    await k.approvals.applyExecutionChange({
      ...change,
      status: executed.ok ? "executed" : "failed",
      result: executed.result,
    });
  }
}
