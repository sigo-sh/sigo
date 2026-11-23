import type { Address } from "@sigla/shared-kernel/server";

import {
  parseWriteInput,
  writeFailure,
  type GateFactsScope,
  type LedgerEntry,
  type Reprice,
  type WriteProposal,
  type WriteRequestContext,
  type WriteRequestOutcome,
} from "../../../application/write/core/WritePipeline";
import type { VenueWriteApproval } from "../../../application/write/core/writePorts";
import type { WebhookSignalLeg } from "../../../domain/calculators/write/webhookSignalGate";
import type {
  HlOrderGateInput,
  HlWriteGateFacts,
  WriteDenialCode,
} from "../../../domain/calculators/write/writePolicyGate";
import { hlCloidOf, type VenueExecution } from "../../../domain/entities/venueExecution";
import type { DelegateAccount } from "../../../infrastructure/crypto/delegationKeyCustody";
import {
  adverseMovePct,
  quoteHlOrder,
  type HlOrderMarket,
  type HlOrderWire,
} from "../calculators/hlOrderQuote";
import { legIntentOf, totalNotionalOf } from "../calculators/hlOrdersQuote";
import type { HlOrderQuote, HlOrderResult } from "../protocol/hlOrderProtocol";
import {
  HL_PLACE_ORDERS_TOOL,
  type HlOrdersIntent,
  type HlOrdersLeg,
  type HlOrdersQuote,
  type HlOrdersResult,
} from "../protocol/hlOrdersProtocol";
import type { HlReaders } from "../read/hlReaders";
import { HlPlaceOrdersInputSchema } from "../tools/hlPlaceOrders";
import { marketSymbolsOf, readOrderMarket, type HlResolvedMarket } from "./core/hlOrderMarketReads";
import type { HlPlaceOutcome } from "./core/hlOrderPorts";
import { HlWritePipeline, type HlWritePipelineDeps } from "./core/HlWritePipeline";
import { denialMessage } from "./core/writeDenialMessages";
import {
  resultOfReadBack,
  unresolvedResult,
  type OutcomeContext,
  type ReadBackOrder,
} from "./hlOrderOutcome";
import {
  aggregate,
  batchFailure,
  legsOf,
  outcomeContextOf,
  quoteOfLedger,
  requestQuoteOf,
  summaryOf,
  type LegFailure,
} from "./hlOrdersOutcome";

const DEFAULT_READ_BACK_DELAY_MS = 1_000;
/** 按单号回读的读失败重试次数（含首读）。 */
const READ_BACK_ATTEMPTS = 3;

/** 批量下单的报价：逐笔 wire（与意图同序）+ 展示快照。 */
interface OrdersPriced {
  readonly quote: HlOrdersQuote;
  readonly wires: readonly HlOrderWire[];
}

export interface HlOrdersPipelineDeps extends HlWritePipelineDeps {
  /** 一批至多几笔：KV `computer.placeOrdersMax`（缺省 10，docs/bot/computer.md §10），每次现读。 */
  readonly maxOrders: () => Promise<number>;
}

/**
 * `hl__place_orders` 的写服务（SIGLA-2209，ADR-0260 §3）：一批 2–10 笔 = 一个 `WriteIntent`、一张审批，走同一套六段骨架
 *（`HlWritePipeline`）与同一条签名车道。
 *
 * - 闸：每笔照单笔维度判、当日累计按合计、action 预算按笔数，整批取最严（策略闸 `orders` 分支）。批准时整批重报 + 重跑闸，任一笔不过整批
 *   `failed`、一笔不发。
 * - 执行：一个 HL `order` action（grouping `na`），builder code 由执行网关注入；每笔 cloid = approvalId + 序号派生，执行账本每笔
 *   一行（用量照旧按行算）。
 * - 回执逐笔：挂上 / 成交 / 被拒 + 原因 / 未知（按单号回读也查不到）——各笔独立成交，可能部分成功。整个 action 被 HL 拒时只回
 *   1 条 `statuses`（SIGLA-2194），按「整批被拒」逐笔落同一原因。
 */
