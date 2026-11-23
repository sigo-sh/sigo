import type { Address, HlOrderStatus } from "@sigla/shared-kernel/server";
import type { LiveWriteRequest } from "@sigla/strategy/server";

import {
  parseWriteInput,
  writeFailure,
  type Reprice,
  type StrategyWriteContext,
  type StrategyWriteOutcome,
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
  quotePositionTpsl,
  replacedOrdersOf,
  replacedToCancel,
  type HlPositionTpslWire,
  type PositionTpslMarket,
  type PositionTpslPosition,
} from "../calculators/hlPositionTpsl";
import {
  HL_SET_POSITION_TPSL_TOOL,
  type HlPositionStop,
  type HlPositionTpslErrorCode,
  type HlPositionTpslIntent,
  type HlPositionTpslLegOutcome,
  type HlPositionTpslQuote,
  type HlPositionTpslReplacedOutcome,
  type HlPositionTpslResult,
} from "../protocol/hlPositionTpslProtocol";
import { resolveCoin } from "../read/hlPerpMappers";
import type { HlReaders } from "../read/hlReaders";
import { HlSetPositionTpslInputSchema } from "../tools/hlSetPositionTpsl";
import type { HlCancelOutcome, HlPlaceOutcome, HlTrailingStopOutcome } from "./core/hlOrderPorts";
import { HlWritePipeline } from "./core/HlWritePipeline";
import { denialMessage } from "./core/writeDenialMessages";
import { rejectionOf } from "./core/writeRejection";

/** 执行账本里仓位止盈止损的 `request`（reduce-only：不计 notional，按 action 数扣预算）。 */
interface HlPositionTpslExecutionRequest {
  readonly kind: "position_tpsl";
  readonly actions: number;
  readonly quote: HlPositionTpslQuote;
  /** 触发腿的 cloid（回执只回 `waitingForTrigger`，靠它回读）。 */
  readonly cloids: { readonly tp: `0x${string}` | null; readonly sl: `0x${string}` | null };
  readonly trailing: boolean;
  /** 实际要替换的旧单：意图快照 ∪ 批准那一刻该币新出现的整仓 TP/SL（否则会与新单并存，实测）。 */
  readonly replaces: HlPositionTpslIntent["replaces"];
}

/** 这次要发的 L1 action 数：触发腿 1 个 `order` + trailing 1 个 `trailingStop` + 有旧单要换时 1 个 `cancel`。 */
function actionCountOf(intent: HlPositionTpslIntent): number {
  const triggerLegs = intent.tpTriggerPx !== null || intent.sl?.kind === "trigger";
  return (
    (triggerLegs ? 1 : 0) +
    (intent.sl?.kind === "trailing" ? 1 : 0) +
    (intent.replaces.length > 0 ? 1 : 0)
  );
}

/** 每次执行的发出记录（逐腿回执 + 撤旧回执）。 */
interface Dispatched {
  readonly legs: HlPlaceOutcome | null;
  readonly trailing: HlTrailingStopOutcome | null;
  readonly cancel: HlCancelOutcome | null;
  /** 撤了哪几笔旧单（与 `cancel` 的逐笔回执同序）。 */
  readonly cancelledOids: readonly number[];
}

/**
 * 仓位止盈止损的报价：wire + 展示快照；`executing` = 实际执行的意图（批准时把新冒出的整仓 TP/SL 并进 `replaces`），`cloids` = 触发腿
 * 的单号（批准时按 approvalId 派生）；`crossMessage` 非空 = 批准时现价已让触发价会立即成交 / 激活价已越过。
 */
interface TpslPriced {
  readonly quote: HlPositionTpslQuote | null;
  readonly wire: HlPositionTpslWire | null;
  readonly crossMessage: string | null;
  readonly executing: HlPositionTpslIntent;
  readonly cloids: HlPositionTpslExecutionRequest["cloids"];
}

