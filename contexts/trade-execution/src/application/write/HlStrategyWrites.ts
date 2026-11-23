import type { ToolNetwork } from "@sigla/agent-tooling";
import type { Address } from "@sigla/shared-kernel/server";
import {
  DELEGATION_ROTATING_DENIAL,
  liveCloidOf,
  liveWriteKeyOf,
  type LiveReadiness,
  type LiveWriteOutcome,
  type LiveWriteRequest,
} from "@sigla/strategy/server";

import {
  LIVE_DEPLOYMENT_DENIAL,
  type LiveDeploymentVerdict,
} from "../../domain/calculators/write/liveDeploymentGate";
import type { Delegation } from "../../domain/entities/delegation";
import type { TradingPolicySettings } from "../../domain/entities/tradingPolicy";
import {
  liveCancelOutcomeOf,
  liveDelegationOf,
  liveDeniedOf,
  liveExitOutcomeOf,
  liveOrderOutcomeOf,
  liveSettingOutcomeOf,
} from "../../venues/hl/calculators/strategyWriteOutcome";
import type { HlCancelResult } from "../../venues/hl/protocol/hlCancelProtocol";
import type { HlOrderResult } from "../../venues/hl/protocol/hlOrderProtocol";
import type { HlLeverageResult } from "../../venues/hl/protocol/hlPositionSettingsProtocol";
import type { HlPositionTpslResult } from "../../venues/hl/protocol/hlPositionTpslProtocol";
import type { HlWriteLane } from "../../venues/hl/write/core/hlWriteLane";
import type { HlCancelPipeline } from "../../venues/hl/write/HlCancelPipeline";
import type { HlLeveragePipeline } from "../../venues/hl/write/HlLeveragePipeline";
import type { HlOrderPipeline } from "../../venues/hl/write/HlOrderPipeline";
import type { HlPositionTpslPipeline } from "../../venues/hl/write/HlPositionTpslPipeline";
import type {
  StrategyWriteContext,
  StrategyWriteOutcome,
  WriteIntentBase,
} from "./core/WritePipeline";
import type { VenueWriteApproval, VenueWriteApprovals } from "./core/writePorts";

export interface HlStrategyWritesDeps {
  readonly approvals: () => VenueWriteApprovals;
  /** 写管线共用的那条（venue, 网络）串行车道。 */
  readonly lane: HlWriteLane;
  /** 所有者的委托（全部状态，`DelegationService.view`）。 */
  readonly delegations: () => readonly Delegation[];
  readonly settings: () => TradingPolicySettings;
  /** 没有在用委托时报给 strategy 的网络（= 读 tool 的网络，部署 Worker 的 `HL_NETWORK`）。 */
  readonly deploymentNetwork: ToolNetwork;
  /**
   * 实盘部署名册闸（SIG-90，ADR-0320 §6）：这笔写的部署在名册里是不是 `live`、币与网络对得上；首笔带授权来的在这里绑定。不放行 → deny。
   */
  readonly liveRoster: (
    request: Pick<LiveWriteRequest, "deploymentId" | "grantId" | "override">,
    network: ToolNetwork,
  ) => LiveDeploymentVerdict;
  readonly now: () => Date;
  readonly orders: HlOrderPipeline;
  readonly positionTpsl: HlPositionTpslPipeline;
  readonly cancels: HlCancelPipeline;
  readonly leverages: HlLeveragePipeline;
}

/**
 * strategy 实盘部署的写入口（SIGLA-2041，spec §12 第 1、2、7、9 条，契约 docs/strategy/m2-bot-seam.md §2）：`apps/bot` 的 RPC 入口
 * 转进所有者 DO 后调这里。
 *
 * - `submit`：先按（部署, 幂等键）认重发——同一笔已有审批就接着它收口、原样回结果，不重发（即使委托此刻已不在）；新的一笔先过名册闸
 *   要委托在用（续签在途回 `delegation_rotating`，strategy 不计连拒），再过名册闸（SIG-90，只认所有者批过、绑了部署的授权），最后按动作
 *   交给下单 / 离场单 / 撤单管线，结果按契约归一。
 * - `readiness`：委托网络、主账户、委托状态与到期时刻、所有者的交易策略。
 */
export class HlStrategyWrites {
  private readonly deps: HlStrategyWritesDeps;

  constructor(deps: HlStrategyWritesDeps) {
    this.deps = deps;
  }