export class HlOrdersPipeline extends HlWritePipeline<
  HlOrdersIntent,
  OrdersPriced,
  HlOrdersResult,
  HlPlaceOutcome
> {
  private readonly maxOrders: () => Promise<number>;

  constructor(deps: HlOrdersPipelineDeps) {
    super(deps);
    this.maxOrders = deps.maxOrders;
  }

  async request(input: unknown, context: WriteRequestContext): Promise<WriteRequestOutcome> {
    const parsed = parseWriteInput(HlPlaceOrdersInputSchema, input, "the batch");
    if (!parsed.ok) return parsed.failure;
    const { orders } = parsed.data;
    const max = await this.maxOrders();
    if (orders.length > max)
      return writeFailure(
        "invalid_input",
        `a batch takes 2 to ${max} orders, got ${orders.length}; split it or place fewer orders.`,
      );
    const marketType = orders[0]!.marketType;
    return this.requestWith(context, async ({ network }) => {
      const readers = await this.deps.readers(network).catch(() => null);
      if (readers === null) return marketUnavailable();
      const markets = await readMarkets(
        readers,
        marketType,
        orders.map((order) => order.coin),
      ).catch(() => "unavailable" as const);
      if (markets === "unavailable") return marketUnavailable();
      const missing = markets.findIndex((market) => market === null);
      if (missing >= 0)
        return writeFailure(
          "unknown_instrument",
          `order ${missing + 1}: ${orders[missing]!.coin} is not a ${marketType === "perp" ? "Hyperliquid main-DEX perp" : "Hyperliquid USDC spot"} market`,
        );
      const intent: HlOrdersIntent = {
        venue: "hl",
        network,
        account: context.owner.toLowerCase(),
        action: "order",
        marketType,
        orders: orders.map((order, index): HlOrdersLeg => ({
          coin: markets[index]!.market.coin,
          label: markets[index]!.label,
          side: order.side,
          size: order.size ?? null,
          notionalUsd: order.notionalUsd ?? null,
          orderType: order.orderType,
          limitPx: order.limitPx ?? null,
          tif: order.orderType === "market" ? "Ioc" : (order.tif ?? "Gtc"),
          reduceOnly: order.reduceOnly ?? false,
        })),
      };
      const priced = await this.price(
        readers,
        intent,
        markets.map((market) => market!.market),
      ).catch(() => null);
      if (priced === null) return marketUnavailable();
      if (!priced.ok) return writeFailure(priced.error, priced.message);
      return {
        action: HL_PLACE_ORDERS_TOOL,
        intent,
        priced: { quote: priced.quote, wires: priced.wires },
      } satisfies WriteProposal<HlOrdersIntent, OrdersPriced>;
    });
  }

  /** 每笔照单笔维度、合计按整批（策略闸 `orders` 分支）；批准后再逐笔量 mark 相对确认卡那一刻的不利漂移。 */
  protected gateFactsOf(
    intent: HlOrdersIntent,
    priced: OrdersPriced,
    scope: GateFactsScope,
  ): HlWriteGateFacts {
    const preview = scope.approval?.preview as HlOrdersQuote | null | undefined;
    return {
      kind: "orders",
      orders: intent.orders.map((leg, index): HlOrderGateInput => {
        const quote = priced.quote.orders[index]!;
        const seen = preview?.orders[index];
        return {
          action: "order",
          marketType: intent.marketType,
          marketSymbols: marketSymbolsOf(intent.marketType, leg.coin, leg.label),
          orderType: leg.orderType,
          reduceOnly: leg.reduceOnly,
          notionalUsd: quote.notionalUsd,
          adverseDeviationPct: quote.adverseDeviationPct,
          leverage: quote.leverage,
          driftSinceApprovalPct:
            seen === undefined ? null : adverseMovePct(leg.side, seen.markPx, quote.markPx),
        };
      }),
    };
  }

  /** webhook 交易闸（ADR-0305 §6）：这次写的各笔。 */
  protected override webhookLegsOf(
    intent: HlOrdersIntent,
    priced: OrdersPriced,
  ): readonly WebhookSignalLeg[] {
    return intent.orders.map((leg, index) => ({
      symbols: marketSymbolsOf(intent.marketType, leg.coin, leg.label),
      direction: leg.side,
      reduceOnly: leg.reduceOnly,
      markPx: priced.quote.orders[index]?.markPx ?? null,
    }));
  }

  protected previewOf(priced: OrdersPriced): unknown {
    return priced.quote;
  }

  protected quotedDetail(priced: OrdersPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected denialText(code: WriteDenialCode, _priced: OrdersPriced | null): string {
    return `${denialMessage(code, null)} The whole batch was not proposed; nothing was placed.`;
  }

  protected override denyDetail(intent: HlOrdersIntent): Readonly<Record<string, unknown>> {
    return { coins: intent.orders.map((leg) => leg.coin) };
  }

  /** 批准时整批现价重报：任一笔不成立 / 读不到行情 → 整批不发。 */
  protected async reprice(
    _approval: VenueWriteApproval,
    intent: HlOrdersIntent,
  ): Promise<Reprice<OrdersPriced, HlOrdersResult>> {
    const readers = await this.deps.readers(intent.network).catch(() => null);
    const repriced =
      readers === null
        ? null
        : await readMarkets(
            readers,
            intent.marketType,
            intent.orders.map((leg) => leg.coin),
          )
            .then((markets) =>
              markets.some((market) => market === null)
                ? null
                : this.price(
                    readers,
                    intent,
                    markets.map((market) => market!.market),
                  ),
            )
            .catch(() => null);
    if (readers !== null && repriced !== null && repriced.ok)
      return { ok: true, priced: { quote: repriced.quote, wires: repriced.wires } };
    const result: HlOrdersResult =
      repriced !== null && !repriced.ok && repriced.error === "invalid_input"
        ? batchFailure(
            "invalid_input",
            null,
            `Nothing was traded: at the current price the batch is no longer valid (${repriced.message}).`,
          )
        : batchFailure(
            "connector_unavailable",
            null,
            "Nothing was traded: Hyperliquid market data could not be read when the user approved. Suggest placing the batch again.",
          );
    return { ok: false, error: result.ok ? "" : result.error, result };
  }

  protected requotedDetail(priced: OrdersPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected deniedResult(code: WriteDenialCode, priced: OrdersPriced): HlOrdersResult {
    return batchFailure(
      code,
      priced.quote,
      `Nothing was traded: ${denialMessage(code, null)} The whole batch was not sent.`,
    );
  }

  /** 不能借报价到发单之间的价差溜过自动档额度（ADR-0218 §2）。 */
  protected outOfPolicyResult(priced: OrdersPriced): HlOrdersResult {
    return batchFailure(
      "price_moved",
      priced.quote,
      "Nothing was traded: the prices moved and the batch no longer fits the user's automatic trading limits. Place it again; it will ask the user to confirm.",
    );
  }

  /** 账本按笔登记（`ledgerEntriesOf`）；这一份只是整批的样子，不进账本。 */
  protected executionRequest(priced: OrdersPriced): unknown {
    return { wires: priced.wires, quote: priced.quote };
  }

  /** 每笔一行：单号 = approvalId + 序号派生，`request` 同单笔下单（`{ wire, quote }`，用量按行计 1 个 action + 该笔 notional）。 */
  protected override async ledgerEntriesOf(
    priced: OrdersPriced,
    approval: VenueWriteApproval,
  ): Promise<readonly LedgerEntry[]> {
    return Promise.all(
      priced.wires.map(async (wire, index) => ({
        clientOrderId: await hlCloidOf(approval.id, index),
        request: { wire, quote: priced.quote.orders[index]! },
      })),
    );
  }

  /** 整批结论落到某一行：有逐笔结论用它那一笔的，否则按整批原因记一笔失败。 */
  protected override ledgerOutcomeOf(result: HlOrdersResult, execution: VenueExecution): unknown {
    const leg = result.orders?.[execution.leg];
    if (leg !== undefined) return leg;
    return {
      ok: false,
      error: result.ok ? "internal" : result.error,
      cloid: execution.clientOrderId,
      quote: requestQuoteOf(execution),
      message: result.message,
    } satisfies LegFailure;
  }

  protected override settledResult(
    _approval: VenueWriteApproval,
    ledger: readonly VenueExecution[],
  ): HlOrdersResult {
    return aggregate(
      ledger.map((row) => row.outcome as HlOrderResult),
      quoteOfLedger(ledger),
    );
  }

  protected submittedDetail(
    _priced: OrdersPriced,
    execution: VenueExecution,
  ): Readonly<Record<string, unknown>> {
    return { cloid: execution.clientOrderId };
  }

  protected dispatch(
    account: DelegateAccount,
    intent: HlOrdersIntent,
    priced: OrdersPriced,
    _execution: VenueExecution,
    ledger: readonly VenueExecution[],
  ): Promise<HlPlaceOutcome> {
    return this.deps.gateway.placeOrders({
      account,
      network: intent.network,
      orders: priced.wires.map((wire, index) => ({
        asset: wire.asset,
        leg: wire.legs[0]!,
        cloid: ledger[index]!.clientOrderId as `0x${string}`,
      })),
      nonce: this.deps.lane.nextNonce(),
    });
  }

  /** 逐笔回执映射；读不出结论的笔按单号回读（不重发）。 */
  protected async conclude(
    intent: HlOrdersIntent,
    priced: OrdersPriced,
    _execution: VenueExecution,
    outcome: HlPlaceOutcome,
    _submittedAtMs: number,
    approval: VenueWriteApproval,
    ledger: readonly VenueExecution[],
  ): Promise<HlOrdersResult> {
    const contexts = ledger.map((row) =>
      outcomeContextOf(intent, row, priced.quote.orders[row.leg]!),
    );
    const legs = legsOf(outcome, contexts);
    if (legs.some((leg) => leg === null))
      await (this.deps.sleep ?? defaultSleep)(
        this.deps.readBackDelayMs ?? DEFAULT_READ_BACK_DELAY_MS,
      );
    const results: HlOrderResult[] = [];
    for (const [index, row] of ledger.entries()) {
      const leg = legs[index] ?? null;
      results.push(
        leg === null ? await this.readBack(intent, row, contexts[index]!) : this.settle(row, leg),
      );
    }
    const result = aggregate(results, priced.quote);
    this.record(approval.botId, approval.id, "settled", summaryOf(result));
    return result;
  }

  /** 驱逐时已 `submitted`：已结案的笔原样用，其余按 cloid 回读（查不到落 unresolved）。 */
  protected async recoverSubmitted(
    _approval: VenueWriteApproval,
    intent: HlOrdersIntent,
    _execution: VenueExecution,
    ledger: readonly VenueExecution[],
  ): Promise<HlOrdersResult> {
    const results: HlOrderResult[] = [];
    for (const row of ledger)
      results.push(
        row.status === "settled" || row.status === "unresolved"
          ? (row.outcome as HlOrderResult)
          : await this.readBack(intent, row, outcomeContextOf(intent, row, requestQuoteOf(row))),
      );
    return aggregate(results, quoteOfLedger(ledger));
  }

  protected override recoveredDetail(result: HlOrdersResult): Readonly<Record<string, unknown>> {
    return { outcome: summaryOf(result) };
  }

  protected tradingOffResult(
    priced: OrdersPriced | null,
    _execution: VenueExecution | null,
  ): HlOrdersResult {
    return batchFailure(
      "delegation_required",
      priced?.quote ?? null,
      "Nothing was traded: bot trading is no longer enabled on this network. Ask the user to turn it on again on their phone.",
    );
  }

  protected notSentResult(
    approval: VenueWriteApproval,
    _execution: VenueExecution | null,
  ): HlOrdersResult {
    return batchFailure(
      "internal",
      approval.preview as HlOrdersQuote | null,
      "Nothing was traded: the batch was never sent to Hyperliquid. Suggest placing it again.",
    );
  }

  private settle(row: VenueExecution, result: HlOrderResult): HlOrderResult {
    this.deps.executions.advance(row, "settle", result);
    return result;
  }

  /** 按 cloid 回读一笔并结案（settled / unresolved）。 */
  private async readBack(
    intent: HlOrdersIntent,
    row: VenueExecution,
    context: OutcomeContext,
  ): Promise<HlOrderResult> {
    // 读失败（限流 / 断连）隔一拍再读，至多 READ_BACK_ATTEMPTS 次；读到「查无此单」不再重试
    let order: ReadBackOrder | null | "failed" = "failed";
    for (let attempt = 0; attempt < READ_BACK_ATTEMPTS && order === "failed"; attempt += 1) {
      if (attempt > 0)
        await (this.deps.sleep ?? defaultSleep)(
          this.deps.readBackDelayMs ?? DEFAULT_READ_BACK_DELAY_MS,
        );
      order = await this.readOrder(intent, row.clientOrderId).catch(() => "failed" as const);
    }
    const result = order === "failed" ? null : resultOfReadBack(order, context);
    if (result !== null) return this.settle(row, result);
    const unresolved = unresolvedResult(context);
    this.deps.executions.advance(row, "unresolve", unresolved);
    this.record(row.botId, row.approvalId, "unresolved", { cloid: row.clientOrderId });
    return unresolved;
  }

  private async readOrder(
    intent: HlOrdersIntent,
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

  /** 逐笔报价（perp 附可开量，读不到不挡）；任一笔不成立即整批不成立，原因带笔号。 */
  private async price(
    readers: HlReaders,
    intent: HlOrdersIntent,
    markets: readonly HlOrderMarket[],
  ): Promise<
    | { readonly ok: true; readonly quote: HlOrdersQuote; readonly wires: HlOrderWire[] }
    | {
        readonly ok: false;
        readonly error: "invalid_input" | "connector_unavailable";
        readonly message: string;
      }
  > {
    const asOf = this.deps.now().toISOString();
    const quotes: HlOrderQuote[] = [];
    const wires: HlOrderWire[] = [];
    for (const [index, market] of markets.entries()) {
      const leg = legIntentOf(intent, index);
      const capacity =
        intent.marketType === "perp"
          ? await readers
              .tradeCapacity(intent.account as Address, leg.coin)
              .then((read) => ({
                leverage: read.tradingMode.leverage,
                maxSize: read.maxSizeFor(leg.side, leg.limitPx).toFixed(),
              }))
              .catch(() => null)
          : null;
      const quoted = quoteHlOrder(leg, market, capacity, asOf);
      if (!quoted.ok)
        return { ok: false, error: quoted.error, message: `order ${index + 1}: ${quoted.message}` };
      quotes.push(quoted.quote);
      wires.push(quoted.wire);
    }
    return {
      ok: true,
      quote: { asOf, orders: quotes, totalNotionalUsd: totalNotionalOf(quotes) },
      wires,
    };
  }
}

/** 逐笔解析市场（同一个币只读一次市场表——读层自带缓存）；没有该市场的笔为 null。 */
async function readMarkets(
  readers: HlReaders,
  marketType: HlOrdersIntent["marketType"],
  coins: readonly string[],
): Promise<(HlResolvedMarket | null)[]> {
  const markets: (HlResolvedMarket | null)[] = [];
  for (const coin of coins) markets.push(await readOrderMarket(readers, marketType, coin));
  return markets;
}

function marketUnavailable(): WriteRequestOutcome {
  return writeFailure(
    "connector_unavailable",
    "Hyperliquid market data could not be read, so nothing was proposed. Try again shortly.",
  );
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
