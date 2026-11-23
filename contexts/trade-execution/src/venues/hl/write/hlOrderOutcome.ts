import { classifyReject } from "@sigla/perps/server";
import type { HlOrderStatus } from "@sigla/shared-kernel/server";
import { BREAKOUT_UNAVAILABLE } from "@sigla/strategy/server";

import { filledSizeOf } from "../calculators/hlOrderFill";
import type { HlOrderQuote, HlOrderResult } from "../protocol/hlOrderProtocol";

// HL 回执 / 拒单原文 / 按单号回读 → `HlOrderResult`（SIGLA-1832，spec §6.2「HL 拒单码映射成可操作的错误提示」）。拒单分类用
// perps `/server` 门的 `classifyReject`（与 App 下单反馈同一份，只认实证过的原文，未知原文兜底透传）。给模型的英文说明
// 直白说「做没做成、下一步怎么办」，不含地址。

export interface OutcomeContext {
  readonly cloid: string;
  readonly quote: HlOrderQuote;
  readonly side: "buy" | "sell";
  readonly label: string;
  /** 主单 tif：回读到「撤单且无成交」时，只有 IOC 才是没吃到对手盘。 */
  readonly tif: "Gtc" | "Alo" | "Ioc";
  readonly breakout?: true;
}

type Failure = Extract<HlOrderResult, { ok: false }>;

/** 主单（首腿）的回执 → 结果；回执读不出权威结论（缺腿 / 畸形 / 无 oid 的受理态）→ null：交给按单号回读。 */
export function resultOfStatus(
  status: HlOrderStatus,
  context: OutcomeContext,
): HlOrderResult | null {
  switch (status.kind) {
    case "resting":
      return {
        ok: true,
        status: "resting",
        oid: status.oid,
        cloid: context.cloid,
        quote: context.quote,
        message: `The order is placed and resting on the book (oid ${status.oid}); it fills when the market reaches ${context.quote.price}.`,
      };
    case "filled":
      return {
        ok: true,
        status: "filled",
        oid: status.oid,
        cloid: context.cloid,
        filledSize: status.totalSz,
        avgPx: status.avgPx,
        quote: context.quote,
        message: `Filled ${status.totalSz} ${context.label} at an average price of ${status.avgPx} (oid ${status.oid}).`,
      };
    case "error":
      return resultOfRejection(status.message, context);
    case "acknowledged":
    case "empty":
    case "malformed":
      return null;
  }
}

/** HL 明确拒单（逐腿 error 或整单 err）→ 带可操作提示的失败；`insufficient_margin` 的可开量由调用方补。 */
export function resultOfRejection(
  message: string,
  context: OutcomeContext,
  extras: { readonly maxSize?: string } = {},
): Failure {
  const reason = classifyReject(message);
  const fail = (error: Failure["error"], text: string, more: Partial<Failure> = {}): Failure => ({
    ok: false,
    error,
    cloid: context.cloid,
    quote: context.quote,
    message: `Hyperliquid rejected the order, nothing was traded: ${text}`,
    ...more,
  });
  // HL 报价重读之后、exchange 受理之前仍可能穿价。按官方 BadTriggerPx 分类，交给下根重新求值。
  if (context.breakout === true && /^Invalid TP\/SL price\.(?:\s|$)/i.test(message))
    return fail(
      BREAKOUT_UNAVAILABLE,
      "the breakout trigger could not be placed at the current price.",
    );
  switch (reason.kind) {
    case "insufficientMargin":
      return fail(
        "insufficient_margin",
        extras.maxSize === undefined
          ? "not enough margin. Offer a smaller size."
          : `not enough margin; at most ${extras.maxSize} ${context.label} can be ${context.side === "buy" ? "bought" : "sold"} right now. Offer a smaller size.`,
        extras.maxSize === undefined ? {} : { maxSize: extras.maxSize },
      );
    case "minNotional":
      return fail("below_min_notional", `the order value is below the minimum of $${reason.min}.`, {
        minNotionalUsd: reason.min,
      });
    case "noImmediateMatch":
      return fail(
        "no_immediate_match",
        "there was no liquidity within the protected price, so the immediate-or-cancel order was cancelled. Suggest a limit order or retrying.",
      );
    case "invalidPriceTick":
      return fail("invalid_price_tick", "the price is not a valid tick for this market.");
    case "reduceOnlyWouldIncrease":
      return fail(
        "reduce_only_would_increase",
        "a reduce-only order would increase the position (no position in that direction to reduce).",
      );
    case "postOnlyWouldMatch":
      return fail(
        "post_only_would_match",
        "the post-only (Alo) order would have matched immediately. Suggest a price further from the market.",
      );
    case "builderFeeNotApproved":
      return fail(
        "builder_fee_not_approved",
        "the account has not approved Sigla's trading fee. Ask the user to enable trading once in the Sigla app, then retry.",
      );
    case "apiWalletMissing":
      return fail(
        "delegation_invalid",
        "Hyperliquid no longer recognises the bot's trading key. Ask the user to turn bot trading on again on their phone (Bot settings › Trading).",
      );
    case "actionExpired":
      return fail(
        "action_expired",
        "the request expired before Hyperliquid processed it. It is safe to retry.",
      );
    case "rateLimited":
      return fail("connector_rate_limited", "Hyperliquid is rate limiting. Try again shortly.");
    case "twapMinNotional":
    case "raw":
      return fail(
        "order_rejected",
        `"${("text" in reason ? reason.text : message).slice(0, 200)}"`,
      );
  }
}

