import type { Address } from "@sigla/shared-kernel/server";
import { BREAKOUT_UNAVAILABLE, type LiveWriteRequest } from "@sigla/strategy/server";

import {
  parseWriteInput,
  writeFailure,
  type GateFactsScope,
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
  HlOrderGateInput,
  HlWriteGateFacts,
  WriteDenialCode,
} from "../../../domain/calculators/write/writePolicyGate";
import type { VenueExecution } from "../../../domain/entities/venueExecution";
import type { DelegateAccount } from "../../../infrastructure/crypto/delegationKeyCustody";
import {
  adverseMovePct,
  closeSizeOf,
  quoteHlOrder,
  type HlOrderCapacity,
  type HlOrderMarket,
  type HlOrderWire,
} from "../calculators/hlOrderQuote";
import {
  HL_CLOSE_POSITION_TOOL,
  HL_PLACE_ORDER_TOOL,
  type HlOrderIntent,
  type HlOrderQuote,
  type HlOrderResult,
} from "../protocol/hlOrderProtocol";
import type { HlReaders } from "../read/hlReaders";
import { HlClosePositionInputSchema } from "../tools/hlClosePosition";
import { HlPlaceOrderInputSchema } from "../tools/hlPlaceOrder";
import { marketSymbolsOf, readOrderMarket } from "./core/hlOrderMarketReads";
import type { HlPlaceOutcome } from "./core/hlOrderPorts";
import { HlWritePipeline } from "./core/HlWritePipeline";
import { denialMessage } from "./core/writeDenialMessages";
import {
  resultOfReadBack,
  resultOfRejection,
  resultOfStatus,
  unresolvedResult,
  type OutcomeContext,
  type ReadBackOrder,
} from "./hlOrderOutcome";

const DEFAULT_READ_BACK_DELAY_MS = 1_000;
/** 按单号回读的读失败重试次数（含首读）。 */
const READ_BACK_ATTEMPTS = 3;

/** 下单 / 平仓的报价：现读行情换出的 wire + 展示快照，带着这次的读（回执要附可开量）。 */
interface OrderPriced {
  readonly readers: HlReaders;
  readonly quote: HlOrderQuote;
  /** 该币此刻的保证金模式（perp，`activeAssetData`；读不到 / spot 为 null）：策略部署来源的覆盖层查逐仓（SIGLA-2042）。 */
  readonly marginMode: "cross" | "isolated" | null;
  readonly wire: HlOrderWire;
}

/**
 * `hl__place_order` / `hl__close_position` 的写服务（SIGLA-1832 / 1836，ADR-0218 §1 单入口六段）。平仓是同一份 `order` 意图
 *（reduce-only 市价 IOC + `closeFraction`），数量在每次报价时按现仓位算——建审批与批准时各算一次。
 *
 * 1. `request` / `requestClose`（tool handler 唯一入口）：入参 → `WriteIntent`（网络 = 委托网络、账户 = master）→ 现读行情报价（读不到即拒）→
 *    策略闸 → 建 `venue_write` 审批，立即回 `awaiting_approval`。闸 `deny` 不建审批。
 * 2. `execute`（审批批准后，`ApprovalService` 的执行表调用）：现价重报 + 重跑闸 → 执行账本登记（cloid 由 approvalId 派生）→
 *    在（venue, 网络）串行队列里经委托签名口签名提交 → 回执 / 拒单映射 → 账本结案。
 * 3. `recover`（DO 驱逐后，`ApprovalService.recoverInterrupted` / deadline 调用）：按账本 + cloid 回读出结论，**永不重发**。
 *
 * 每段落一条 `AuditEvent`。本服务从不持有 key：签名账户只在 `withSigner` 的回调里出现、只交给执行网关。
 */
export class HlOrderPipeline extends HlWritePipeline<
  HlOrderIntent,
  OrderPriced,
  HlOrderResult,
  HlPlaceOutcome
