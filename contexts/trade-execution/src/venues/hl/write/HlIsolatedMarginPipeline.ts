import { toUsd } from "@sigla/agent-tooling";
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
import type {
  HlWriteGateFacts,
  WriteDenialCode,
} from "../../../domain/calculators/write/writePolicyGate";
import type { VenueExecution } from "../../../domain/entities/venueExecution";
import type { DelegateAccount } from "../../../infrastructure/crypto/delegationKeyCustody";
import {
  liquidationPxOf,
  marginApplied,
  quoteIsolatedMargin,
  type MarginMarket,
  type MarginPosition,
} from "../calculators/hlPositionSettings";
import {
  HL_ADJUST_ISOLATED_MARGIN_TOOL,
  type HlIsolatedMarginIntent,
  type HlIsolatedMarginQuote,
  type HlIsolatedMarginResult,
  type HlPositionSettingsErrorCode,
} from "../protocol/hlPositionSettingsProtocol";
import { resolveCoin } from "../read/hlPerpMappers";
import type { HlReaders } from "../read/hlReaders";
import { HlAdjustIsolatedMarginInputSchema } from "../tools/hlAdjustIsolatedMargin";
import type { HlDefaultOutcome } from "./core/hlOrderPorts";
import { HlWritePipeline } from "./core/HlWritePipeline";
import { denialMessage } from "./core/writeDenialMessages";
import { rejectionOf } from "./core/writeRejection";

/** 执行账本里保证金调整的 `request`（不产生 notional）；`rawBefore` 留给结果未知时按 `rawUsd` 回读判生效（实测）。 */
interface HlIsolatedMarginExecutionRequest {
  readonly kind: "isolated_margin";
  readonly actions: 1;
  readonly quote: HlIsolatedMarginQuote;
  readonly ntli: string;
  readonly rawBefore: string | null;
}

interface MarginPriced {
  readonly quote: HlIsolatedMarginQuote;
  readonly ntli: string;
  readonly rawBefore: string | null;
}

/** 该币的下单元数据 + 仓位快照；没有这个市场 → `unknown_instrument`。 */
async function readMarginState(
  readers: HlReaders,
  owner: Address,
  requested: string,
): Promise<
  | "unknown_instrument"
  | {
      readonly coin: string;
      readonly market: MarginMarket;
      readonly position: MarginPosition | null;
    }
> {
  const markets = await readers.perpOrderMarkets();
  const coin = resolveCoin(markets, requested);
  const market = coin === null ? undefined : markets.get(coin);
  if (coin === null || market === undefined || market.isDelisted) return "unknown_instrument";
  const { summary } = await readers.mainDexAccount(owner);
  const found = summary.findPosition(coin);
  return {
    coin,
    market: { assetId: market.assetIndex, markPx: market.markPx, maxLeverage: market.maxLeverage },
    position:
      found === undefined || found.isFlat
        ? null
        : {
            side: found.isLong ? "long" : "short",
            absSize: found.absSize.toFixed(),
            marginMode: found.marginMode,
            marginUsed: found.marginUsed.toFixed(),
            liquidationPx: found.liquidationPrice?.toFixed() ?? null,
            rawUsd: found.isolatedRawUsd?.toFixed() ?? null,
          },
  };
}

/**
 * `hl__adjust_isolated_margin` 的写服务（SIGLA-1838，ADR-0218 §1 单入口六段，共用（hl, 网络）签名车道）：
 *
 * 1. `request`：入参 → 读该币仓位（没有 / 是全仓即拒）→ 报价（金额 / 目标杠杆换算出的金额、前后保证金 / 强平价 / 强平距离；减到 HL
 *    地板以下即拒）→ 策略闸（底线；减保证金后强平距离低于平台下限 → 闸内自动档转人审）→ 闸内自动执行 / 建审批。
 * 2. `execute`：批准时按现 mark / 仓位重报（目标杠杆的金额此刻重算）+ 重跑闸 → 执行账本登记 → 车道里签一个 `updateIsolatedMargin`
 *    → 回读新保证金 / 强平价。
 * 3. `recover`：驱逐后按 `rawUsd` 是否变了这次的金额回读收口，永不重发。
 */
export class HlIsolatedMarginPipeline extends HlWritePipeline<
  HlIsolatedMarginIntent,
  MarginPriced,
  HlIsolatedMarginResult,
  HlDefaultOutcome
