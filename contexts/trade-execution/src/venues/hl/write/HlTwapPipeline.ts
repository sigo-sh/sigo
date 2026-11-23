import type { Address } from "@sigla/shared-kernel/server";

import {
  parseWriteInput,
  writeFailure,
  type Reprice,
  type WriteRequestContext,
  type WriteRequestOutcome,
} from "../../../application/write/core/WritePipeline";
import type { VenueWriteApproval } from "../../../application/write/core/writePorts";
import type { WebhookSignalLeg } from "../../../domain/calculators/write/webhookSignalGate";
import {
  TWAP_MIN_NOTIONAL_USD,
  type HlWriteGateFacts,
  type WriteDenialCode,
} from "../../../domain/calculators/write/writePolicyGate";
import type { VenueExecution } from "../../../domain/entities/venueExecution";
import type { DelegateAccount } from "../../../infrastructure/crypto/delegationKeyCustody";
import {
  placedTwapIdOf,
  quoteHlTwap,
  spotAvailable,
  spotTwapShortfall,
  type HlTwapWire,
} from "../calculators/hlTwap";
import {
  HL_PLACE_TWAP_TOOL,
  type HlTwapErrorCode,
  type HlTwapIntent,
  type HlTwapQuote,
  type HlTwapResult,
} from "../protocol/hlTwapProtocol";
import type { HlReaders } from "../read/hlReaders";
import { HlPlaceTwapInputSchema } from "../tools/hlPlaceTwap";
import { marketSymbolsOf, readOrderMarket, type HlResolvedMarket } from "./core/hlOrderMarketReads";
import type { HlTwapOutcome } from "./core/hlOrderPorts";
import { HlWritePipeline } from "./core/HlWritePipeline";
import { denialMessage } from "./core/writeDenialMessages";
import { rejectionOf } from "./core/writeRejection";

/** 执行账本里 TWAP 的 `request`：总额按提交时 mark 一次计入当日累计（spec §6.2），wire 留给驱逐后回读匹配。 */
interface HlTwapExecutionRequest {
  readonly kind: "twap";
  readonly actions: 1;
  readonly notionalUsd: string;
  readonly quote: HlTwapQuote;
  readonly wire: HlTwapWire;
}

/** TWAP 的报价：现读 mark 换出的 wire + 展示快照。 */
interface TwapPriced {
  readonly quote: HlTwapQuote;
  readonly wire: HlTwapWire;
}

type PriceResult =
  | { readonly ok: true; readonly priced: TwapPriced }
  | {
      readonly ok: false;
      readonly error: "invalid_input" | "connector_unavailable" | "insufficient_balance";
      readonly message: string;
    };

/**
 * `hl__place_twap` 的写服务（SIGLA-1838，ADR-0218 §1 单入口六段，共用（hl, 网络）签名车道）：
 *
 * 1. `request`：入参 → 解析市场（perp 主 DEX / USDC spot）→ 按 mark 报价（总量、总额、子单估算）→ spot 查余额（HL 下单时不查，实测）
 *    → 策略闸（底线、白名单、日亏 / 杠杆上限只拦开仓、$100 下限、总额计入单笔 / 当日累计 / Routine 预算）→ 闸内自动执行 / 建审批。
 * 2. `execute`：批准时按现 mark 重报（总额以这一刻为准）+ 重跑闸 → 执行账本登记 → 车道里签一个 `twapOrder` → `twapId`。
 * 3. `recover`：协议无 cloid，驱逐后按 `twapHistory` 里同币 / 同方向 / 同量 / 同分钟、提交后起跑的那条回读，永不重发。
 *
 * kill switch 不碰链（ADR-0218 §2）：已在跑的 TWAP 照常执行到结束 / 被撤，与挂着的限价单一样。
 */
export class HlTwapPipeline extends HlWritePipeline<
  HlTwapIntent,
  TwapPriced,
  HlTwapResult,
  HlTwapOutcome
