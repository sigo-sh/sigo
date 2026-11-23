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
import type {
  HlWriteGateFacts,
  WriteDenialCode,
} from "../../../domain/calculators/write/writePolicyGate";
import type { VenueExecution } from "../../../domain/entities/venueExecution";
import type { DelegateAccount } from "../../../infrastructure/crypto/delegationKeyCustody";
import { leverageProblemOf, type LeverageState } from "../calculators/hlPositionSettings";
import {
  HL_SET_LEVERAGE_TOOL,
  type HlLeverageIntent,
  type HlLeverageQuote,
  type HlLeverageResult,
  type HlPositionSettingsErrorCode,
} from "../protocol/hlPositionSettingsProtocol";
import { resolveCoin } from "../read/hlPerpMappers";
import type { HlReaders } from "../read/hlReaders";
import { HlSetLeverageInputSchema } from "../tools/hlSetLeverage";
import type { HlDefaultOutcome } from "./core/hlOrderPorts";
import { HlWritePipeline } from "./core/HlWritePipeline";
import { denialMessage } from "./core/writeDenialMessages";
import { rejectionOf } from "./core/writeRejection";

interface HlLeverageExecutionRequest {
  readonly kind: "leverage";
  readonly actions: 1;
  readonly quote: HlLeverageQuote;
}

interface LeveragePriced {
  readonly quote: HlLeverageQuote;
  readonly state: LeverageState;
}

/** 该币下单元数据 + 现杠杆设置（`activeAssetData`）+ 仓位。 */
async function readLeverageState(
  readers: HlReaders,
  owner: Address,
  requested: string,
): Promise<
  | "unknown_instrument"
  | {
      readonly coin: string;
      readonly asset: number;
      readonly markPx: string;
      readonly state: LeverageState;
    }
> {
  const markets = await readers.perpOrderMarkets();
  const coin = resolveCoin(markets, requested);
  const market = coin === null ? undefined : markets.get(coin);
  if (coin === null || market === undefined || market.isDelisted) return "unknown_instrument";
  const [capacity, account] = await Promise.all([
    readers.tradeCapacity(owner, coin),
    readers.mainDexAccount(owner),
  ]);
  const position = account.summary.findPosition(coin);
  return {
    coin,
    asset: market.assetIndex,
    markPx: market.markPx,
    state: {
      maxLeverage: market.maxLeverage,
      onlyIsolated: market.onlyIsolated,
      currentLeverage: capacity.tradingMode.leverage,
      currentMarginMode: capacity.tradingMode.marginMode,
      positionSize:
        position === undefined || position.isFlat ? null : position.signedSize.toFixed(),
    },
  };
}

function quoteOf(markPx: string, state: LeverageState, asOf: string): HlLeverageQuote {
  return {
    asOf,
    markPx,
    maxLeverage: state.maxLeverage,
    currentLeverage: state.currentLeverage,
    currentMarginMode: state.currentMarginMode,
    positionSize: state.positionSize,
  };
}

/**
 * `hl__set_leverage` 的写服务（SIGLA-1838，ADR-0218 §1 单入口六段，共用（hl, 网络）签名车道）。bot 的 tool **只 user 来源**（事实表
 * `sources`；Routine 来源的 Run 里看不到它，这里再兜一道）；策略部署来源另走 `requestStrategy`（SIGLA-2042，只调本部署币的逐仓杠杆）。
 *
 * 1. `request`：入参 → 读该币上限 / 现设置 / 仓位 → 预检（超该币上限、只许逐仓的币设全仓、有仓位换模式、与现设置相同即拒）→ 策略闸
 *   （底线 + 所有者杠杆上限）→ 闸内自动执行 / 建审批。
 * 2. `execute`：批准时重读重检 → 执行账本登记 → 车道里签一个 `updateLeverage` → 回读 `activeAssetData`。
 * 3. `recover`：驱逐后按 `activeAssetData` 是否已是目标设置回读收口，永不重发。
 */
export class HlLeveragePipeline extends HlWritePipeline<
  HlLeverageIntent,
  LeveragePriced,
  HlLeverageResult,
  HlDefaultOutcome
