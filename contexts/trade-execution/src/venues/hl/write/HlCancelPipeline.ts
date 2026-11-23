import type { Address } from "@sigla/shared-kernel/server";
import type { LiveWriteRequest } from "@sigla/strategy/server";

import {
  parseWriteInput,
  writeFailure,
  type Reprice,
  type StrategyWriteContext,
  type StrategyWriteOutcome,
  type WriteProposal,
  type WriteRequestContext,
  type WriteRequestOutcome,
} from "../../../application/write/core/WritePipeline";
import type { VenueWriteApproval } from "../../../application/write/core/writePorts";
import type { DeploymentWriteFacts } from "../../../domain/calculators/write/deploymentOverrideGate";
import type { WebhookSignalLeg } from "../../../domain/calculators/write/webhookSignalGate";
import type {
  HlWriteGateFacts,
  WriteDenialCode,
} from "../../../domain/calculators/write/writePolicyGate";
import type { VenueExecution } from "../../../domain/entities/venueExecution";
import type { DelegateAccount } from "../../../infrastructure/crypto/delegationKeyCustody";
import {
  classifyCancelledOrder,
  classifyCancelledTwap,
  describeCancelOutcomes,
  snapshotCancel,
  type CancelAck,
  type CancelReadBackOrder,
} from "../calculators/hlCancel";
import {
  HL_CANCEL_ORDERS_TOOL,
  type HlCancelExecutionRequest,
  type HlCancelIntent,
  type HlCancelResult,
  type HlCancelTarget,
  type HlCancelTargetOutcome,
} from "../protocol/hlCancelProtocol";
import { HlCancelOrdersInputSchema, type HlCancelOrdersInput } from "../tools/hlCancelOrders";
import type { HlCancelOutcome } from "./core/hlOrderPorts";
import { HlWritePipeline } from "./core/HlWritePipeline";
import { denialMessage } from "./core/writeDenialMessages";
import { rejectionOf } from "./core/writeRejection";
import { readCancelables, selectionOf, twapReadBackOf } from "./hlCancelReads";

/** 一次撤单要发的 L1 action 数：有挂单就 1 个 `cancel`（一批），外加每个 TWAP 一个 `twapCancel`。 */
function actionCountOf(targets: readonly HlCancelTarget[]): number {
  const twaps = targets.filter((target) => target.kind === "twap").length;
  return (targets.length > twaps ? 1 : 0) + twaps;
}

/** 某一 action 对其目标的结局（逐笔回执 / 整单拒 / 没发出 / 未知）。 */
type ActionOutcome = HlCancelOutcome["kind"];

/** 撤单的报价：快照是现成的（意图里），只带确认卡预览。 */
interface CancelPriced {
  readonly preview: unknown;
}

/** 一次签名提交的回执：逐笔 ack、每个 action 的结局、整单被拒的原句。 */
interface CancelDispatched {
  readonly acks: readonly CancelAck[];
  readonly outcomes: readonly ActionOutcome[];
  readonly rejection: string | null;
}

/**
 * `hl__cancel_orders` 的写服务（SIGLA-1836，ADR-0218 §1 单入口六段，同 `HlOrderPipeline` 的骨架与签名车道）：
 *
 * 1. `request`：入参 → 读此刻的挂单（`frontendOpenOrders`）+ 运行中 TWAP（`twapHistory`）→ 展开成 oid / twapId **快照**写进意图
 *（`all` 也一样：之后新挂的单不在快照里）→ 策略闸（底线 + 档位，无审批豁免）→ 闸内自动执行 / 建 `venue_write` 审批。
 * 2. `execute`：批准后重跑闸 → 执行账本登记（单号由 approvalId 派生，只作身份）→ 在（hl, 网络）车道里签 1 个 `cancel` +
 *    每个 TWAP 一个 `twapCancel` → 逐笔回执 + 按 oid / twapId 回读 → 每笔结论（撤掉 / 撤前部分成交 / 已成交 / 已撤 …）。
 * 3. `recover`：驱逐后按快照回读收口，**不重发**（撤单虽幂等，但「这次撤没撤」要如实报，用户可以再说一次）。
 */
export class HlCancelPipeline extends HlWritePipeline<
  HlCancelIntent,
  CancelPriced,
  HlCancelResult,
  CancelDispatched