> {
  async request(input: unknown, context: WriteRequestContext): Promise<WriteRequestOutcome> {
    const parsed = parseWriteInput(HlAdjustIsolatedMarginInputSchema, input, "the request");
    if (!parsed.ok) return parsed.failure;
    return this.requestWith(context, async ({ network }) => {
      const readers = await this.deps.readers(network).catch(() => null);
      const state =
        readers === null
          ? null
          : await readMarginState(readers, context.owner, parsed.data.coin).catch(() => null);
      if (state === null) return venueUnavailable();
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
      const intent: HlIsolatedMarginIntent = {
        venue: "hl",
        network,
        account: context.owner.toLowerCase(),
        action: "isolated_margin",
        coin: state.coin,
        asset: state.market.assetId,
        label: state.coin,
        positionSide: state.position.side,
        amountUsd: parsed.data.amountUsd ?? null,
        targetLeverage: parsed.data.targetLeverage ?? null,
      };
      const quoted = quoteIsolatedMargin(
        intent,
        state.market,
        state.position,
        this.deps.now().toISOString(),
      );
      if (!quoted.ok) return writeFailure(quoted.error, `${quoted.message}; nothing was proposed.`);
      return {
        action: HL_ADJUST_ISOLATED_MARGIN_TOOL,
        intent,
        priced: { quote: quoted.quote, ntli: quoted.ntli, rawBefore: state.position.rawUsd },
      };
    });
  }

  protected gateFactsOf(_intent: HlIsolatedMarginIntent, priced: MarginPriced): HlWriteGateFacts {
    return {
      kind: "isolated_margin",
      margin: {
        removing: priced.quote.amountUsd.startsWith("-"),
        newLiquidationDistancePct: priced.quote.newLiquidationDistancePct,
      },
    };
  }

  /** webhook 交易闸（ADR-0305 §6）：这次写的各笔。 */
  protected override webhookLegsOf(
    intent: HlIsolatedMarginIntent,
    priced: MarginPriced,
  ): readonly WebhookSignalLeg[] {
    // 调逐仓保证金没有方向、不是只减仓：webhook 下恒转人审
    return [
      { symbols: [intent.coin], direction: null, reduceOnly: false, markPx: priced.quote.markPx },
    ];
  }

  protected previewOf(priced: MarginPriced): unknown {
    return priced.quote;
  }

  protected quotedDetail(priced: MarginPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected denialText(code: WriteDenialCode): string {
    return denialMessage(code, null);
  }

  protected async reprice(
    _approval: VenueWriteApproval,
    intent: HlIsolatedMarginIntent,
  ): Promise<Reprice<MarginPriced, HlIsolatedMarginResult>> {
    const readers = await this.deps.readers(intent.network).catch(() => null);
    const state =
      readers === null
        ? null
        : await readMarginState(readers, intent.account as Address, intent.coin).catch(() => null);
    if (state === null || state === "unknown_instrument") {
      const result = failedResult(
        "connector_unavailable",
        "Hyperliquid position data could not be read when the user approved. Suggest trying again.",
      );
      return { ok: false, error: result.error, result };
    }
    const quoted = quoteIsolatedMargin(
      intent,
      state.market,
      state.position,
      this.deps.now().toISOString(),
    );
    if (!quoted.ok) {
      const result = failedResult(quoted.error, `${quoted.message} now.`);
      return { ok: false, error: result.error, result };
    }
    return {
      ok: true,
      priced: {
        quote: quoted.quote,
        ntli: quoted.ntli,
        rawBefore: state.position?.rawUsd ?? null,
      },
    };
  }

  protected requotedDetail(priced: MarginPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected deniedResult(code: WriteDenialCode, priced: MarginPriced): HlIsolatedMarginResult {
    return { ...failedResult(code, denialMessage(code, null)), quote: priced.quote };
  }

  protected outOfPolicyResult(priced: MarginPriced): HlIsolatedMarginResult {
    return {
      ...failedResult(
        "price_moved",
        "at the current price it no longer fits the user's automatic trading limits. Ask again; it will ask the user to confirm.",
      ),
      quote: priced.quote,
    };
  }

  protected executionRequest(priced: MarginPriced): HlIsolatedMarginExecutionRequest {
    return {
      kind: "isolated_margin",
      actions: 1,
      quote: priced.quote,
      ntli: priced.ntli,
      rawBefore: priced.rawBefore,
    };
  }

  protected submittedDetail(priced: MarginPriced): Readonly<Record<string, unknown>> {
    return { amountUsd: priced.quote.amountUsd };
  }

  protected dispatch(
    account: DelegateAccount,
    intent: HlIsolatedMarginIntent,
    priced: MarginPriced,
  ): Promise<HlDefaultOutcome> {
    return this.deps.gateway.updateIsolatedMargin({
      account,
      network: intent.network,
      asset: intent.asset,
      isBuy: intent.positionSide === "long",
      ntli: priced.ntli,
      nonce: this.deps.lane.nextNonce(),
    });
  }

  protected conclude(
    intent: HlIsolatedMarginIntent,
    priced: MarginPriced,
    execution: VenueExecution,
    dispatched: HlDefaultOutcome,
  ): Promise<HlIsolatedMarginResult> {
    return this.concludeMargin(intent, priced.quote, priced.rawBefore, execution, dispatched);
  }

  protected recoverSubmitted(
    _approval: VenueWriteApproval,
    intent: HlIsolatedMarginIntent,
    execution: VenueExecution,
  ): Promise<HlIsolatedMarginResult> {
    const request = execution.request as HlIsolatedMarginExecutionRequest;
    return this.concludeMargin(intent, request.quote, request.rawBefore, execution, {
      kind: "unknown",
    });
  }

  protected tradingOffResult(priced: MarginPriced | null): HlIsolatedMarginResult {
    return {
      ...failedResult(
        "delegation_required",
        "bot trading is no longer enabled on this network. Ask the user to turn it on again on their phone.",
      ),
      quote: priced?.quote ?? null,
    };
  }

  protected notSentResult(): HlIsolatedMarginResult {
    return notSentResult();
  }

  /** 回执 + 回读（新保证金 / 强平价；结果未知时按 `rawUsd` 判生效）→ 结论 → 结案。 */
  private async concludeMargin(
    intent: HlIsolatedMarginIntent,
    quote: HlIsolatedMarginQuote,
    rawBefore: string | null,
    execution: VenueExecution,
    outcome: HlDefaultOutcome,
  ): Promise<HlIsolatedMarginResult> {
    let result: HlIsolatedMarginResult;
    let unresolved = false;
    if (outcome.kind === "not_sent") result = notSentResult();
    else if (outcome.kind === "rejected") result = { ...rejectedResult(outcome.message), quote };
    else {
      const readers = await this.deps.readers(intent.network).catch(() => null);
      const state =
        readers === null
          ? null
          : await readMarginState(readers, intent.account as Address, intent.coin).catch(
              () => null,
            );
      const after = state === null || state === "unknown_instrument" ? null : state.position;
      const applied =
        outcome.kind === "ok"
          ? true
          : marginApplied(rawBefore, after?.rawUsd ?? null, quote.amountUsd);
      if (applied === true)
        result = {
          ok: true,
          quote,
          marginUsd: after === null ? null : toUsd(after.marginUsed),
          liquidationPx: after === null ? null : liquidationPxOf(after.liquidationPx),
          message: `${quote.amountUsd.startsWith("-") ? "Removed" : "Added"} $${quote.amountUsd.replace("-", "")} ${quote.amountUsd.startsWith("-") ? "from" : "to"} the ${intent.label} isolated margin${after === null ? "" : ` (margin now $${toUsd(after.marginUsed)}, liquidation price ${liquidationPxOf(after.liquidationPx) ?? "none"})`}.`,
        };
      else {
        unresolved = true;
        result = {
          ok: false,
          error: "submission_unresolved",
          quote,
          message:
            "The margin change was sent but its outcome could not be confirmed, and it was not retried. Ask the user to check the position (hl__get_account) before trying again.",
        };
      }
    }
    this.deps.executions.advance(execution, unresolved ? "unresolve" : "settle", result);
    this.record(execution.botId, execution.approvalId, unresolved ? "unresolved" : "settled", {
      ok: result.ok,
      ...(result.ok ? { marginUsd: result.marginUsd } : { error: result.error }),
    });
    return result;
  }
}

/** HL 拒单原句（实测）→ 码。 */
function rejectedResult(message: string): Extract<HlIsolatedMarginResult, { ok: false }> {
  if (/does not have sufficient margin for reduction/i.test(message))
    return failedResult(
      "insufficient_margin",
      `Hyperliquid rejected it: removing that much would leave the position below its required margin ("${message}").`,
    );
  if (/Cannot update margin for empty position/i.test(message))
    return failedResult("no_position", "the position was closed before the change was applied.");
  const { error, text } = rejectionOf(message);
  return failedResult(error, `Hyperliquid rejected it: ${text}`);
}

function venueUnavailable(): WriteRequestOutcome {
  return writeFailure(
    "connector_unavailable",
    "Hyperliquid position data could not be read, so nothing was proposed. Try again shortly.",
  );
}

function failedResult(
  error: HlPositionSettingsErrorCode,
  message: string,
): Extract<HlIsolatedMarginResult, { ok: false }> {
  return { ok: false, error, quote: null, message: `The margin was not changed: ${message}` };
}

function notSentResult(): HlIsolatedMarginResult {
  return failedResult("internal", "it was never sent to Hyperliquid. Suggest trying again.");
}