> {
  async request(input: unknown, context: WriteRequestContext): Promise<WriteRequestOutcome> {
    if (context.source !== "user")
      return writeFailure(
        "forbidden_action",
        "hl__set_leverage changes an account setting and is only available when the user asks in chat, not in routines.",
      );
    const parsed = parseWriteInput(HlSetLeverageInputSchema, input, "the request");
    if (!parsed.ok) return parsed.failure;
    return this.requestWith(context, ({ network }) =>
      this.proposeLeverage(parsed.data, context.owner, network, false),
    );
  }

  /**
   * 策略部署来源调杠杆（SIGLA-2042，spec §12 第 6 条）：只调本部署币的逐仓杠杆（部署覆盖层查币与上限）。已经是这个设置也照发（开实盘
   * 前先调一次，HL 回 ok、无副作用），回 applied。
   */
  async requestStrategy(
    action: Extract<LiveWriteRequest["action"], { kind: "set_leverage" }>,
    context: StrategyWriteContext,
  ): Promise<StrategyWriteOutcome> {
    return this.requestStrategyWith(context, ({ network }) =>
      this.proposeLeverage(
        { coin: action.coin, leverage: action.leverage, marginMode: "isolated" },
        context.owner,
        network,
        true,
      ),
    );
  }

  /** 读该币上限 / 现设置 / 仓位 → 建意图 → 预检（`allowUnchanged` = 与现设置相同也照发）。 */
  private async proposeLeverage(
    target: Pick<HlLeverageIntent, "coin" | "leverage" | "marginMode">,
    owner: Address,
    network: HlLeverageIntent["network"],
    allowUnchanged: boolean,
  ): Promise<WriteProposal<HlLeverageIntent, LeveragePriced> | WriteRequestOutcome> {
    const readers = await this.deps.readers(network).catch(() => null);
    const read =
      readers === null
        ? null
        : await readLeverageState(readers, owner, target.coin).catch(() => null);
    if (read === null) return venueUnavailable();
    if (read === "unknown_instrument")
      return writeFailure(
        "unknown_instrument",
        `${target.coin} is not a Hyperliquid main-DEX perp market`,
      );
    const intent: HlLeverageIntent = {
      venue: "hl",
      network,
      account: owner.toLowerCase(),
      action: "leverage",
      coin: read.coin,
      asset: read.asset,
      label: read.coin,
      leverage: target.leverage,
      marginMode: target.marginMode,
    };
    const problem = leverageProblemOf(intent, read.state, { allowUnchanged });
    if (problem !== null)
      return writeFailure(problem.error, `${problem.message}; nothing was proposed.`);
    return {
      action: HL_SET_LEVERAGE_TOOL,
      intent,
      priced: {
        quote: quoteOf(read.markPx, read.state, this.deps.now().toISOString()),
        state: read.state,
      },
    };
  }

  /** 部署覆盖层（SIGLA-2042）：看币与目标杠杆。 */
  protected override strategyFacts(intent: HlLeverageIntent): readonly DeploymentWriteFacts[] {
    return [
      {
        coin: intent.coin,
        riskReducing: false,
        notionalUsd: null,
        leverage: intent.leverage,
        isolated: intent.marginMode === "isolated",
      },
    ];
  }

  protected gateFactsOf(intent: HlLeverageIntent): HlWriteGateFacts {
    return { kind: "leverage", leverage: intent.leverage };
  }

  protected previewOf(priced: LeveragePriced): unknown {
    return priced.quote;
  }

  protected quotedDetail(priced: LeveragePriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected denialText(code: WriteDenialCode): string {
    if (code === "leverage_above_limit")
      return "that leverage is above the user's bot trading leverage limit (the user can change it on their phone).";
    return denialMessage(code, null);
  }

  /** 批准时重读重检；「已是这个设置」此刻不再拦（照发，HL 回 ok，无副作用）。 */
  protected async reprice(
    _approval: VenueWriteApproval,
    intent: HlLeverageIntent,
  ): Promise<Reprice<LeveragePriced, HlLeverageResult>> {
    const readers = await this.deps.readers(intent.network).catch(() => null);
    const read =
      readers === null
        ? null
        : await readLeverageState(readers, intent.account as Address, intent.coin).catch(
            () => null,
          );
    if (read === null || read === "unknown_instrument") {
      const result = failedResult(
        "connector_unavailable",
        "Hyperliquid account data could not be read when the user approved. Suggest trying again.",
      );
      return { ok: false, error: result.error, result };
    }
    const problem = leverageProblemOf(intent, read.state, { allowUnchanged: true });
    if (problem !== null) {
      const result = failedResult(problem.error, `${problem.message}.`);
      return { ok: false, error: result.error, result };
    }
    return {
      ok: true,
      priced: {
        quote: quoteOf(read.markPx, read.state, this.deps.now().toISOString()),
        state: read.state,
      },
    };
  }

  protected requotedDetail(priced: LeveragePriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected deniedResult(code: WriteDenialCode, priced: LeveragePriced): HlLeverageResult {
    return { ...failedResult(code, this.denialText(code)), quote: priced.quote };
  }

  protected outOfPolicyResult(priced: LeveragePriced): HlLeverageResult {
    return {
      ...failedResult(
        "internal",
        "it no longer fits the user's automatic trading limits. Ask again; it will ask the user to confirm.",
      ),
      quote: priced.quote,
    };
  }

  protected executionRequest(priced: LeveragePriced): HlLeverageExecutionRequest {
    return { kind: "leverage", actions: 1, quote: priced.quote };
  }

  protected submittedDetail(): Readonly<Record<string, unknown>> {
    return {};
  }

  protected dispatch(
    account: DelegateAccount,
    intent: HlLeverageIntent,
  ): Promise<HlDefaultOutcome> {
    return this.deps.gateway.updateLeverage({
      account,
      network: intent.network,
      asset: intent.asset,
      isCross: intent.marginMode === "cross",
      leverage: intent.leverage,
      nonce: this.deps.lane.nextNonce(),
    });
  }

  protected conclude(
    intent: HlLeverageIntent,
    priced: LeveragePriced,
    execution: VenueExecution,
    dispatched: HlDefaultOutcome,
  ): Promise<HlLeverageResult> {
    return this.concludeLeverage(intent, priced.quote, execution, dispatched);
  }

  protected recoverSubmitted(
    _approval: VenueWriteApproval,
    intent: HlLeverageIntent,
    execution: VenueExecution,
  ): Promise<HlLeverageResult> {
    const request = execution.request as HlLeverageExecutionRequest;
    return this.concludeLeverage(intent, request.quote, execution, { kind: "unknown" });
  }

  protected tradingOffResult(priced: LeveragePriced | null): HlLeverageResult {
    return {
      ...failedResult(
        "delegation_required",
        "bot trading is no longer enabled on this network. Ask the user to turn it on again on their phone.",
      ),
      quote: priced?.quote ?? null,
    };
  }

  protected notSentResult(): HlLeverageResult {
    return notSentResult();
  }

  /** 回执 + 回读 `activeAssetData` → 结论 → 结案（结果未知且回读已是目标设置 = 生效）。 */
  private async concludeLeverage(
    intent: HlLeverageIntent,
    quote: HlLeverageQuote,
    execution: VenueExecution,
    outcome: HlDefaultOutcome,
  ): Promise<HlLeverageResult> {
    let result: HlLeverageResult;
    let unresolved = false;
    if (outcome.kind === "not_sent") result = notSentResult();
    else if (outcome.kind === "rejected") result = { ...rejectedResult(outcome.message), quote };
    else {
      const readers = await this.deps.readers(intent.network).catch(() => null);
      const mode =
        readers === null
          ? null
          : await readers
              .tradeCapacity(intent.account as Address, intent.coin)
              .then((capacity) => capacity.tradingMode)
              .catch(() => null);
      const matches =
        mode !== null && mode.leverage === intent.leverage && mode.marginMode === intent.marginMode;
      if (outcome.kind === "ok" || matches)
        result = {
          ok: true,
          quote,
          leverage: mode?.leverage ?? intent.leverage,
          marginMode: mode?.marginMode ?? intent.marginMode,
          message: `${intent.label} is now ${mode?.marginMode ?? intent.marginMode} ${String(mode?.leverage ?? intent.leverage)}x. This also applies to the user's manual orders in ${intent.label}.`,
        };
      else {
        unresolved = true;
        result = {
          ok: false,
          error: "submission_unresolved",
          quote,
          message:
            "The leverage change was sent but its outcome could not be confirmed, and it was not retried. Ask the user to check hl__get_market before trying again.",
        };
      }
    }
    this.deps.executions.advance(execution, unresolved ? "unresolve" : "settle", result);
    this.record(execution.botId, execution.approvalId, unresolved ? "unresolved" : "settled", {
      ok: result.ok,
      ...(result.ok
        ? { leverage: result.leverage, marginMode: result.marginMode }
        : { error: result.error }),
    });
    return result;
  }
}

/** HL 拒单原句（实测）→ 码。 */
function rejectedResult(message: string): Extract<HlLeverageResult, { ok: false }> {
  if (/does not have sufficient margin available to decrease leverage/i.test(message))
    return failedResult(
      "insufficient_margin",
      "Hyperliquid rejected it: the isolated position does not have enough margin for that lower leverage. Add margin first (hl__adjust_isolated_margin), then lower the leverage.",
    );
  if (/Cannot switch leverage type with open position/i.test(message))
    return failedResult(
      "margin_mode_locked",
      "Hyperliquid rejected it: the margin mode cannot change while a position is open.",
    );
  if (/^Invalid leverage value/i.test(message))
    return failedResult(
      "invalid_input",
      "Hyperliquid rejected it: that leverage is not allowed for this market.",
    );
  const { error, text } = rejectionOf(message);
  return failedResult(error, `Hyperliquid rejected it: ${text}`);
}

function venueUnavailable(): WriteRequestOutcome {
  return writeFailure(
    "connector_unavailable",
    "Hyperliquid account data could not be read, so nothing was proposed. Try again shortly.",
  );
}

function failedResult(
  error: HlPositionSettingsErrorCode,
  message: string,
): Extract<HlLeverageResult, { ok: false }> {
  return { ok: false, error, quote: null, message: `The leverage was not changed: ${message}` };
}

function notSentResult(): HlLeverageResult {
  return failedResult("internal", "it was never sent to Hyperliquid. Suggest trying again.");
}
