import type { VenueExecution } from "../../../domain/entities/venueExecution";
import { totalNotionalOf } from "../calculators/hlOrdersQuote";
import type { HlOrderQuote, HlOrderResult } from "../protocol/hlOrderProtocol";
import type {
  HlOrdersErrorCode,
  HlOrdersIntent,
  HlOrdersQuote,
  HlOrdersResult,
} from "../protocol/hlOrdersProtocol";
import type { HlPlaceOutcome } from "./core/hlOrderPorts";
import { resultOfRejection, resultOfStatus, type OutcomeContext } from "./hlOrderOutcome";

// 批量下单（SIGLA-2209，ADR-0260 §3）的回执归结：一次提交 → 逐笔结论 → 整批结果。逐笔就是单笔下单的 `HlOrderResult`（同一套
// HL 拒单映射，`hlOrderOutcome.ts`）；整批「至少一笔挂上 / 成交即 ok」，可能部分成功。

export type LegFailure = Extract<HlOrderResult, { ok: false }>;

/**
 * 一次提交 → 逐笔结论（null = 回执里读不出，交给回读）。`statuses` 与笔数对不上：整个 action 被拒（HL 只回 1 条 error，
 * SIGLA-2194）→ 每笔落同一拒因；其余对不上的形状按未知回读。
 */
export function legsOf(
  outcome: HlPlaceOutcome,
  contexts: readonly OutcomeContext[],
): (HlOrderResult | null)[] {
  switch (outcome.kind) {
    case "statuses": {
      const { statuses } = outcome;
      if (statuses.length === contexts.length)
        return contexts.map((context, index) => resultOfStatus(statuses[index]!, context));
      const only = statuses.length === 1 ? statuses[0]! : null;
      return contexts.map((context) =>
        only?.kind === "error" ? resultOfRejection(only.message, context) : null,
      );
    }
    case "rejected":
      return contexts.map((context) => resultOfRejection(outcome.message, context));
    case "not_sent":
      return contexts.map((context): LegFailure => ({
        ok: false,
        error: "internal",
        cloid: context.cloid,
        quote: context.quote,
        message:
          "Nothing was traded: the order was never sent to Hyperliquid. Suggest placing it again.",
      }));
    case "unknown":
      return contexts.map(() => null);
  }
}

/** 逐笔结论 → 整批结果：至少一笔挂上 / 成交即 ok（可能部分成功）；一笔都没成 = 失败，原因取各笔共同的（不一致记 `order_rejected`）。 */
export function aggregate(legs: readonly HlOrderResult[], quote: HlOrdersQuote): HlOrdersResult {
  const placed = legs.filter((leg) => leg.ok).length;
  const failed = legs.filter((leg): leg is LegFailure => !leg.ok);
  const unknown = failed.filter((leg) => leg.error === "submission_unresolved").length;
  const rejected = failed.length - unknown;
  const parts = [
    `${placed} of ${legs.length} orders went through`,
    ...(rejected > 0 ? [`${rejected} rejected`] : []),
    ...(unknown > 0
      ? [`${unknown} unknown (check hl__get_orders before placing those again)`]
      : []),
  ];
  const message = `${parts.join("; ")}. Each order fills on its own, so the batch can partly succeed; report every order's own result.`;
  if (placed > 0) return { ok: true, orders: legs, quote, message };
  const errors = new Set(failed.map((leg) => leg.error));
  const error: HlOrdersErrorCode = errors.size === 1 ? [...errors][0]! : "order_rejected";
  return { ok: false, error, orders: legs, quote, message };
}

export function batchFailure(
  error: HlOrdersErrorCode,
  quote: HlOrdersQuote | null,
  message: string,
): HlOrdersResult {
  return { ok: false, error, orders: null, quote, message };
}

export function outcomeContextOf(
  intent: HlOrdersIntent,
  row: VenueExecution,
  quote: HlOrderQuote,
): OutcomeContext {
  const leg = intent.orders[row.leg]!;
  return { cloid: row.clientOrderId, quote, side: leg.side, label: leg.label, tif: leg.tif };
}

export function requestQuoteOf(row: VenueExecution): HlOrderQuote {
  return (row.request as { readonly quote: HlOrderQuote }).quote;
}

/** 从账本行拼回整批报价快照（驱逐后收口用：每行存着提交时那一笔的报价）。 */
export function quoteOfLedger(ledger: readonly VenueExecution[]): HlOrdersQuote {
  const orders = ledger.map(requestQuoteOf);
  return { asOf: orders[0]?.asOf ?? "", orders, totalNotionalUsd: totalNotionalOf(orders) };
}

export function summaryOf(result: HlOrdersResult): Readonly<Record<string, unknown>> {
  const orders = (result.orders ?? []).map((leg) =>
    leg.ok
      ? { ok: true, status: leg.status, oid: leg.oid, cloid: leg.cloid }
      : { ok: false, error: leg.error, cloid: leg.cloid },
  );
  return result.ok ? { ok: true, orders } : { ok: false, error: result.error, orders };
}
