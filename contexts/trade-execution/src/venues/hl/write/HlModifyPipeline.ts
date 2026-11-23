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
  HlModifyGateInput,
  HlWriteGateFacts,
  WriteDenialCode,
} from "../../../domain/calculators/write/writePolicyGate";
import { hlCloidOf, type VenueExecution } from "../../../domain/entities/venueExecution";
import type { DelegateAccount } from "../../../infrastructure/crypto/delegationKeyCustody";
import {
  classifyModified,
  describeModifyOutcomes,
  quoteModify,
  snapshotModify,
  type HlModifyWire,
  type ModifyAck,
  type ModifyCandidate,
  type ModifyPick,
  type ModifyReadBackOriginal,
} from "../calculators/hlModify";
import {
  HL_MODIFY_ORDER_TOOL,
  type HlModifyErrorCode,
  type HlModifyIntent,
  type HlModifyQuote,
  type HlModifyResult,
  type HlModifyTarget,
  type HlModifyTargetOutcome,
} from "../protocol/hlModifyProtocol";
import type { HlReaders } from "../read/hlReaders";
import { HlModifyOrderInputSchema } from "../tools/hlModifyOrder";
import type { HlPlaceOutcome } from "./core/hlOrderPorts";
import { HlWritePipeline } from "./core/HlWritePipeline";
import { denialMessage } from "./core/writeDenialMessages";
import { rejectionOf } from "./core/writeRejection";
import { readModifyCandidates, readModifyMarkets } from "./hlModifyReads";

/** 执行账本里改单的 `request`（用量口径见 `tradingUsage.ts`：1 个 action，notional = 相对原单的增量）。 */
interface HlModifyExecutionRequest {
  readonly kind: "modify";
  readonly actions: 1;
  readonly notionalUsd: string;
  readonly quote: HlModifyQuote;
  /** 实际发出的那几笔（批准时仍挂着的）原 oid。 */
  readonly oids: readonly number[];
}

/**
 * 新单的 cloid：原单有 cloid 就沿用（改单不丢用户的标识），没有就按原 oid 派生一个（回读新单靠它，实测 oid 一定换新）。派生值只由
 * 原 oid 定：同一笔单不论建审批还是批准时都是同一个，意图哈希稳定。
 */
async function cloidsOf(intent: HlModifyIntent): Promise<Map<number, `0x${string}`>> {
  const entries = await Promise.all(
    intent.targets.map(
      async (target) =>
        [
          target.oid,
          (target.cloid as `0x${string}` | null) ??
            (await hlCloidOf(`modify:${intent.account}:${String(target.oid)}`)),
        ] as const,
    ),
  );
  return new Map(entries);
}

/** 白名单可匹配的标识：perp = coin；spot = wire coin + 显示名 + 基础币（同下单）。 */
function marketSymbolsOf(target: HlModifyTarget): string[] {
  if (target.marketType === "perp") return [target.coin];
  const [base] = target.label.split("/");
  return [target.coin, target.label, ...(base === undefined ? [] : [base])];
}

function gateInputOf(
  intent: HlModifyIntent,
  quote: HlModifyQuote,
  priceMoved: boolean,
  leverage: ReadonlyMap<string, number | null>,
): HlModifyGateInput {
  return {
    rows: intent.targets.map((target, index) => ({
      marketSymbols: marketSymbolsOf(target),
      kind: target.kind,
      reduceOnly: target.reduceOnly,
      notionalUsd: quote.rows[index]?.notionalUsd ?? null,
      adverseDeviationPct: quote.rows[index]?.adverseDeviationPct ?? null,
      leverage: leverage.get(target.coin) ?? null,
    })),
    maxOrderNotionalUsd: quote.maxOrderNotionalUsd,
    addedNotionalUsd: quote.addedNotionalUsd,
    priceMoved,
  };
}

/** 改单的报价：实际要发的那几笔（批准时仍挂着的）+ wire + 风控口径；`crossMessage` 非空 = 批准时现价已让新价会成交 / 触发。 */
interface ModifyPriced {
  readonly sent: HlModifyIntent;
  /** 批准时已不在挂单里、不发的那几笔（建审批时为空）。 */
  readonly gone: readonly HlModifyTargetOutcome[];
  readonly quote: HlModifyQuote | null;
  readonly wire: readonly HlModifyWire[];
  readonly leverage: ReadonlyMap<string, number | null>;
  readonly crossMessage: string | null;
}