> {
  async request(input: unknown, context: WriteRequestContext): Promise<WriteRequestOutcome> {
    const parsed = parseWriteInput(HlCancelOrdersInputSchema, input, "the request");
    if (!parsed.ok) return parsed.failure;
    return this.requestWith(context, ({ network }) =>
      this.proposeCancel(parsed.data, context.owner, network),
    );
  }

  /** 策略部署撤自己的单，忽略已经结束的单，继续撤仍在簿上的同批目标。 */
  async requestStrategy(
    action: Extract<LiveWriteRequest["action"], { kind: "cancel" }>,
    context: StrategyWriteContext,
  ): Promise<StrategyWriteOutcome> {
    return this.requestStrategyWith(context, ({ network }) =>
      this.proposeCancel(
        { orders: action.oids.map((oid) => ({ coin: action.coin, oid })) },
        context.owner,
        network,
        true,
      ),
    );
  }

  /** 读此刻的挂单 + 运行中 TWAP → 展开成快照写进意图（`hl__cancel_orders` 与策略部署来源共用）。 */
  private async proposeCancel(
    input: HlCancelOrdersInput,
    owner: Address,
    network: HlCancelIntent["network"],
    ignoreMissing = false,
  ): Promise<WriteProposal<HlCancelIntent, CancelPriced> | WriteRequestOutcome> {
    const readers = await this.deps.readers(network).catch(() => null);
    const open = readers === null ? null : await readCancelables(readers, owner).catch(() => null);
    if (readers === null || open === null) return venueUnavailable();
    const selection = selectionOf(input, open.coinsOf);
    if (!selection.ok)
      return writeFailure(
        "unknown_instrument",
        `${selection.coin} is not a Hyperliquid main-DEX perp or USDC spot market`,
      );
    const asOf = this.deps.now().toISOString();
    const snapshot = snapshotCancel(open.items, selection.selection, asOf, ignoreMissing);
    if (!snapshot.ok)
      return snapshot.error === "no_open_orders"
        ? writeFailure(
            "no_open_orders",
            "there are no open orders or running TWAPs to cancel, so nothing was proposed.",
          )
        : writeFailure(
            "order_not_open",
            `${snapshot.missing.join(", ")} ${snapshot.missing.length === 1 ? "is" : "are"} not open on this market any more (already filled or cancelled, or a different coin), so nothing was proposed. Check hl__get_orders and cancel only the orders that are still open.`,
          );
    const intent: HlCancelIntent = {
      venue: "hl",
      network,
      account: owner.toLowerCase(),
      action: "cancel",
      selection: input.all === true ? "all" : "orders",
      coinFilter:
        selection.selection.all && selection.coinFilter !== null ? selection.coinFilter : null,
      targets: snapshot.targets,
    };
    return {
      action: HL_CANCEL_ORDERS_TOOL,
      intent,
      priced: { preview: snapshot.preview },
    } satisfies WriteProposal<HlCancelIntent, CancelPriced>;
  }

  protected gateFactsOf(intent: HlCancelIntent): HlWriteGateFacts {
    return { kind: "cancel", actionCount: actionCountOf(intent.targets) };
  }

  /** 部署覆盖层（SIGLA-2042）：撤单只减仓，每个目标的币都要是本部署的。 */
  protected override strategyFacts(intent: HlCancelIntent): readonly DeploymentWriteFacts[] {
    return intent.targets.map((target) => ({ coin: target.coin, riskReducing: true }));
  }

  /** webhook 交易闸（ADR-0305 §6）：这次写的各笔。 */
  protected override webhookLegsOf(
    intent: HlCancelIntent,
    _priced: CancelPriced,
  ): readonly WebhookSignalLeg[] {
    // 撤单没有方向、只减仓（close 下放行，buy / sell 下转人审）；没读 mark，不量信号价偏离
    return intent.targets.map((target) => ({
      symbols: [target.coin],
      direction: null,
      reduceOnly: true,
      markPx: null,
    }));
  }

  protected previewOf(priced: CancelPriced): unknown {
    return priced.preview;
  }

  protected quotedDetail(): null {
    return null;
  }

  protected denialText(code: WriteDenialCode): string {
    return denialMessage(code, null);
  }

  /** 撤单批准时不重读：快照就是意图，只撤快照里的（结论按 oid 回读判）。 */
  protected reprice(approval: VenueWriteApproval): Promise<Reprice<CancelPriced, HlCancelResult>> {
    return Promise.resolve({ ok: true, priced: { preview: approval.preview } });
  }

  protected requotedDetail(): Readonly<Record<string, unknown>> {
    return {};
  }

  protected deniedResult(code: WriteDenialCode): HlCancelResult {
    return {
      ok: false,
      error: code,
      targets: null,
      message: `Nothing was cancelled: ${denialMessage(code, null)}`,
    };
  }

  protected outOfPolicyResult(): HlCancelResult {
    return {
      ok: false,
      error: "internal",
      targets: null,
      message:
        "Nothing was cancelled: it no longer fits the user's automatic trading limits. Ask again; it will ask the user to confirm.",
    };
  }

  protected executionRequest(
    _priced: CancelPriced,
    approval: VenueWriteApproval,
  ): HlCancelExecutionRequest {
    const { targets } = approval.intent as HlCancelIntent;
    return { kind: "cancel", targets, actions: actionCountOf(targets) };
  }

  protected submittedDetail(
    _priced: CancelPriced,
    execution: VenueExecution,
  ): Readonly<Record<string, unknown>> {
    return { actions: (execution.request as HlCancelExecutionRequest).actions };
  }

  /** 1 个 `cancel`（全部挂单一批）+ 每个 TWAP 一个 `twapCancel`。 */
  protected async dispatch(
    account: DelegateAccount,
    intent: HlCancelIntent,
  ): Promise<CancelDispatched> {
    const acks: CancelAck[] = intent.targets.map(() => null);
    const outcomes: ActionOutcome[] = [];
    let rejection: string | null = null;
    const orderIndexes = intent.targets.flatMap((target, index) =>
      target.kind === "order" ? [index] : [],
    );
    if (orderIndexes.length > 0) {
      const outcome = await this.deps.gateway.cancel({
        account,
        network: intent.network,
        cancels: orderIndexes.map((index) => {
          const target = intent.targets[index] as Extract<HlCancelTarget, { kind: "order" }>;
          return { asset: target.asset, oid: target.oid };
        }),
        nonce: this.deps.lane.nextNonce(),
      });
      outcomes.push(outcome.kind);
      if (outcome.kind === "statuses")
        orderIndexes.forEach((index, at) => {
          acks[index] = outcome.statuses[at] ?? null;
        });
      else if (outcome.kind === "rejected") rejection ??= outcome.message;
    }
    for (const [index, target] of intent.targets.entries()) {
      if (target.kind !== "twap") continue;
      const outcome = await this.deps.gateway.cancelTwap({
        account,
        network: intent.network,
        asset: target.asset,
        twapId: target.twapId,
        nonce: this.deps.lane.nextNonce(),
      });
      outcomes.push(outcome.kind);
      if (outcome.kind === "statuses") acks[index] = outcome.statuses[0] ?? null;
      else if (outcome.kind === "rejected") rejection ??= outcome.message;
    }
    return { acks, outcomes, rejection };
  }

  protected conclude(
    intent: HlCancelIntent,
    _priced: CancelPriced,
    execution: VenueExecution,
    dispatched: CancelDispatched,
    submittedAtMs: number,
  ): Promise<HlCancelResult> {
    return this.concludeCancel(
      intent,
      execution,
      dispatched.acks,
      dispatched.outcomes,
      submittedAtMs,
      dispatched.rejection,
    );
  }

  /** 驱逐后 `submitted`：按快照回读（无回执，按状态时刻判是不是这次撤的），撤单虽幂等也不重发——「这次撤没撤」要如实报。 */
  protected recoverSubmitted(
    _approval: VenueWriteApproval,
    intent: HlCancelIntent,
    execution: VenueExecution,
  ): Promise<HlCancelResult> {
    return this.concludeCancel(
      intent,
      execution,
      intent.targets.map(() => null),
      ["unknown"],
      Date.parse(execution.submittedAt ?? execution.updatedAt),
    );
  }

  protected tradingOffResult(): HlCancelResult {
    return tradingOffResult();
  }

  protected notSentResult(): HlCancelResult {
    return notSentResult();
  }

  /** 逐笔回执 + 回读 → 每笔结论 → 结案（全没发出 / 全被拒 = 失败；回读不到又无回执 = unresolved）。 */
  private async concludeCancel(
    intent: HlCancelIntent,
    execution: VenueExecution,
    acks: readonly CancelAck[],
    outcomes: readonly ActionOutcome[],
    submittedAtMs: number,
    rejection: string | null = null,
  ): Promise<HlCancelResult> {
    const notSent = outcomes.every((outcome) => outcome === "not_sent");
    if (notSent) {
      const result = notSentResult();
      this.deps.executions.advance(execution, "settle", result);
      this.record(execution.botId, execution.approvalId, "settled", {
        ok: false,
        error: "internal",
      });
      return result;
    }
    const targets = await this.readBack(intent, acks, submittedAtMs);
    const rejectedAll = outcomes.every((outcome) => outcome === "rejected");
    const unresolved =
      outcomes.some((outcome) => outcome === "unknown") &&
      targets.every((target) => target.status === "unknown");
    let result: HlCancelResult;
    if (rejectedAll) {
      const { error, text } = rejectionOf(rejection ?? "");
      result = {
        ok: false,
        error,
        targets,
        message: `Hyperliquid rejected the cancel, nothing was cancelled: ${text}`,
      };
    } else if (unresolved) {
      result = {
        ok: false,
        error: "submission_unresolved",
        targets,
        message:
          "The cancel was sent but its outcome could not be confirmed, and it was not retried. Ask the user to check their open orders (hl__get_orders) before cancelling again.",
      };
    } else {
      result = { ok: true, targets, message: describeCancelOutcomes(targets) };
    }
    this.deps.executions.advance(execution, unresolved ? "unresolve" : "settle", result);
    this.record(execution.botId, execution.approvalId, unresolved ? "unresolved" : "settled", {
      ok: result.ok,
      targets: targets.map((target) => ({
        kind: target.kind,
        id: target.id,
        status: target.status,
      })),
    });
    return result;
  }

  /** 按快照逐笔回读（挂单 `orderStatus` 按 oid；TWAP `twapHistory` + 子单成交）；读失败的那笔按回执判。 */
  private async readBack(
    intent: HlCancelIntent,
    acks: readonly CancelAck[],
    submittedAtMs: number,
  ): Promise<HlCancelTargetOutcome[]> {
    const readers = await this.deps.readers(intent.network).catch(() => null);
    const user = intent.account as Address;
    const twapsOf = async (marketType: "perp" | "spot") => {
      if (
        readers === null ||
        !intent.targets.some((t) => t.kind === "twap" && t.marketType === marketType)
      )
        return null;
      try {
        if (marketType === "perp") {
          const [history, slices] = await Promise.all([
            readers.perpTwapHistory(user),
            readers.perpTwapSliceFills(user),
          ]);
          return {
            history,
            slices: slices.map(({ twapId, fill }) => ({ twapId, px: fill.px, sz: fill.sz })),
          };
        }
        const [history, slices] = await Promise.all([
          readers.spotTwapHistory(user),
          readers.spotTwapSliceFills(user),
        ]);
        return { history, slices };
      } catch {
        return null;
      }
    };
    const [perpTwaps, spotTwaps] = await Promise.all([twapsOf("perp"), twapsOf("spot")]);
    return Promise.all(
      intent.targets.map(async (target, index): Promise<HlCancelTargetOutcome> => {
        const ack = acks[index] ?? null;
        if (target.kind === "order") {
          let readBack: CancelReadBackOrder | null = null;
          if (readers !== null) {
            const entry = await Promise.resolve(
              target.marketType === "perp"
                ? readers.perpOrderStatus(user, target.oid)
                : readers.spotOrderStatus(user, target.oid),
            ).catch(() => null);
            readBack =
              entry === null
                ? null
                : {
                    status: entry.status,
                    origSz: entry.order.origSz,
                    sz: entry.order.sz,
                    statusTimestamp: entry.statusTimestamp,
                  };
          }
          return classifyCancelledOrder(target.oid, ack, readBack, submittedAtMs);
        }
        const twaps = target.marketType === "perp" ? perpTwaps : spotTwaps;
        return classifyCancelledTwap(
          target.twapId,
          ack,
          twaps === null ? null : twapReadBackOf(twaps.history, twaps.slices, target.twapId),
          submittedAtMs,
        );
      }),
    );
  }
}

function venueUnavailable(): WriteRequestOutcome {
  return writeFailure(
    "connector_unavailable",
    "Hyperliquid open orders could not be read, so nothing was proposed. Try again shortly.",
  );
}

function tradingOffResult(): HlCancelResult {
  return {
    ok: false,
    error: "delegation_required",
    targets: null,
    message:
      "Nothing was cancelled: bot trading is no longer enabled on this network. Ask the user to turn it on again on their phone.",
  };
}

function notSentResult(): HlCancelResult {
  return {
    ok: false,
    error: "internal",
    targets: null,
    message:
      "Nothing was cancelled: the cancel was never sent to Hyperliquid. Suggest trying again.",
  };
}