> {
  async request(input: unknown, context: WriteRequestContext): Promise<WriteRequestOutcome> {
    const parsed = parseWriteInput(HlPlaceOrderInputSchema, input, "the order");
    if (!parsed.ok) return parsed.failure;
    const order = parsed.data;
    return this.requestWith(context, async ({ network }) => {
      const readers = await this.deps.readers(network).catch(() => null);
      const market =
        readers === null
          ? ("unavailable" as const)
          : await readOrderMarket(readers, order.marketType, order.coin).catch(
              () => "unavailable" as const,
            );
      if (readers === null || market === "unavailable") return marketUnavailable();
      if (market === null)
        return writeFailure(
          "unknown_instrument",
          `${order.coin} is not a ${order.marketType === "perp" ? "Hyperliquid main-DEX perp" : "Hyperliquid USDC spot"} market`,
        );

      const intent: HlOrderIntent = {
        venue: "hl",
        network,
        account: context.owner.toLowerCase(),
        action: "order",
        marketType: order.marketType,
        coin: market.market.coin,
        label: market.label,
        side: order.side,
        size: order.size ?? null,
        notionalUsd: order.notionalUsd ?? null,
        orderType: order.orderType,
        limitPx: order.limitPx ?? null,
        tif: order.orderType === "market" ? "Ioc" : (order.tif ?? "Gtc"),
        reduceOnly: order.reduceOnly ?? false,
        tpTriggerPx: order.tp?.triggerPx ?? null,
        slTriggerPx: order.sl?.triggerPx ?? null,
        closeFraction: null,
      };
      return this.proposeOrder(HL_PLACE_ORDER_TOOL, readers, intent, market.market);
    });
  }

  /**
   * `hl__close_position`（SIGLA-1836）：主 DEX perp 仓位的 reduce-only 市价 IOC。方向 = 此刻仓位的反向（写进意图），数量 =
   * 报价那一刻的 |仓位| × `fraction`；没有仓位即拒（`no_position`），不建审批。
   */
  async requestClose(input: unknown, context: WriteRequestContext): Promise<WriteRequestOutcome> {
    const parsed = parseWriteInput(HlClosePositionInputSchema, input, "the request");
    if (!parsed.ok) return parsed.failure;
    return this.requestWith(context, async ({ network }) => {
      const readers = await this.deps.readers(network).catch(() => null);
      const market =
        readers === null
          ? ("unavailable" as const)
          : await readOrderMarket(readers, "perp", parsed.data.coin).catch(
              () => "unavailable" as const,
            );
      if (readers === null || market === "unavailable") return marketUnavailable();
      if (market === null)
        return writeFailure(
          "unknown_instrument",
          `${parsed.data.coin} is not a Hyperliquid main-DEX perp market`,
        );
      const position = await this.positionOf(readers, context.owner, market.market.coin).catch(
        () => "unavailable" as const,
      );
      if (position === "unavailable") return marketUnavailable();
      if (position === null) return noPosition(market.label);
      const intent: HlOrderIntent = {
        venue: "hl",
        network,
        account: context.owner.toLowerCase(),
        action: "order",
        marketType: "perp",
        coin: market.market.coin,
        label: market.label,
        side: position.exitSide,
        size: null,
        notionalUsd: null,
        orderType: "market",
        limitPx: null,
        tif: "Ioc",
        reduceOnly: true,
        tpTriggerPx: null,
        slTriggerPx: null,
        closeFraction: parsed.data.fraction,
      };
      return this.proposeOrder(HL_CLOSE_POSITION_TOOL, readers, intent, market.market);
    });
  }

  /**
   * 策略部署来源的下单（SIGLA-2041）：主 DEX perp，数量与限价 strategy 已按 HL 规则取过整。没给限价 = 市价 IOC（服务端按价格保护定
   * 限价，同 `hl__place_order`）；给了限价按 `type` 定 IOC / GTC。
   */
  async requestStrategy(
    order: Extract<LiveWriteRequest["action"], { kind: "order" }>,
    context: StrategyWriteContext,
  ): Promise<StrategyWriteOutcome> {
    return this.requestStrategyWith(context, async ({ network }) => {
      if (order.type === "gtc" && order.limitPx === null)
        return writeFailure("invalid_input", "a GTC order needs a limit price");
      if (
        order.triggerKind === "tp" &&
        (order.triggerPx === undefined ||
          !order.reduceOnly ||
          order.type !== "ioc" ||
          order.limitPx !== null ||
          order.reversalSize !== undefined)
      )
        return writeFailure(
          "invalid_input",
          "a take profit needs a sized reduce-only market trigger",
        );
      if (
        order.triggerKind !== "tp" &&
        order.triggerPx !== undefined &&
        (order.reduceOnly || (order.type === "ioc" && order.limitPx !== null))
      )
        return writeFailure(
          "invalid_input",
          "a breakout trigger needs an opening stop-market or stop-limit order",
        );
      if (order.reversalSize !== undefined && order.triggerPx === undefined)
        return writeFailure("invalid_input", "a one-order reversal requires a breakout trigger");
      const readers = await this.deps.readers(network).catch(() => null);
      const market =
        readers === null
          ? ("unavailable" as const)
          : await readOrderMarket(readers, "perp", order.coin).catch(() => "unavailable" as const);
      if (readers === null || market === "unavailable") return marketUnavailable();
      if (market === null)
        return writeFailure("unknown_instrument", `${order.coin} is not a main-DEX perp`);
      const intent: HlOrderIntent = {
        venue: "hl",
        network,
        account: context.owner.toLowerCase(),
        action: "order",
        marketType: "perp",
        coin: market.market.coin,
        label: market.label,
        side: order.side,
        size: order.size,
        notionalUsd: null,
        orderType: order.limitPx === null ? "market" : "limit",
        limitPx: order.limitPx,
        ...(order.triggerPx === undefined ? {} : { triggerPx: order.triggerPx }),
        ...(order.triggerKind === undefined ? {} : { triggerKind: order.triggerKind }),
        ...(order.reversalSize === undefined ? {} : { reversalSize: order.reversalSize }),
        tif: order.type === "gtc" ? "Gtc" : "Ioc",
        reduceOnly: order.reduceOnly,
        tpTriggerPx: null,
        slTriggerPx: null,
        closeFraction: null,
      };
      return this.proposeOrder(HL_PLACE_ORDER_TOOL, readers, intent, market.market);
    });
  }

  /** 报价（下单与平仓共用）：读不到行情 / 意图不成立即回模型，不建审批。 */
  private async proposeOrder(
    action: typeof HL_PLACE_ORDER_TOOL | typeof HL_CLOSE_POSITION_TOOL,
    readers: HlReaders,
    intent: HlOrderIntent,
    market: HlOrderMarket,
  ): Promise<WriteProposal<HlOrderIntent, OrderPriced> | WriteRequestOutcome> {
    const priced = await this.price(readers, intent, market).catch(() => null);
    if (priced === null) return marketUnavailable();
    if (!priced.ok)
      return priced.error === "no_position"
        ? noPosition(intent.label)
        : writeFailure(priced.error, priced.message);
    return {
      action,
      intent,
      priced: { readers, quote: priced.quote, wire: priced.wire, marginMode: priced.marginMode },
    };
  }

  /** 单笔下单的闸事实；批准后再量 mark 相对确认卡那一刻的不利漂移。 */
  protected gateFactsOf(
    intent: HlOrderIntent,
    priced: OrderPriced,
    scope: GateFactsScope,
  ): HlWriteGateFacts {
    const preview = scope.approval?.preview as HlOrderQuote | null | undefined;
    return {
      kind: "order",
      order: {
        // 策略部署来源的平仓同 `hl__close_position`：不受白名单约束（白名单改了也得平得掉，SIGLA-2042）
        ...gateInputOf(intent, priced.quote, scope.source === "strategy_deployment"),
        // 市价单的限价随现价重定：批准时再量 mark 相对确认卡那一刻的不利漂移，超价格保护即不执行（ADR-0218 §3）
        driftSinceApprovalPct:
          preview == null || intent.triggerPx !== undefined
            ? null
            : adverseMovePct(intent.side, preview.markPx, priced.quote.markPx),
      },
    };
  }

  /** 部署覆盖层（SIGLA-2042）：开仓看名义、该币此刻杠杆与保证金模式，平仓只看币。 */
  protected override strategyFacts(
    intent: HlOrderIntent,
    priced: OrderPriced,
  ): readonly DeploymentWriteFacts[] {
    if (intent.reduceOnly) return [{ coin: intent.coin, riskReducing: true }];
    return [
      {
        coin: intent.coin,
        riskReducing: false,
        notionalUsd: priced.quote.openingNotionalUsd ?? priced.quote.notionalUsd,
        leverage: priced.quote.leverage,
        isolated: priced.marginMode === null ? null : priced.marginMode === "isolated",
      },
    ];
  }

  /** webhook 交易闸（ADR-0305 §6）：这次写的各笔。 */
  protected override webhookLegsOf(
    intent: HlOrderIntent,
    priced: OrderPriced,
  ): readonly WebhookSignalLeg[] {
    return [
      {
        symbols: marketSymbolsOf(intent.marketType, intent.coin, intent.label),
        direction: intent.side,
        // 平仓单（`closeFraction`）恒 reduce-only
        reduceOnly: intent.reduceOnly,
        markPx: priced.quote.markPx,
      },
    ];
  }

  protected previewOf(priced: OrderPriced): unknown {
    return priced.quote;
  }

  protected quotedDetail(priced: OrderPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected denialText(code: WriteDenialCode, priced: OrderPriced | null): string {
    return denialMessage(code, priced?.quote ?? null);
  }

  protected override denyDetail(intent: HlOrderIntent): Readonly<Record<string, unknown>> {
    return { coin: intent.coin };
  }

  /**
   * 批准时现价重报（平仓按现仓位 × 比例、以确认卡数量封顶）。现价下意图本身不成立（如金额换出的数量不足一个 lot）归 invalid_input，
   * 平仓时仓位已没了归 no_position，读不到行情归 connector_unavailable。
   */
  protected async reprice(
    approval: VenueWriteApproval,
    intent: HlOrderIntent,
  ): Promise<Reprice<OrderPriced, HlOrderResult>> {
    const readers = await this.deps.readers(intent.network).catch(() => null);
    const repriced =
      readers === null
        ? null
        : await this.repriceAt(
            readers,
            intent,
            (approval.preview as HlOrderQuote | null)?.size ?? null,
          ).catch(() => null);
    if (readers !== null && repriced !== null && repriced.ok)
      return {
        ok: true,
        priced: {
          readers,
          quote: repriced.quote,
          wire: repriced.wire,
          marginMode: repriced.marginMode,
        },
      };
    const failed = repriced !== null && !repriced.ok ? repriced : null;
    const result: HlOrderResult =
      failed?.error === "no_position"
        ? {
            ok: false,
            error: "no_position",
            cloid: null,
            quote: null,
            message: `Nothing was traded: there is no ${intent.label} position to close any more.`,
          }
        : failed?.error === "invalid_input" || failed?.error === BREAKOUT_UNAVAILABLE
          ? {
              ok: false,
              error: failed.error,
              cloid: null,
              quote: null,
              message: `Nothing was traded: at the current price the order is no longer valid (${failed.message}).`,
            }
          : {
              ok: false,
              error: "connector_unavailable",
              cloid: null,
              quote: null,
              message:
                "Nothing was traded: Hyperliquid market data could not be read when the user approved. Suggest placing it again.",
            };
    return { ok: false, error: result.ok ? "" : result.error, result };
  }

  protected requotedDetail(priced: OrderPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected deniedResult(code: WriteDenialCode, priced: OrderPriced): HlOrderResult {
    return {
      ok: false,
      error: code,
      cloid: null,
      quote: priced.quote,
      message: `Nothing was traded: ${denialMessage(code, priced.quote)}`,
    };
  }

  /** 不能借报价到发单之间的价差溜过自动档额度（ADR-0218 §2）。 */
  protected outOfPolicyResult(priced: OrderPriced): HlOrderResult {
    return {
      ok: false,
      error: "price_moved",
      cloid: null,
      quote: priced.quote,
      message:
        "Nothing was traded: the price moved and the order no longer fits the user's automatic trading limits. Place it again; it will ask the user to confirm.",
    };
  }

  protected executionRequest(priced: OrderPriced): { wire: HlOrderWire; quote: HlOrderQuote } {
    return { wire: priced.wire, quote: priced.quote };
  }

  protected submittedDetail(
    _priced: OrderPriced,
    execution: VenueExecution,
  ): Readonly<Record<string, unknown>> {
    return { cloid: execution.clientOrderId };
  }

  protected dispatch(
    account: DelegateAccount,
    intent: HlOrderIntent,
    priced: OrderPriced,
    execution: VenueExecution,
  ): Promise<HlPlaceOutcome> {
    return this.deps.gateway.place({
      account,
      network: intent.network,
      wire: priced.wire,
      cloid: execution.clientOrderId as `0x${string}`,
      nonce: this.deps.lane.nextNonce(),
    });
  }

  /** 回执 / 拒单映射；结果未知只按单号回读、不重发。 */
  protected async conclude(
    intent: HlOrderIntent,
    priced: OrderPriced,
    execution: VenueExecution,
    outcome: HlPlaceOutcome,
    _submittedAtMs: number,
    approval: VenueWriteApproval,
  ): Promise<HlOrderResult> {
    const context = outcomeContextOf(intent, execution, priced.quote);
    let result: HlOrderResult | null;
    switch (outcome.kind) {
      case "statuses":
        result =
          outcome.statuses[0] === undefined ? null : resultOfStatus(outcome.statuses[0], context);
        break;
      case "rejected":
        result = resultOfRejection(outcome.message, context);
        break;
      case "not_sent":
        result = notSentResult(execution.clientOrderId, priced.quote);
        break;
      case "unknown":
        result = null;
        break;
    }
    if (result === null) {
      await (this.deps.sleep ?? defaultSleep)(
        this.deps.readBackDelayMs ?? DEFAULT_READ_BACK_DELAY_MS,
      );
      return this.readBack(intent, execution, context);
    }
    result = await this.withCapacity(priced.readers, intent, result);
    this.deps.executions.advance(execution, "settle", result);
    this.record(approval.botId, approval.id, "settled", summaryOf(result));
    return result;
  }

  /** 驱逐时已 `submitted`（可能已上链）：按 cloid 回读（查不到落 unresolved）。 */
  protected recoverSubmitted(
    _approval: VenueWriteApproval,
    intent: HlOrderIntent,
    execution: VenueExecution,
  ): Promise<HlOrderResult> {
    const context = outcomeContextOf(
      intent,
      execution,
      (execution.request as { quote: HlOrderQuote }).quote,
    );
    return this.readBack(intent, execution, context);
  }

  protected override recoveredDetail(result: HlOrderResult): Readonly<Record<string, unknown>> {
    return { outcome: summaryOf(result) };
  }

  protected tradingOffResult(
    priced: OrderPriced | null,
    execution: VenueExecution | null,
  ): HlOrderResult {
    return tradingOffResult(execution?.clientOrderId ?? null, priced?.quote ?? null);
  }

  protected notSentResult(
    approval: VenueWriteApproval,
    execution: VenueExecution | null,
  ): HlOrderResult {
    return notSentResult(execution?.clientOrderId ?? null, approval.preview as HlOrderQuote | null);
  }

  /** 按 cloid 回读并结案（settled / unresolved）。 */
  private async readBack(
    intent: HlOrderIntent,
    execution: VenueExecution,
    context: OutcomeContext,
  ): Promise<HlOrderResult> {
    // 读失败（限流 / 断连）隔一拍再读，至多 READ_BACK_ATTEMPTS 次；读到「查无此单」不再重试
    let order: ReadBackOrder | null | "failed" = "failed";
    for (let attempt = 0; attempt < READ_BACK_ATTEMPTS && order === "failed"; attempt += 1) {
      if (attempt > 0)
        await (this.deps.sleep ?? defaultSleep)(
          this.deps.readBackDelayMs ?? DEFAULT_READ_BACK_DELAY_MS,
        );
      order = await this.readOrder(intent, execution.clientOrderId).catch(() => "failed" as const);
    }
    const result = order === "failed" ? null : resultOfReadBack(order, context);
    if (result === null) {
      const unresolved = unresolvedResult(context);
      this.deps.executions.advance(execution, "unresolve", unresolved);
      this.record(execution.botId, execution.approvalId, "unresolved", {
        cloid: execution.clientOrderId,
      });
      return unresolved;
    }
    this.deps.executions.advance(execution, "settle", result);
    this.record(execution.botId, execution.approvalId, "settled", {
      ...summaryOf(result),
      via: "read_back",
    });
    return result;
  }

  private async readOrder(
    intent: HlOrderIntent,
    clientOrderId: string,
  ): Promise<ReadBackOrder | null> {
    const readers = await this.deps.readers(intent.network);
    const cloid = clientOrderId as `0x${string}`;
    const user = intent.account as Address;
    const entry =
      intent.marketType === "perp"
        ? await readers.perpOrderStatus(user, cloid)
        : await readers.spotOrderStatus(user, cloid);
    return entry === null
      ? null
      : {
          oid: entry.order.oid,
          status: entry.status,
          origSz: entry.order.origSz,
          sz: entry.order.sz,
        };
  }

  /** `insufficient_margin` 附该方向此刻的可开量（perp，`activeAssetData`）；读不到就不附。 */
  private async withCapacity(
    readers: HlReaders,
    intent: HlOrderIntent,
    result: HlOrderResult,
  ): Promise<HlOrderResult> {
    if (result.ok || result.error !== "insufficient_margin" || intent.marketType !== "perp")
      return result;
    try {
      const capacity = await readers.tradeCapacity(intent.account as Address, intent.coin);
      const maxSize = capacity.maxSizeFor(intent.side, intent.limitPx).toFixed();
      return resultOfRejection(
        "Insufficient margin to place order.",
        {
          cloid: result.cloid ?? "",
          quote: result.quote!,
          side: intent.side,
          label: intent.label,
          tif: intent.tif,
        },
        { maxSize },
      );
    } catch {
      return result;
    }
  }

  /**
   * 报价。平仓单先按此刻仓位定数量：仓位没了 / 方向已翻（意图的 `side` 不再是它的反向）→ `no_position`；批准时以确认卡上的
   * 数量（`confirmedSize`）封顶。
   */
  private async price(
    readers: HlReaders,
    intent: HlOrderIntent,
    market: HlOrderMarket,
    confirmedSize: string | null = null,
  ) {
    let sized = intent;
    if (intent.reversalSize !== undefined) {
      const position = await this.positionOf(readers, intent.account as Address, intent.coin);
      if (
        position === null ||
        position.exitSide !== intent.side ||
        !position.absSize.eq(intent.reversalSize) ||
        !position.absSize.lt(intent.size ?? "0")
      )
        return {
          ok: false as const,
          error: BREAKOUT_UNAVAILABLE,
          message: "the position to reverse has changed",
        };
    }
    if (intent.triggerKind === "tp") {
      const position = await this.positionOf(readers, intent.account as Address, intent.coin);
      if (
        position === null ||
        position.exitSide !== intent.side ||
        position.absSize.lt(intent.size ?? "0")
      )
        return {
          ok: false as const,
          error: "no_position" as const,
          message: "position size changed",
        };
    }
    if (intent.closeFraction !== null) {
      const position = await this.positionOf(readers, intent.account as Address, intent.coin);
      if (position === null || position.exitSide !== intent.side)
        return { ok: false as const, error: "no_position" as const, message: "no position" };
      sized = {
        ...intent,
        size: closeSizeOf(position.absSize, intent.closeFraction, confirmedSize),
      };
    }
    const capacity = await this.capacityOf(readers, sized);
    const quoted = quoteHlOrder(sized, market, capacity, this.deps.now().toISOString());
    if (!quoted.ok && quoted.breakoutUnavailable === true)
      return { ...quoted, error: BREAKOUT_UNAVAILABLE };
    return quoted.ok ? { ...quoted, marginMode: capacity?.marginMode ?? null } : quoted;
  }

  /** 主 DEX 该币的非零仓位（`clearinghouseState`）；没有 → null。 */
  private async positionOf(readers: HlReaders, owner: Address, coin: string) {
    const { summary } = await readers.mainDexAccount(owner);
    const position = summary.findPosition(coin);
    return position === undefined || position.isFlat ? null : position;
  }

  private async repriceAt(readers: HlReaders, intent: HlOrderIntent, confirmedSize: string | null) {
    const market = await readOrderMarket(readers, intent.marketType, intent.coin);
    if (market === null)
      return {
        ok: false as const,
        error: "connector_unavailable" as const,
        message: "market unavailable",
      };
    return this.price(readers, intent, market.market, confirmedSize);
  }

  private async capacityOf(
    readers: HlReaders,
    intent: HlOrderIntent,
  ): Promise<(HlOrderCapacity & { readonly marginMode: "cross" | "isolated" }) | null> {
    if (intent.marketType !== "perp") return null;
    // 可开量只供确认卡展示，读不到不挡报价（HL 自己会按保证金拒单）
    try {
      const capacity = await readers.tradeCapacity(intent.account as Address, intent.coin);
      return {
        leverage: capacity.tradingMode.leverage,
        marginMode: capacity.tradingMode.marginMode,
        maxSize: capacity.maxSizeFor(intent.side, intent.limitPx).toFixed(),
      };
    } catch {
      return null;
    }
  }
}

function gateInputOf(
  intent: HlOrderIntent,
  quote: HlOrderQuote,
  strategySource = false,
): HlOrderGateInput {
  // 平仓不受白名单约束：`hl__close_position`，以及策略部署来源的 reduce-only 单
  const closing = intent.closeFraction !== null || (strategySource && intent.reduceOnly);
  return {
    action: intent.action,
    marketType: intent.marketType,
    marketSymbols: closing ? null : marketSymbolsOf(intent.marketType, intent.coin, intent.label),
    orderType: intent.orderType,
    reduceOnly: intent.reduceOnly,
    notionalUsd: quote.notionalUsd,
    ...(strategySource && quote.openingNotionalUsd !== undefined
      ? { openingNotionalUsd: quote.openingNotionalUsd }
      : {}),
    adverseDeviationPct: quote.adverseDeviationPct,
    leverage: quote.leverage,
    driftSinceApprovalPct: null,
  };
}

function outcomeContextOf(
  intent: HlOrderIntent,
  execution: VenueExecution,
  quote: HlOrderQuote,
): OutcomeContext {
  return {
    cloid: execution.clientOrderId,
    quote,
    side: intent.side,
    label: intent.label,
    tif: intent.tif,
    ...(intent.triggerPx !== undefined && intent.triggerKind !== "tp"
      ? { breakout: true as const }
      : {}),
  };
}

function noPosition(label: string): WriteRequestOutcome {
  return writeFailure(
    "no_position",
    `there is no open ${label} position to close, so nothing was proposed.`,
  );
}

function marketUnavailable(): WriteRequestOutcome {
  return writeFailure(
    "connector_unavailable",
    "Hyperliquid market data could not be read, so nothing was proposed. Try again shortly.",
  );
}

/** 委托授权已不在（撤销 / 到期 / 续签在途）：没下单。 */
function tradingOffResult(cloid: string | null, quote: HlOrderQuote | null): HlOrderResult {
  return {
    ok: false,
    error: "delegation_required",
    cloid,
    quote,
    message:
      "Nothing was traded: bot trading is no longer enabled on this network. Ask the user to turn it on again on their phone.",
  };
}

function notSentResult(cloid: string | null, quote: HlOrderQuote | null): HlOrderResult {
  return {
    ok: false,
    error: "internal",
    cloid,
    quote,
    message:
      "Nothing was traded: the order was never sent to Hyperliquid. Suggest placing it again.",
  };
}

function summaryOf(result: HlOrderResult): Readonly<Record<string, unknown>> {
  return result.ok
    ? { ok: true, status: result.status, oid: result.oid, cloid: result.cloid }
    : { ok: false, error: result.error, cloid: result.cloid };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