> {
  async request(input: unknown, context: WriteRequestContext): Promise<WriteRequestOutcome> {
    const parsed = parseWriteInput(HlPlaceTwapInputSchema, input, "the TWAP");
    if (!parsed.ok) return parsed.failure;
    const twap = parsed.data;
    return this.requestWith(context, async ({ network }) => {
      const readers = await this.deps.readers(network).catch(() => null);
      const resolved =
        readers === null
          ? ("unavailable" as const)
          : await readOrderMarket(readers, twap.marketType, twap.coin).catch(
              () => "unavailable" as const,
            );
      if (readers === null || resolved === "unavailable") return venueUnavailable();
      if (resolved === null)
        return writeFailure(
          "unknown_instrument",
          `${twap.coin} is not a ${twap.marketType === "perp" ? "Hyperliquid main-DEX perp" : "Hyperliquid USDC spot"} market`,
        );
      const intent: HlTwapIntent = {
        venue: "hl",
        network,
        account: context.owner.toLowerCase(),
        action: "twap",
        marketType: twap.marketType,
        coin: resolved.market.coin,
        asset: resolved.market.assetId,
        label: resolved.label,
        side: twap.side,
        size: twap.size ?? null,
        notionalUsd: twap.notionalUsd ?? null,
        minutes: twap.minutes,
        randomize: twap.randomize ?? false,
        reduceOnly: twap.reduceOnly ?? false,
      };
      const priced = await this.price(readers, intent, resolved).catch(() => null);
      if (priced === null) return venueUnavailable();
      if (!priced.ok) return writeFailure(priced.error, `${priced.message}; nothing was proposed.`);
      return { action: HL_PLACE_TWAP_TOOL, intent, priced: priced.priced };
    });
  }

  protected gateFactsOf(intent: HlTwapIntent, priced: TwapPriced): HlWriteGateFacts {
    return {
      kind: "twap",
      twap: {
        marketType: intent.marketType,
        marketSymbols: marketSymbolsOf(intent.marketType, intent.coin, intent.label),
        reduceOnly: intent.reduceOnly,
        notionalUsd: priced.quote.notionalUsd,
        leverage: priced.quote.leverage,
      },
    };
  }

  /** webhook 交易闸（ADR-0305 §6）：这次写的各笔。 */
  protected override webhookLegsOf(
    intent: HlTwapIntent,
    priced: TwapPriced,
  ): readonly WebhookSignalLeg[] {
    return [
      {
        symbols: marketSymbolsOf(intent.marketType, intent.coin, intent.label),
        direction: intent.side,
        reduceOnly: intent.reduceOnly,
        markPx: priced.quote.markPx,
      },
    ];
  }

  protected previewOf(priced: TwapPriced): unknown {
    return priced.quote;
  }

  protected quotedDetail(priced: TwapPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected denialText(code: WriteDenialCode, priced: TwapPriced | null): string {
    if (code === "below_min_notional")
      return `the TWAP total${priced === null ? "" : ` $${priced.quote.notionalUsd}`} is below Hyperliquid's $${TWAP_MIN_NOTIONAL_USD} TWAP minimum (also for reduce-only).`;
    if (code === "leverage_above_limit")
      return `the market's leverage${priced?.quote.leverage == null ? "" : ` ${String(priced.quote.leverage)}x`} is above the user's bot trading limit.`;
    return denialMessage(code, null);
  }

  protected override denyDetail(intent: HlTwapIntent): Readonly<Record<string, unknown>> {
    return { coin: intent.coin };
  }

  /** 批准时按现 mark 重报（总额以这一刻为准，spec §6.2），spot 再查一次余额。 */
  protected async reprice(
    _approval: VenueWriteApproval,
    intent: HlTwapIntent,
  ): Promise<Reprice<TwapPriced, HlTwapResult>> {
    const readers = await this.deps.readers(intent.network).catch(() => null);
    const resolved =
      readers === null
        ? null
        : await readOrderMarket(readers, intent.marketType, intent.coin).catch(() => null);
    const priced =
      readers === null || resolved === null
        ? null
        : await this.price(readers, intent, resolved).catch(() => null);
    if (priced !== null && priced.ok) return { ok: true, priced: priced.priced };
    const result =
      priced === null
        ? failedResult(
            "connector_unavailable",
            "Hyperliquid market data could not be read when the user approved. Suggest trying again.",
          )
        : failedResult(priced.error, `at the current price ${priced.message}.`);
    return { ok: false, error: result.error, result };
  }

  protected requotedDetail(priced: TwapPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected deniedResult(code: WriteDenialCode, priced: TwapPriced): HlTwapResult {
    return { ...failedResult(code, this.denialText(code, priced)), quote: priced.quote };
  }

  protected outOfPolicyResult(priced: TwapPriced): HlTwapResult {
    return {
      ...failedResult(
        "price_moved",
        "the price moved and the TWAP total no longer fits the user's automatic trading limits. Ask again; it will ask the user to confirm.",
      ),
      quote: priced.quote,
    };
  }

  protected executionRequest(priced: TwapPriced): HlTwapExecutionRequest {
    return {
      kind: "twap",
      actions: 1,
      notionalUsd: priced.quote.notionalUsd,
      quote: priced.quote,
      wire: priced.wire,
    };
  }

  protected submittedDetail(priced: TwapPriced): Readonly<Record<string, unknown>> {
    return { notionalUsd: priced.quote.notionalUsd, minutes: priced.wire.minutes };
  }

  protected dispatch(
    account: DelegateAccount,
    intent: HlTwapIntent,
    priced: TwapPriced,
  ): Promise<HlTwapOutcome> {
    return this.deps.gateway.placeTwap({
      account,
      network: intent.network,
      wire: priced.wire,
      nonce: this.deps.lane.nextNonce(),
    });
  }

  protected conclude(
    intent: HlTwapIntent,
    priced: TwapPriced,
    execution: VenueExecution,
    dispatched: HlTwapOutcome,
    submittedAtMs: number,
  ): Promise<HlTwapResult> {
    return this.concludeTwap(
      intent,
      priced.quote,
      priced.wire,
      execution,
      dispatched,
      submittedAtMs,
    );
  }

  /** 驱逐后 `submitted`：按 `twapHistory` 回读（无回执），永不重发。 */
  protected recoverSubmitted(
    _approval: VenueWriteApproval,
    intent: HlTwapIntent,
    execution: VenueExecution,
  ): Promise<HlTwapResult> {
    const request = execution.request as HlTwapExecutionRequest;
    return this.concludeTwap(
      intent,
      request.quote,
      request.wire,
      execution,
      { kind: "unknown" },
      Date.parse(execution.submittedAt ?? execution.updatedAt),
    );
  }

  protected tradingOffResult(priced: TwapPriced | null): HlTwapResult {
    return {
      ...failedResult(
        "delegation_required",
        "bot trading is no longer enabled on this network. Ask the user to turn it on again on their phone.",
      ),
      quote: priced?.quote ?? null,
    };
  }

  protected notSentResult(): HlTwapResult {
    return notSentResult();
  }

  private async concludeTwap(
    intent: HlTwapIntent,
    quote: HlTwapQuote,
    wire: HlTwapWire,
    execution: VenueExecution,
    outcome: HlTwapOutcome,
    submittedAtMs: number,
  ): Promise<HlTwapResult> {
    let result: HlTwapResult;
    let unresolved = false;
    switch (outcome.kind) {
      case "running":
        result = runningResult(intent, quote, outcome.twapId);
        break;
      case "not_sent":
        result = notSentResult();
        break;
      case "rejected":
        result = { ...rejectedResult(outcome.message), quote };
        break;
      case "unknown": {
        const twapId = await this.readBack(intent, wire, submittedAtMs);
        if (twapId !== null) result = runningResult(intent, quote, twapId);
        else {
          unresolved = true;
          result = {
            ok: false,
            error: "submission_unresolved",
            quote,
            message:
              "The TWAP was sent but its outcome could not be confirmed, and it was not retried. Ask the user to check their TWAPs (hl__get_orders) before starting another.",
          };
        }
        break;
      }
    }
    this.deps.executions.advance(execution, unresolved ? "unresolve" : "settle", result);
    this.record(execution.botId, execution.approvalId, unresolved ? "unresolved" : "settled", {
      ok: result.ok,
      ...(result.ok ? { twapId: result.twapId } : { error: result.error }),
    });
    return result;
  }

  /** 按 `twapHistory` 找这次起跑的那条（perp / spot 各自的读）；读不到 → null。 */
  private async readBack(
    intent: HlTwapIntent,
    wire: HlTwapWire,
    submittedAtMs: number,
  ): Promise<number | null> {
    const readers = await this.deps.readers(intent.network).catch(() => null);
    if (readers === null) return null;
    const user = intent.account as Address;
    const history = await Promise.resolve(
      intent.marketType === "perp" ? readers.perpTwapHistory(user) : readers.spotTwapHistory(user),
    ).catch(() => null);
    return history === null ? null : placedTwapIdOf(history, intent.coin, wire, submittedAtMs);
  }

  /** 报价（建意图 / 批准时共用）：perp 带当前杠杆（读不到 = null，杠杆上限不拦），spot 查余额。 */
  private async price(
    readers: HlReaders,
    intent: HlTwapIntent,
    resolved: HlResolvedMarket,
  ): Promise<PriceResult> {
    const user = intent.account as Address;
    const leverage =
      intent.marketType === "perp"
        ? await readers
            .tradeCapacity(user, intent.coin)
            .then((capacity) => capacity.tradingMode.leverage)
            .catch(() => null)
        : null;
    const quoted = quoteHlTwap(intent, resolved.market, leverage, this.deps.now().toISOString());
    if (!quoted.ok) return quoted;
    if (resolved.spot !== null) {
      const { balances } = await readers.spotAccount(user);
      const available = (token: number) => {
        const balance = balances.find((item) => item.token === token);
        return balance === undefined ? "0" : spotAvailable(balance.total, balance.hold);
      };
      const shortfall = spotTwapShortfall(
        intent.side,
        quoted.quote,
        {
          baseAvailable: available(resolved.spot.baseToken),
          quoteAvailable: available(resolved.spot.quoteToken),
        },
        intent.label.split("/")[0] ?? intent.coin,
      );
      if (shortfall !== null)
        return { ok: false, error: "insufficient_balance", message: shortfall };
    }
    return { ok: true, priced: { quote: quoted.quote, wire: quoted.wire } };
  }
}

function runningResult(intent: HlTwapIntent, quote: HlTwapQuote, twapId: number): HlTwapResult {
  return {
    ok: true,
    status: "running",
    twapId,
    quote,
    message: `TWAP ${String(twapId)} started: ${intent.side} ${quote.size} ${intent.label} (about $${quote.notionalUsd}) over ${String(intent.minutes)} min. It keeps running until done or cancelled with hl__cancel_orders (twapId ${String(twapId)}).`,
  };
}

/** HL 拒单原句 → 码：TWAP 下限 / reduce-only 方向（实测原句）走专门码，其余按共用分类。 */
function rejectedResult(message: string): Extract<HlTwapResult, { ok: false }> {
  if (/^TWAP order value too small\./i.test(message))
    return failedResult("below_min_notional", `Hyperliquid rejected it: "${message}"`);
  if (/^Reduce-only TWAP order would increase position/i.test(message))
    return failedResult(
      "reduce_only_would_increase",
      `Hyperliquid rejected it: there is no position this reduce-only TWAP could reduce ("${message}").`,
    );
  const { error, text } = rejectionOf(message);
  return failedResult(error, `Hyperliquid rejected it: ${text}`);
}

function venueUnavailable(): WriteRequestOutcome {
  return writeFailure(
    "connector_unavailable",
    "Hyperliquid market data could not be read, so nothing was proposed. Try again shortly.",
  );
}

function failedResult(
  error: HlTwapErrorCode,
  message: string,
): Extract<HlTwapResult, { ok: false }> {
  return { ok: false, error, quote: null, message: `No TWAP was started: ${message}` };
}

function notSentResult(): HlTwapResult {
  return failedResult("internal", "it was never sent to Hyperliquid. Suggest trying again.");
}