/**
 * `hl__set_position_tpsl` 的写服务（SIGLA-1837，ADR-0218 §1 单入口六段，共用（hl, 网络）签名车道）：
 *
 * 1. `request`：入参 → 读该币仓位（没有即拒）+ 现有挂单 → 把要替换的整仓 TP / SL + reduce-only trailing 快照进意图 → 报价（触发价会
 *    立即成交、trailing 激活价已越过即拒）→ 策略闸（底线 + 档位）→ 闸内自动执行 / 建 `venue_write` 审批。
 * 2. `execute`：批准时重读仓位与 mark 重报 + 重跑闸 → 执行账本登记 → 车道里依次签：`order`（positionTpsl 触发腿，size 0、腿带 cloid）
 *    → `trailingStop`（|仓位| 全量、平仓方向）→ 新腿挂上了的槽位才 `cancel` 掉旧单（先下新的再撤旧的，不留无保护窗口）。
 * 3. `recover`：驱逐后按 cloid / 挂单 / 旧单状态回读收口，永不重发。
 */
export class HlPositionTpslPipeline extends HlWritePipeline<
  HlPositionTpslIntent,
  TpslPriced,
  HlPositionTpslResult,
  Dispatched
> {
  async request(input: unknown, context: WriteRequestContext): Promise<WriteRequestOutcome> {
    const parsed = parseWriteInput(HlSetPositionTpslInputSchema, input, "the request");
    if (!parsed.ok) return parsed.failure;
    return this.requestWith(context, async ({ network }) => {
      const readers = await this.deps.readers(network).catch(() => null);
      const state =
        readers === null
          ? null
          : await this.readState(readers, context.owner, parsed.data.coin).catch(() => null);
      if (readers === null || state === null) return venueUnavailable();
      if (state === "unknown_instrument")
        return writeFailure(
          "unknown_instrument",
          `${parsed.data.coin} is not a Hyperliquid main-DEX perp market`,
        );
      if (state.position === null)
        return writeFailure(
          "no_position",
          `there is no open ${state.coin} position, so nothing was proposed.`,
        );
      const { tp, sl } = parsed.data;
      const stop: HlPositionStop | null =
        sl === undefined
          ? null
          : "triggerPx" in sl
            ? { kind: "trigger", triggerPx: sl.triggerPx }
            : {
                kind: "trailing",
                retracement:
                  sl.trailing.pct !== undefined
                    ? { kind: "pct", value: sl.trailing.pct }
                    : { kind: "px", value: sl.trailing.px! },
                activationPx: sl.activationPx ?? null,
              };
      const open = await readers.perpOpenOrders(context.owner).catch(() => null);
      if (open === null) return venueUnavailable();
      const intent: HlPositionTpslIntent = {
        venue: "hl",
        network,
        account: context.owner.toLowerCase(),
        action: "position_tpsl",
        coin: state.coin,
        asset: state.market.assetId,
        label: state.coin,
        side: state.position.exitSide,
        tpTriggerPx: tp?.triggerPx ?? null,
        sl: stop,
        replaces: replacedOrdersOf(open, state.coin, { tp: tp !== undefined, sl: stop !== null }),
      };
      const priced = quotePositionTpsl(
        intent,
        state.market,
        state.position,
        this.deps.now().toISOString(),
      );
      if (!priced.ok) return writeFailure(priced.error, `${priced.message}; nothing was proposed.`);
      return {
        action: HL_SET_POSITION_TPSL_TOOL,
        intent,
        priced: {
          quote: priced.quote,
          wire: priced.wire,
          crossMessage: null,
          executing: intent,
          cloids: { tp: null, sl: null },
        },
      };
    });
  }

  /**
   * 策略部署来源的仓位级止盈止损 / 追踪止损（SIGLA-2041）：只挂新的、**不替换**——部署自己的离场单由 strategy 撤（`cancel`），所有者
   * 手动挂的整仓 TP/SL 不归部署管，不能被它顺手撤掉。
   */
  async requestStrategy(
    action: Extract<LiveWriteRequest["action"], { kind: "position_tpsl" | "trailing_stop" }>,
    context: StrategyWriteContext,
  ): Promise<StrategyWriteOutcome> {
    return this.requestStrategyWith(context, async ({ network }) => {
      const readers = await this.deps.readers(network).catch(() => null);
      const state =
        readers === null
          ? null
          : await this.readState(readers, context.owner, action.coin).catch(() => null);
      if (readers === null || state === null) return venueUnavailable();
      if (state === "unknown_instrument")
        return writeFailure("unknown_instrument", `${action.coin} is not a main-DEX perp`);
      if (state.position === null)
        return writeFailure("no_position", `there is no open ${state.coin} position`);
      const intent: HlPositionTpslIntent = {
        venue: "hl",
        network,
        account: context.owner.toLowerCase(),
        action: "position_tpsl",
        coin: state.coin,
        asset: state.market.assetId,
        label: state.coin,
        side: state.position.exitSide,
        ...(action.kind === "position_tpsl"
          ? {
              tpTriggerPx: action.tpTriggerPx,
              sl:
                action.slTriggerPx === null
                  ? null
                  : { kind: "trigger" as const, triggerPx: action.slTriggerPx },
            }
          : {
              tpTriggerPx: null,
              sl: {
                kind: "trailing" as const,
                retracement: { kind: "px" as const, value: action.retracementPx },
                activationPx: action.activationPx,
              },
            }),
        replaces: [],
      };
      const priced = quotePositionTpsl(
        intent,
        state.market,
        state.position,
        this.deps.now().toISOString(),
      );
      if (!priced.ok) return writeFailure(priced.error, priced.message);
      return {
        action: HL_SET_POSITION_TPSL_TOOL,
        intent,
        priced: {
          quote: priced.quote,
          wire: priced.wire,
          crossMessage: null,
          executing: intent,
          cloids: { tp: null, sl: null },
        },
      };
    });
  }

  protected gateFactsOf(intent: HlPositionTpslIntent, priced: TpslPriced): HlWriteGateFacts {
    return {
      kind: "position_tpsl",
      actionCount: actionCountOf(intent),
      priceMoved: priced.crossMessage !== null,
    };
  }

  /** 部署覆盖层（SIGLA-2042）：离场单只减仓，只看币。 */
  protected override strategyFacts(intent: HlPositionTpslIntent): readonly DeploymentWriteFacts[] {
    return [{ coin: intent.coin, riskReducing: true }];
  }

  /** webhook 交易闸（ADR-0305 §6）：这次写的各笔。 */
  protected override webhookLegsOf(
    intent: HlPositionTpslIntent,
    priced: TpslPriced,
  ): readonly WebhookSignalLeg[] {
    // 仓位止盈止损：平仓方向、只减仓
    return [
      {
        symbols: [intent.coin],
        direction: intent.side,
        reduceOnly: true,
        markPx: priced.quote?.markPx ?? null,
      },
    ];
  }

  protected previewOf(priced: TpslPriced): unknown {
    return priced.quote;
  }

  protected quotedDetail(priced: TpslPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected denialText(code: WriteDenialCode): string {
    return denialMessage(code, null);
  }

  /**
   * 批准时重读仓位与 mark 重报；再重读该币挂单——卡片之后才挂上的整仓 TP/SL 也一并换掉（「设置」= 结果只剩这一组）。策略部署来源的
   * 不替换（见 `requestStrategy`）。触发腿单号按 approvalId（策略部署来源按部署 + 幂等键）派生。
   */
  protected async reprice(
    approval: VenueWriteApproval,
    intent: HlPositionTpslIntent,
  ): Promise<Reprice<TpslPriced, HlPositionTpslResult>> {
    const readers = await this.deps.readers(intent.network).catch(() => null);
    const state =
      readers === null
        ? null
        : await this.readState(readers, intent.account as Address, intent.coin).catch(() => null);
    if (readers === null || state === null || state === "unknown_instrument")
      return {
        ok: false,
        error: "connector_unavailable",
        result: failedResult(
          "connector_unavailable",
          "Hyperliquid market data could not be read when the user approved. Suggest trying again.",
        ),
      };
    const priced = quotePositionTpsl(
      intent,
      state.market,
      state.position,
      this.deps.now().toISOString(),
    );
    if (!priced.ok && priced.error !== "price_would_cross") {
      const result =
        priced.error === "no_position"
          ? failedResult(
              "no_position",
              `there is no ${intent.label} position (in this direction) any more.`,
            )
          : failedResult(
              priced.error === "invalid_input" ? "invalid_input" : "connector_unavailable",
              `at the current price it is no longer valid (${priced.message}).`,
            );
      return { ok: false, error: result.error, result };
    }
    const open =
      approval.sourceDeploymentId !== null
        ? null
        : await readers.perpOpenOrders(intent.account as Address).catch(() => null);
    const current =
      open === null
        ? []
        : replacedOrdersOf(open, intent.coin, {
            tp: intent.tpTriggerPx !== null,
            sl: intent.sl !== null,
          });
    const replaces = [
      ...intent.replaces,
      ...current.filter((order) => !intent.replaces.some((known) => known.oid === order.oid)),
    ].sort((a, b) => a.oid - b.oid);
    const wire = priced.ok ? priced.wire : null;
    return {
      ok: true,
      priced: {
        quote: priced.ok ? priced.quote : null,
        wire,
        crossMessage: priced.ok ? null : priced.message,
        executing: { ...intent, replaces },
        cloids: {
          tp:
            wire?.legs.some((leg) => leg.slot === "tp") === true
              ? await this.cloidOf(approval, "tp")
              : null,
          sl:
            wire?.legs.some((leg) => leg.slot === "sl") === true
              ? await this.cloidOf(approval, "sl")
              : null,
        },
      },
    };
  }

  protected requotedDetail(priced: TpslPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected deniedResult(code: WriteDenialCode, priced: TpslPriced): HlPositionTpslResult {
    return failedResult(
      code,
      priced.crossMessage === null
        ? denialMessage(code, null)
        : `${priced.crossMessage}. The price moved since the user saw the card; propose it again.`,
    );
  }

  protected outOfPolicyResult(): HlPositionTpslResult {
    return failedResult(
      "internal",
      "it no longer fits the user's automatic trading limits. Ask again; it will ask the user to confirm.",
    );
  }

  protected executionRequest(priced: TpslPriced): HlPositionTpslExecutionRequest {
    return {
      kind: "position_tpsl",
      actions: actionCountOf(priced.executing),
      quote: priced.quote!,
      cloids: priced.cloids,
      trailing: priced.wire?.trailing != null,
      replaces: priced.executing.replaces,
    };
  }

  protected submittedDetail(priced: TpslPriced): Readonly<Record<string, unknown>> {
    return { actions: actionCountOf(priced.executing) };
  }

  protected dispatch(
    account: DelegateAccount,
    _intent: HlPositionTpslIntent,
    priced: TpslPriced,
  ): Promise<Dispatched> {
    return this.dispatchLegs(account, priced.executing, priced.wire!, priced.cloids);
  }

  protected conclude(
    _intent: HlPositionTpslIntent,
    priced: TpslPriced,
    execution: VenueExecution,
    dispatched: Dispatched,
    submittedAtMs: number,
  ): Promise<HlPositionTpslResult> {
    return this.concludeTpsl(
      priced.executing,
      execution,
      execution.request as HlPositionTpslExecutionRequest,
      dispatched,
      submittedAtMs,
    );
  }

  /** 驱逐后 `submitted`：按腿 cloid / 挂单 / 旧单状态回读（无回执）。 */
  protected recoverSubmitted(
    _approval: VenueWriteApproval,
    intent: HlPositionTpslIntent,
    execution: VenueExecution,
  ): Promise<HlPositionTpslResult> {
    const request = execution.request as HlPositionTpslExecutionRequest;
    return this.concludeTpsl(
      { ...intent, replaces: request.replaces },
      execution,
      request,
      null,
      Date.parse(execution.submittedAt ?? execution.updatedAt),
    );
  }

  protected tradingOffResult(): HlPositionTpslResult {
    return tradingOffResult();
  }

  protected notSentResult(): HlPositionTpslResult {
    return notSentResult();
  }

  /** 先下新的（触发腿 → trailing），新腿挂上了的槽位才撤旧单。 */
  private async dispatchLegs(
    account: DelegateAccount,
    intent: HlPositionTpslIntent,
    wire: HlPositionTpslWire,
    cloids: HlPositionTpslExecutionRequest["cloids"],
  ): Promise<Dispatched> {
    const legs =
      wire.legs.length === 0
        ? null
        : await this.deps.gateway.placePositionTpsl({
            account,
            network: intent.network,
            asset: wire.asset,
            legs: wire.legs.map((leg) => ({
              ...leg,
              cloid: (leg.slot === "tp" ? cloids.tp : cloids.sl)!,
            })),
            nonce: this.deps.lane.nextNonce(),
          });
    const trailing =
      wire.trailing === null
        ? null
        : await this.deps.gateway.trailingStop({
            account,
            network: intent.network,
            wire: wire.trailing,
            nonce: this.deps.lane.nextNonce(),
          });
    const placed = new Set<"tp" | "sl">();
    wire.legs.forEach((leg, index) => {
      if (legs?.kind === "statuses" && legPlaced(legs.statuses[index])) placed.add(leg.slot);
    });
    if (trailing?.kind === "placed") placed.add("sl");
    const toCancel = replacedToCancel(intent.replaces, placed);
    const cancel =
      toCancel.length === 0
        ? null
        : await this.deps.gateway.cancel({
            account,
            network: intent.network,
            cancels: toCancel.map((order) => ({ asset: intent.asset, oid: order.oid })),
            nonce: this.deps.lane.nextNonce(),
          });
    return { legs, trailing, cancel, cancelledOids: toCancel.map((order) => order.oid) };
  }

  /** 回执 + 回读 → 结论 → 结案。全被拒 = 失败；什么都确认不了 = unresolved。`dispatched = null` = 驱逐后只回读。 */
  private async concludeTpsl(
    intent: HlPositionTpslIntent,
    execution: VenueExecution,
    request: HlPositionTpslExecutionRequest,
    dispatched: Dispatched | null,
    submittedAtMs: number,
  ): Promise<HlPositionTpslResult> {
    const readers = await this.deps.readers(intent.network).catch(() => null);
    const user = intent.account as Address;
    const legs: HlPositionTpslLegOutcome[] = [];
    for (const slot of ["tp", "sl"] as const) {
      const cloid = request.cloids[slot];
      if (cloid === null) continue;
      const index = slot === "tp" ? 0 : request.cloids.tp === null ? 0 : 1;
      const ack =
        dispatched?.legs?.kind === "statuses" ? dispatched.legs.statuses[index] : undefined;
      const readBack =
        readers === null ? null : await readers.perpOrderStatus(user, cloid).catch(() => null);
      if (ack?.kind === "error")
        legs.push({
          slot,
          kind: "trigger",
          status: "rejected",
          oid: null,
          hlMessage: ack.message.slice(0, 200),
        });
      else if (legPlaced(ack) || readBack !== null)
        legs.push({
          slot,
          kind: "trigger",
          status: "placed",
          oid: readBack?.order.oid ?? null,
          hlMessage: null,
        });
      else if (dispatched?.legs?.kind === "rejected")
        legs.push({
          slot,
          kind: "trigger",
          status: "rejected",
          oid: null,
          hlMessage: dispatched.legs.message.slice(0, 200),
        });
      else legs.push({ slot, kind: "trigger", status: "unknown", oid: null, hlMessage: null });
    }
    if (request.trailing)
      legs.push(
        await this.trailingOutcome(readers, intent, dispatched?.trailing ?? null, submittedAtMs),
      );
    const replaced = await this.replacedOutcomes(readers, intent, dispatched, legs, submittedAtMs);

    const placed = legs.filter((leg) => leg.status === "placed").length;
    const rejected = legs.filter((leg) => leg.status === "rejected");
    const unknown = legs.filter((leg) => leg.status === "unknown").length;
    const notSent =
      dispatched !== null &&
      (dispatched.legs === null || dispatched.legs.kind === "not_sent") &&
      (dispatched.trailing === null || dispatched.trailing.kind === "not_sent");
    let result: HlPositionTpslResult;
    let unresolved = false;
    if (notSent) result = notSentResult();
    else if (placed === 0 && unknown === 0) {
      const { error, text } = rejectionOf(rejected[0]?.hlMessage ?? "");
      result = {
        ok: false,
        error,
        legs,
        replaced,
        quote: request.quote,
        message: `Hyperliquid rejected it, nothing was set and the existing TP/SL were kept: ${text}`,
      };
    } else if (placed === 0) {
      unresolved = true;
      result = {
        ok: false,
        error: "submission_unresolved",
        legs,
        replaced,
        quote: request.quote,
        message:
          "It was sent but the outcome could not be confirmed, and it was not retried. Ask the user to check their open orders (hl__get_orders) before setting it again.",
      };
    } else
      result = {
        ok: true,
        legs,
        replaced,
        quote: request.quote,
        message: describe(intent, legs, replaced),
      };
    this.deps.executions.advance(execution, unresolved ? "unresolve" : "settle", result);
    this.record(execution.botId, execution.approvalId, unresolved ? "unresolved" : "settled", {
      ok: result.ok,
      legs: legs.map((leg) => ({
        slot: leg.slot,
        kind: leg.kind,
        status: leg.status,
        oid: leg.oid,
      })),
      replaced: replaced.map((order) => ({ oid: order.oid, status: order.status })),
    });
    return result;
  }

  /** trailing：回执给 oid；没回执时在该币挂单里找提交后出现的 reduce-only trailing（协议不带 cloid）。 */
  private async trailingOutcome(
    readers: HlReaders | null,
    intent: HlPositionTpslIntent,
    ack: HlTrailingStopOutcome | null,
    submittedAtMs: number,
  ): Promise<HlPositionTpslLegOutcome> {
    const base = { slot: "sl" as const, kind: "trailing" as const };
    if (ack?.kind === "placed") return { ...base, status: "placed", oid: ack.oid, hlMessage: null };
    if (ack?.kind === "rejected")
      return { ...base, status: "rejected", oid: null, hlMessage: ack.message.slice(0, 200) };
    if (ack?.kind === "not_sent")
      return { ...base, status: "rejected", oid: null, hlMessage: "not sent" };
    const open =
      readers === null
        ? null
        : await readers.perpOpenOrders(intent.account as Address).catch(() => null);
    const found = open?.find(
      (order) =>
        order.coin === intent.coin &&
        order.orderType.startsWith("Trailing") &&
        order.reduceOnly &&
        order.timestamp >= submittedAtMs - 1_000,
    );
    return found === undefined
      ? { ...base, status: "unknown", oid: null, hlMessage: null }
      : { ...base, status: "placed", oid: found.oid, hlMessage: null };
  }

  /** 旧单：撤掉 / 撤前已不在 / 保留（该槽位新单没挂上）/ 未知。 */
  private async replacedOutcomes(
    readers: HlReaders | null,
    intent: HlPositionTpslIntent,
    dispatched: Dispatched | null,
    legs: readonly HlPositionTpslLegOutcome[],
    submittedAtMs: number,
  ): Promise<HlPositionTpslReplacedOutcome[]> {
    const placedSlots = new Set(
      legs.filter((leg) => leg.status === "placed").map((leg) => leg.slot),
    );
    return Promise.all(
      intent.replaces.map(async (order): Promise<HlPositionTpslReplacedOutcome> => {
        if (dispatched !== null) {
          const at = dispatched.cancelledOids.indexOf(order.oid);
          if (at < 0) return { oid: order.oid, status: "kept" };
          if (dispatched.cancel?.kind === "statuses") {
            const status = dispatched.cancel.statuses[at];
            if (status?.kind === "success") return { oid: order.oid, status: "cancelled" };
            if (status?.kind === "error") return { oid: order.oid, status: "gone" };
          }
        }
        const entry =
          readers === null
            ? null
            : await readers.perpOrderStatus(intent.account as Address, order.oid).catch(() => null);
        if (entry === null)
          return {
            oid: order.oid,
            status: dispatched === null && !placedSlots.has(order.slot) ? "kept" : "unknown",
          };
        if (entry.status === "open") return { oid: order.oid, status: "kept" };
        if (entry.status === "canceled" && entry.statusTimestamp >= submittedAtMs - 1_000)
          return { oid: order.oid, status: "cancelled" };
        return { oid: order.oid, status: "gone" };
      }),
    );
  }

  /** 该币主 DEX 市场 + 仓位（没有仓位 → position null）。 */
  private async readState(readers: HlReaders, owner: Address, requested: string) {
    const markets = await readers.perpOrderMarkets();
    const coin = resolveCoin(markets, requested);
    const market = coin === null ? undefined : markets.get(coin);
    if (coin === null || market === undefined || market.isDelisted)
      return "unknown_instrument" as const;
    const { summary } = await readers.mainDexAccount(owner);
    const found = summary.findPosition(coin);
    const position: PositionTpslPosition | null =
      found === undefined || found.isFlat
        ? null
        : {
            absSize: found.absSize.toFixed(),
            exitSide: found.exitSide,
            entryPx: found.entryPrice?.toFixed() ?? null,
          };
    const quoteMarket: PositionTpslMarket = {
      assetId: market.assetIndex,
      szDecimals: market.szDecimals,
      markPx: market.markPx,
    };
    return { coin, market: quoteMarket, position };
  }
}

/** positionTpsl 腿受理：`waitingForTrigger`（实测）/ resting / filled。 */
function legPlaced(status: HlOrderStatus | undefined): boolean {
  return (
    status !== undefined &&
    (status.kind === "resting" ||
      status.kind === "filled" ||
      (status.kind === "acknowledged" && status.documented))
  );
}

function describe(
  intent: HlPositionTpslIntent,
  legs: readonly HlPositionTpslLegOutcome[],
  replaced: readonly HlPositionTpslReplacedOutcome[],
): string {
  const parts = legs.map(
    (leg) =>
      `${leg.slot === "tp" ? "take-profit" : leg.kind === "trailing" ? "trailing stop-loss" : "stop-loss"} ${leg.status}${leg.hlMessage === null ? "" : ` ("${leg.hlMessage}")`}`,
  );
  const cancelled = replaced.filter((order) => order.status === "cancelled").length;
  const kept = replaced.filter((order) => order.status === "kept").length;
  if (cancelled > 0) parts.push(`${String(cancelled)} previous TP/SL order(s) replaced`);
  if (kept > 0)
    parts.push(`${String(kept)} previous TP/SL order(s) kept because the new one was not placed`);
  return `${intent.label} position: ${parts.join("; ")}.`;
}

function venueUnavailable(): WriteRequestOutcome {
  return writeFailure(
    "connector_unavailable",
    "Hyperliquid position or open orders could not be read, so nothing was proposed. Try again shortly.",
  );
}

function failedResult(
  error: HlPositionTpslErrorCode,
  message: string,
): Extract<HlPositionTpslResult, { ok: false }> {
  return {
    ok: false,
    error,
    legs: null,
    replaced: null,
    quote: null,
    message: `Nothing was set: ${message}`,
  };
}

function tradingOffResult(): HlPositionTpslResult {
  return failedResult(
    "delegation_required",
    "bot trading is no longer enabled on this network. Ask the user to turn it on again on their phone.",
  );
}

function notSentResult(): HlPositionTpslResult {
  return failedResult("internal", "it was never sent to Hyperliquid. Suggest trying again.");
}