  readiness(): LiveReadiness {
    const { status, validUntil, signing } = this.delegation();
    const { policy, killSwitch } = this.deps.settings();
    return {
      network: signing?.network ?? this.deps.deploymentNetwork,
      masterAddress: signing?.principal ?? null,
      delegation: { status, validUntil },
      policy: {
        mode: policy.mode,
        killSwitch: killSwitch.engaged,
        maxOrderNotionalUsd: policy.maxOrderNotionalUsd,
        maxDailyNotionalUsd: policy.maxDailyNotionalUsd,
        maxLeverage: policy.maxLeverage,
        dailyActionBudget: policy.dailyActionBudget,
        perMinuteActionLimit: policy.perMinuteActionLimit,
      },
    };
  }

  async submit(request: LiveWriteRequest): Promise<LiveWriteOutcome> {
    const writeKey = liveWriteKeyOf(request.key);
    const approvals = this.deps.approvals();
    const known = approvals.strategyWrite(request.deploymentId, writeKey);
    if (known !== null) {
      const { network } = known.intent as WriteIntentBase;
      const approval = await this.deps.lane.serial(`hl:${network}`, () =>
        approvals.resumeStrategyWrite(known),
      );
      return this.outcomeOf(request, writeKey, approval);
    }
    const { status, signing } = this.delegation();
    if (signing === null) return liveDeniedOf(["delegation_required"]);
    if (status === "rotating") return liveDeniedOf([DELEGATION_ROTATING_DENIAL]);
    // 名册闸（只减仓的写也要过）：没有所有者批过的授权，这个部署什么都写不了。委托就位之后才查——授权不会被一笔发不出去的写白白用掉
    const verdict = this.deps.liveRoster(request, signing.network);
    if (verdict.kind === "deny") return liveDeniedOf([LIVE_DEPLOYMENT_DENIAL]);
    const context: StrategyWriteContext = {
      deploymentId: request.deploymentId,
      writeKey,
      owner: signing.principal as Address,
      network: signing.network,
      override: request.override,
    };
    const outcome = await this.dispatch(request.action, context);
    if (
      request.action.kind === "cancel" &&
      request.action.coin === context.override.coin &&
      outcome.kind === "denied" &&
      outcome.reasons.length === 1 &&
      outcome.reasons[0] === "order_not_open"
    )
      return { status: "applied" };
    return outcome.kind === "denied"
      ? liveDeniedOf(outcome.reasons)
      : this.outcomeOf(request, writeKey, outcome.approval);
  }

  private delegation() {
    return liveDelegationOf(this.deps.delegations(), this.deps.now().getTime());
  }

  private dispatch(
    action: LiveWriteRequest["action"],
    context: StrategyWriteContext,
  ): Promise<StrategyWriteOutcome> {
    switch (action.kind) {
      case "order":
        return this.deps.orders.requestStrategy(action, context);
      case "position_tpsl":
      case "trailing_stop":
        return this.deps.positionTpsl.requestStrategy(action, context);
      case "cancel":
        return this.deps.cancels.requestStrategy(action, context);
      case "set_leverage":
        return this.deps.leverages.requestStrategy(action, context);
    }
  }

  /**
   * 那张审批的结果 → 契约回执。没放行就收掉的（过期 / 拒绝：执行账本还没登记，确定没发出）按拒回；还没结案（结果为空）= 发出去了
   * 还没收口，按结果不明回。
   */
  private async outcomeOf(
    request: LiveWriteRequest,
    writeKey: string,
    approval: VenueWriteApproval,
  ): Promise<LiveWriteOutcome> {
    if (approval.status === "expired" || approval.status === "denied")
      return liveDeniedOf([approval.status]);
    const main = await liveCloidOf(request.deploymentId, writeKey);
    if (approval.result === null) return { status: "unknown", cloid: main };
    switch (request.action.kind) {
      case "order":
        return liveOrderOutcomeOf(approval.result as HlOrderResult, main);
      case "position_tpsl": {
        const { tpTriggerPx, slTriggerPx } = request.action;
        return liveExitOutcomeOf(approval.result as HlPositionTpslResult, {
          tp: tpTriggerPx === null ? null : await liveCloidOf(request.deploymentId, writeKey, "tp"),
          sl: slTriggerPx === null ? null : await liveCloidOf(request.deploymentId, writeKey, "sl"),
          main,
        });
      }
      case "trailing_stop":
        // 追踪止损协议不带 cloid：查不清时回不分腿的那个（strategy 不按它查单，交给分钟对账）
        return liveExitOutcomeOf(approval.result as HlPositionTpslResult, {
          tp: null,
          sl: null,
          main,
        });
      case "cancel":
        return liveCancelOutcomeOf(approval.result as HlCancelResult, main);
      case "set_leverage":
        return liveSettingOutcomeOf(approval.result as HlLeverageResult, main);
    }
  }
}