type PriceOutcome =
  | { readonly ok: true; readonly priced: ModifyPriced }
  | { readonly ok: false; readonly error: string; readonly message: string };

/**
 * `hl__modify_order` 的写服务（SIGLA-1837，ADR-0218 §1 单入口六段，骨架同撤单、共用（hl, 网络）签名车道）：
 *
 * 1. `request`：入参 → 读此刻挂单 → 原单快照（oid / cloid 点名，cloid 解析成 oid）写进意图 → 现价报价（新价会立即成交 / 触发
 *    即拒：不带 `always_place` 时 HL 会撤原单再拒新单）→ 策略闸 → 闸内自动执行 / 建 `venue_write` 审批（整批一个 `intentHash`）。
 * 2. `execute`：批准后重读挂单（已不在的那几笔直接记 `not_open`、不发）→ 按此刻剩余量 / mark 重报 + 重跑闸 → 执行账本登记 →
 *    签 1 个 `batchModify` → 逐笔回执 + 原单回读 + 按 cloid 找新单 → 每笔结论（含「原单已被撤掉、新单没挂上」）。
 * 3. `recover`：驱逐后只回读收口，永不重发。
 */
export class HlModifyPipeline extends HlWritePipeline<
  HlModifyIntent,
  ModifyPriced,
  HlModifyResult,
  HlPlaceOutcome