/** 按 cloid 回读到的订单（`orderStatus`）。 */
export interface ReadBackOrder {
  readonly oid: number;
  readonly status: string;
  readonly origSz: string;
  readonly sz: string;
}

/**
 * 驱逐 / 结果未知后按 cloid 回读（ADR-0218 §6）→ 结果；查无此单 → null（落 unresolved，提示用户核实，不重发）。
 * 状态取值见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid
 */
export function resultOfReadBack(
  order: ReadBackOrder | null,
  context: OutcomeContext,
): HlOrderResult | null {
  if (order === null) return null;
  const filledSize = filledSizeOf(order);
  const anyFill = filledSize !== "0";
  if (order.status === "open" || order.status === "triggered") {
    return {
      ok: true,
      status: "resting",
      oid: order.oid,
      cloid: context.cloid,
      quote: context.quote,
      message: `The order is placed and resting on the book (oid ${order.oid}).`,
    };
  }
  if (order.status === "filled" || anyFill) {
    return {
      ok: true,
      status: "filled",
      oid: order.oid,
      cloid: context.cloid,
      filledSize,
      avgPx: null,
      quote: context.quote,
      message: `Filled ${filledSize} ${context.label} (oid ${order.oid}); see hl__get_orders for the average price.`,
    };
  }
  // IOC 没吃到对手盘即撤（未成交的 canceled）；挂单后被撤的不在此列，落下面的「没执行」
  if (order.status === "canceled" && context.tif === "Ioc")
    return {
      ok: false,
      error: "no_immediate_match",
      cloid: context.cloid,
      quote: context.quote,
      message:
        "Hyperliquid cancelled the order without any fill (no liquidity within the protected price); nothing was traded.",
    };
  if (context.breakout === true && order.status === "badTriggerPxRejected")
    return {
      ok: false,
      error: BREAKOUT_UNAVAILABLE,
      cloid: context.cloid,
      quote: context.quote,
      message: "Hyperliquid rejected the breakout trigger at the current price.",
    };
  return {
    ok: false,
    error: "order_rejected",
    cloid: context.cloid,
    quote: context.quote,
    message: `Hyperliquid did not execute the order (status ${order.status}); nothing was traded.`,
  };
}

/** 发出后结论不明且按单号回读不到：不重发，请用户核实。 */
export function unresolvedResult(context: OutcomeContext): Failure {
  return {
    ok: false,
    error: "submission_unresolved",
    cloid: context.cloid,
    quote: context.quote,
    message: `The order was sent but its outcome could not be confirmed, and it was not retried. Ask the user to check their open orders and fills (client order id ${context.cloid}) before placing it again.`,
  };
}