> {
  async request(input: unknown, context: WriteRequestContext): Promise<WriteRequestOutcome> {
    const parsed = parseWriteInput(HlModifyOrderInputSchema, input, "the request");
    if (!parsed.ok) return parsed.failure;
    return this.requestWith(context, async ({ network }) => {
      const readers = await this.deps.readers(network).catch(() => null);
      const open =
        readers === null
          ? null
          : await readModifyCandidates(readers, context.owner).catch(() => null);
      if (readers === null || open === null) return venueUnavailable();
      const picks: ModifyPick[] = parsed.data.orders.map((order) => ({
        ...(order.oid !== undefined ? { oid: order.oid } : { cloid: order.cloid!.toLowerCase() }),
        ...(order.limitPx !== undefined ? { limitPx: order.limitPx } : {}),
        ...(order.size !== undefined ? { size: order.size } : {}),
        ...(order.triggerPx !== undefined ? { triggerPx: order.triggerPx } : {}),
      }));
      const snapshot = snapshotModify(open, picks);
      if (!snapshot.ok)
        return snapshot.error === "order_not_open"
          ? writeFailure(
              "order_not_open",
              `${snapshot.missing.join(", ")} ${snapshot.missing.length === 1 ? "is" : "are"} not open any more (already filled or cancelled), so nothing was proposed. Check hl__get_orders and modify only orders that are still open.`,
            )
          : writeFailure("order_not_modifiable", `${snapshot.message}; nothing was proposed.`);
      const intent: HlModifyIntent = {
        venue: "hl",
        network,
        account: context.owner.toLowerCase(),
        action: "modify",
        targets: snapshot.targets,
      };
      const priced = await this.price(readers, intent, remainingOf(open), []).catch(() => null);
      if (priced === null) return marketUnavailable();
      if (!priced.ok) return writeFailure(priced.error, `${priced.message} Nothing was proposed.`);
      return { action: HL_MODIFY_ORDER_TOOL, intent, priced: priced.priced };
    });
  }

  protected gateFactsOf(_intent: HlModifyIntent, priced: ModifyPriced): HlWriteGateFacts {
    // 批准时现价已让新价会立即成交 / 触发：量不了，闸直接 `price_moved`（建意图时同样的价已被拒，这里只会是价格动了）
    if (priced.crossMessage !== null || priced.quote === null)
      return { kind: "modify", modify: null };
    return {
      kind: "modify",
      modify: gateInputOf(priced.sent, priced.quote, false, priced.leverage),
    };
  }

  /** webhook 交易闸（ADR-0305 §6）：这次写的各笔。 */
  protected override webhookLegsOf(
    _intent: HlModifyIntent,
    priced: ModifyPriced,
  ): readonly WebhookSignalLeg[] {
    return priced.sent.targets.map((target) => ({
      symbols: marketSymbolsOf(target),
      direction: target.side,
      reduceOnly: target.reduceOnly,
      markPx: priced.quote?.rows.find((row) => row.oid === target.oid)?.markPx ?? null,
    }));
  }

  protected previewOf(priced: ModifyPriced): unknown {
    return priced.quote;
  }

  protected quotedDetail(priced: ModifyPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected denialText(code: WriteDenialCode): string {
    return denialMessage(code, null);
  }

  /** 重读挂单：已不在的那几笔直接记 `not_open`、不发；其余按此刻剩余量 / mark 重报。 */
  protected async reprice(
    _approval: VenueWriteApproval,
    intent: HlModifyIntent,
  ): Promise<Reprice<ModifyPriced, HlModifyResult>> {
    const readers = await this.deps.readers(intent.network).catch(() => null);
    const open =
      readers === null
        ? null
        : await readModifyCandidates(readers, intent.account as Address).catch(() => null);
    if (readers === null || open === null)
      return unavailable(
        "Hyperliquid open orders could not be read when the user approved. Suggest trying again.",
      );
    const openOids = new Set(open.map((order) => order.oid));
    const live = intent.targets.filter((target) => openOids.has(target.oid));
    const gone = await this.readGone(
      readers,
      intent,
      intent.targets.filter((target) => !openOids.has(target.oid)),
    );
    if (live.length === 0)
      return {
        ok: false,
        error: "order_not_open",
        result: {
          ok: false,
          error: "order_not_open",
          targets: gone,
          quote: null,
          message:
            "Nothing was modified: none of the orders are open any more (already filled or cancelled).",
        },
      };
    const priced = await this.price(
      readers,
      { ...intent, targets: live },
      remainingOf(open),
      gone,
    ).catch(() => null);
    if (priced === null)
      return unavailable(
        "Hyperliquid market data could not be read when the user approved. Suggest trying again.",
      );
    if (priced.ok) return { ok: true, priced: priced.priced };
    if (priced.error === "price_would_cross")
      return {
        ok: true,
        priced: {
          sent: { ...intent, targets: live },
          gone,
          quote: null,
          wire: [],
          leverage: new Map(),
          crossMessage: priced.message,
        },
      };
    const error = priced.error === "invalid_input" ? "invalid_input" : "connector_unavailable";
    return {
      ok: false,
      error,
      result: failedResult(
        error,
        `at the current price the change is no longer valid (${priced.message})`,
      ),
    };
  }

  protected requotedDetail(priced: ModifyPriced): Readonly<Record<string, unknown>> {
    return { quote: priced.quote };
  }

  protected deniedResult(code: WriteDenialCode, priced: ModifyPriced): HlModifyResult {
    return {
      ok: false,
      error: code,
      targets: priced.gone.length > 0 ? priced.gone : null,
      quote: priced.quote,
      message: `Nothing was modified: ${
        priced.crossMessage === null
          ? denialMessage(code, null)
          : `${priced.crossMessage} The price moved since the user saw the card; propose it again at a resting price.`
      }`,
    };
  }

  protected outOfPolicyResult(): HlModifyResult {
    return failedResult(
      "price_moved",
      "it no longer fits the user's automatic trading limits at the current price. Ask again; it will ask the user to confirm.",
    );
  }

  protected executionRequest(priced: ModifyPriced): HlModifyExecutionRequest {
    const quote = priced.quote!;
    return {
      kind: "modify",
      actions: 1,
      notionalUsd: quote.addedNotionalUsd,
      quote,
      oids: priced.sent.targets.map((target) => target.oid),
    };
  }

  protected submittedDetail(priced: ModifyPriced): Readonly<Record<string, unknown>> {
    return { oids: priced.sent.targets.map((target) => target.oid) };
  }

  protected dispatch(
    account: DelegateAccount,
    intent: HlModifyIntent,
    priced: ModifyPriced,
  ): Promise<HlPlaceOutcome> {
    return this.deps.gateway.batchModify({
      account,
      network: intent.network,
      modifies: priced.wire,
      nonce: this.deps.lane.nextNonce(),
    });
  }

  protected conclude(
    _intent: HlModifyIntent,
    priced: ModifyPriced,
    execution: VenueExecution,
    dispatched: HlPlaceOutcome,
    submittedAtMs: number,
  ): Promise<HlModifyResult> {
    return this.concludeModify(
      priced.sent,
      execution,
      priced.quote!,
      dispatched,
      submittedAtMs,
      priced.gone,
    );
  }

  /** 驱逐后 `submitted`：按原单 + cloid 回读（无回执）；批准时就已不在的那几笔记 `not_open`。 */
  protected recoverSubmitted(
    _approval: VenueWriteApproval,
    intent: HlModifyIntent,
    execution: VenueExecution,
  ): Promise<HlModifyResult> {
    const request = execution.request as HlModifyExecutionRequest;
    return this.concludeModify(
      { ...intent, targets: intent.targets.filter((target) => request.oids.includes(target.oid)) },
      execution,
      request.quote,
      { kind: "unknown" },
      Date.parse(execution.submittedAt ?? execution.updatedAt),
      notOpenRowsOf(intent, request.oids),
    );
  }

  protected tradingOffResult(): HlModifyResult {
    return tradingOffResult();
  }

  protected notSentResult(): HlModifyResult {
    return notSentResult();
  }

  /** 逐笔回执 + 回读 → 结论 → 结案。整单被拒 / 没发出 = 失败；无回执又全读不出 = unresolved。 */
  private async concludeModify(
    intent: HlModifyIntent,
    execution: VenueExecution,
    quote: HlModifyQuote,
    outcome: HlPlaceOutcome,
    submittedAtMs: number,
    gone: readonly HlModifyTargetOutcome[],
  ): Promise<HlModifyResult> {
    let result: HlModifyResult;
    let unresolved = false;
    if (outcome.kind === "not_sent") result = notSentResult();
    else if (outcome.kind === "rejected") {
      const { error, text } = rejectionOf(outcome.message);
      result = {
        ok: false,
        error,
        targets: gone.length > 0 ? gone : null,
        quote,
        message: `Hyperliquid rejected the modify, nothing was changed: ${text}`,
      };
    } else {
      const acks: ModifyAck[] = intent.targets.map((_, index) => {
        if (outcome.kind !== "statuses") return null;
        const status = outcome.statuses[index];
        if (status?.kind === "resting" || status?.kind === "filled")
          return { kind: "placed", oid: status.oid };
        if (status?.kind === "error") return { kind: "error", message: status.message };
        return null;
      });
      const targets = [...(await this.readBack(intent, acks, submittedAtMs)), ...gone].sort(
        (a, b) => a.oid - b.oid,
      );
      unresolved =
        outcome.kind === "unknown" && targets.every((target) => target.status === "unknown");
      result = unresolved
        ? {
            ok: false,
            error: "submission_unresolved",
            targets,
            quote,
            message:
              "The modify was sent but its outcome could not be confirmed, and it was not retried. Ask the user to check their open orders (hl__get_orders) before modifying again.",
          }
        : { ok: true, targets, quote, message: describeModifyOutcomes(targets) };
    }
    this.deps.executions.advance(execution, unresolved ? "unresolve" : "settle", result);
    this.record(execution.botId, execution.approvalId, unresolved ? "unresolved" : "settled", {
      ok: result.ok,
      targets: result.targets?.map((target) => ({
        oid: target.oid,
        status: target.status,
        newOid: target.newOid,
      })),
    });
    return result;
  }

  /** 原单按 oid 回读 + 按 cloid 在此刻挂单里找新单（复用的 cloid 单查只会查到旧单，实测）。 */
  private async readBack(
    intent: HlModifyIntent,
    acks: readonly ModifyAck[],
    submittedAtMs: number,
  ): Promise<HlModifyTargetOutcome[]> {
    const readers = await this.deps.readers(intent.network).catch(() => null);
    const user = intent.account as Address;
    const needsScan = acks.some((ack) => ack === null);
    const open: readonly ModifyCandidate[] =
      readers === null || !needsScan
        ? []
        : await readModifyCandidates(readers, user).catch(() => []);
    const cloids = await cloidsOf(intent);
    return Promise.all(
      intent.targets.map(async (target, index) => {
        const ack = acks[index] ?? null;
        const original =
          ack?.kind === "placed" || readers === null
            ? null
            : await this.readOriginal(readers, user, target).catch(() => null);
        const cloid = cloids.get(target.oid)?.toLowerCase();
        const replacement =
          open.find(
            (order) =>
              order.oid !== target.oid &&
              order.cloid !== null &&
              order.cloid.toLowerCase() === cloid,
          )?.oid ?? null;
        return classifyModified(target.oid, ack, original, replacement, submittedAtMs);
      }),
    );
  }

  /** 批准时已不在挂单里的那几笔：读原单状态，记 `not_open`。 */
  private async readGone(
    readers: HlReaders,
    intent: HlModifyIntent,
    targets: readonly HlModifyTarget[],
  ): Promise<HlModifyTargetOutcome[]> {
    return Promise.all(
      targets.map(async (target) => {
        const original = await this.readOriginal(readers, intent.account as Address, target).catch(
          () => null,
        );
        return {
          oid: target.oid,
          status: "not_open" as const,
          newOid: null,
          hlMessage: null,
          hlStatus: original?.status ?? null,
        };
      }),
    );
  }

  private async readOriginal(
    readers: HlReaders,
    user: Address,
    target: HlModifyTarget,
  ): Promise<ModifyReadBackOriginal | null> {
    const entry =
      target.marketType === "perp"
        ? await readers.perpOrderStatus(user, target.oid)
        : await readers.spotOrderStatus(user, target.oid);
    return entry === null ? null : { status: entry.status, statusTimestamp: entry.statusTimestamp };
  }

  /** 报价：现读 mark / 杠杆 + 此刻剩余量 → wire。 */
  private async price(
    readers: HlReaders,
    intent: HlModifyIntent,
    remaining: ReadonlyMap<number, string>,
    gone: readonly HlModifyTargetOutcome[],
  ): Promise<PriceOutcome> {
    const markets = await readModifyMarkets(readers, intent.account as Address, intent);
    const result = quoteModify(
      intent,
      remaining,
      markets,
      await cloidsOf(intent),
      this.deps.now().toISOString(),
    );
    if (!result.ok) return result;
    return {
      ok: true,
      priced: {
        sent: intent,
        gone,
        quote: result.quote,
        wire: result.wire,
        leverage: new Map([...markets].map(([coin, market]) => [coin, market.leverage])),
        crossMessage: null,
      },
    };
  }
}

/** 此刻挂单的剩余量（没改数量的单按它下）。 */
function remainingOf(open: readonly ModifyCandidate[]): Map<number, string> {
  return new Map(open.map((order) => [order.oid, order.sz]));
}

/** 驱逐收口时：批准那一刻就已不在、没发出的那几笔（只知道没发，状态当时已读过但没存）。 */
function notOpenRowsOf(
  intent: HlModifyIntent,
  sentOids: readonly number[],
): HlModifyTargetOutcome[] {
  return intent.targets
    .filter((target) => !sentOids.includes(target.oid))
    .map((target) => ({
      oid: target.oid,
      status: "not_open" as const,
      newOid: null,
      hlMessage: null,
      hlStatus: null,
    }));
}

function venueUnavailable(): WriteRequestOutcome {
  return writeFailure(
    "connector_unavailable",
    "Hyperliquid open orders could not be read, so nothing was proposed. Try again shortly.",
  );
}

function marketUnavailable(): WriteRequestOutcome {
  return writeFailure(
    "connector_unavailable",
    "Hyperliquid market data could not be read, so nothing was proposed. Try again shortly.",
  );
}

function failedResult(
  error: HlModifyErrorCode,
  message: string,
): Extract<HlModifyResult, { ok: false }> {
  return {
    ok: false,
    error,
    targets: null,
    quote: null,
    message: `Nothing was modified: ${message}`,
  };
}

function tradingOffResult(): HlModifyResult {
  return failedResult(
    "delegation_required",
    "bot trading is no longer enabled on this network. Ask the user to turn it on again on their phone.",
  );
}

function notSentResult(): HlModifyResult {
  return failedResult(
    "internal",
    "the modify was never sent to Hyperliquid. Suggest trying again.",
  );
}

function unavailable(message: string): Reprice<ModifyPriced, HlModifyResult> {
  return {
    ok: false,
    error: "connector_unavailable",
    result: failedResult("connector_unavailable", message),
  };
}
