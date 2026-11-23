import BigNumber from "bignumber.js";

import {
  BREAKOUT_UNAVAILABLE,
  type LiveReadiness,
  type LiveWriteOutcome,
} from "@sigla/strategy/server";

import { delegationUsable, type Delegation } from "../../../domain/entities/delegation";
import type { HlCancelResult } from "../protocol/hlCancelProtocol";
import type { HlOrderResult } from "../protocol/hlOrderProtocol";
import type { HlLeverageResult } from "../protocol/hlPositionSettingsProtocol";
import type {
  HlPositionTpslLegOutcome,
  HlPositionTpslResult,
} from "../protocol/hlPositionTpslProtocol";

// 策略部署来源的写（SIGLA-2041）：写管线的结果 → strategy 的实盘写回执（契约 docs/strategy/m2-bot-seam.md §2）。HL 收下 / 成交 /
// 挂上照实回；HL 拒了回 rejected（原因给 Bot 的分类码）；发出去了却查不清回 unknown（strategy 立即暂停部署）；没发出去的（闸拒、
// 委托不在、读不到行情、意图不成立）一律 denied 带原因。

type FailureCode = Extract<HlOrderResult, { ok: false }>["error"];

/** HL 明确拒了的错误码（`resultOfRejection` / `rejectionOf` 的分类，IOC 没吃到对手盘也算）；其余失败都是没发出去。 */
const HL_REJECTIONS: ReadonlySet<string> = new Set<FailureCode>([
  "insufficient_margin",
  "below_min_notional",
  "no_immediate_match",
  "invalid_price_tick",
  "reduce_only_would_increase",
  "post_only_would_match",
  "builder_fee_not_approved",
  "delegation_invalid",
  "action_expired",
  "connector_rate_limited",
  "order_rejected",
]);

/**
 * 可能已经到了 HL、结论不明：发出后按单号也回读不出（`submission_unresolved`），或执行被驱逐打断、deadline 收口时也回读不出
 *（审批服务的 `interrupted`）。
 */
const POSSIBLY_SENT: ReadonlySet<string> = new Set(["submission_unresolved", "interrupted"]);

/** 失败的结果按错误码归：HL 拒了 / 查不清 / 没发出去。 */
function failureOutcome(error: string, cloid: string | null, main: string): LiveWriteOutcome {
  if (POSSIBLY_SENT.has(error)) return { status: "unknown", cloid: cloid ?? main };
  if (HL_REJECTIONS.has(error)) return { status: "rejected", cloid, reason: error };
  return { status: "denied", reasons: [error] };
}

/** 没发出去就收口的（闸拒、委托不在、意图不成立、审批没放行就过期）。 */
export function liveDeniedOf(reasons: readonly string[]): LiveWriteOutcome {
  return { status: "denied", reasons: [...reasons] };
}

/**
 * 下单（`main` = 这笔的单号）：成交量不足下单量记 partially_filled（IOC 部分成交）。按 cloid 回读才查到的成交没有均价
 *（`orderStatus` 不带）→ unknown，交给 strategy 按 cloid 查单、按 oid 从成交明细记账（SIGLA-2049）。
 */
export function liveOrderOutcomeOf(result: HlOrderResult, main: string): LiveWriteOutcome {
  const breakoutFallback = result.quote?.breakoutFallback;
  const detail = breakoutFallback === undefined ? {} : { breakoutFallback };
  if (!result.ok && breakoutFallback !== undefined && result.error === "no_immediate_match")
    return { status: "rejected", cloid: result.cloid, reason: BREAKOUT_UNAVAILABLE, ...detail };
  if (!result.ok && result.error === BREAKOUT_UNAVAILABLE && result.cloid !== null)
    return { status: "rejected", cloid: result.cloid, reason: BREAKOUT_UNAVAILABLE, ...detail };
  if (!result.ok) return { ...failureOutcome(result.error, result.cloid ?? null, main), ...detail };
  if (result.status === "resting")
    return { status: "resting", cloid: result.cloid, oid: result.oid, ...detail };
  if (result.avgPx === null) return { status: "unknown", cloid: result.cloid, ...detail };
  const fill = {
    cloid: result.cloid,
    oid: result.oid,
    filledSize: result.filledSize,
    avgPx: result.avgPx,
    ...detail,
  };
  return new BigNumber(result.filledSize).lt(result.quote.size)
    ? { status: "partially_filled", ...fill }
    : { status: "filled", ...fill };
}

/** 这笔写的单号：仓位级止盈 / 止损两腿各一个，`main` = 不分腿的那个（追踪止损协议不带 cloid，查不清时回它）。 */
export interface LiveExitCloids {
  readonly tp: string | null;
  readonly sl: string | null;
  readonly main: string;
}

type PlacedLeg = HlPositionTpslLegOutcome & { readonly oid: number };
const hasOid = (leg: HlPositionTpslLegOutcome): leg is PlacedLeg => leg.oid !== null;

/**
 * 仓位级止盈止损 / 追踪止损：全部挂上才是 applied，挂上的单带 oid 回（`applied.orders`）。positionTpsl 的回执只给
 * `waitingForTrigger`，oid 靠按 cloid 回读；有一条触发腿没读到 oid 就触发腿都不报，strategy 分钟对账整组认领（SIGLA-2045）。
 * 只挂上一部分（有腿被拒 / 查不清）回 unknown：strategy 不能当成已经保护上，暂停部署让所有者看过。
 */
export function liveExitOutcomeOf(
  result: HlPositionTpslResult,
  cloids: LiveExitCloids,
): LiveWriteOutcome {
  if (!result.ok) return failureOutcome(result.error, null, cloids.tp ?? cloids.sl ?? cloids.main);
  const missing = result.legs.find((leg) => leg.status !== "placed");
  if (missing !== undefined)
    return {
      status: "unknown",
      cloid: (missing.kind === "trigger" ? cloids[missing.slot] : null) ?? cloids.main,
    };
  const triggers = result.legs.filter((leg) => leg.kind === "trigger");
  const placedTriggers = triggers.filter(hasOid);
  const trailing = result.legs.filter((leg) => leg.kind === "trailing").filter(hasOid);
  return {
    status: "applied",
    orders: [
      ...(placedTriggers.length === triggers.length
        ? placedTriggers.map((leg) => ({ oid: leg.oid, cloid: cloids[leg.slot], role: leg.slot }))
        : []),
      ...trailing.map((leg) => ({ oid: leg.oid, cloid: null, role: "trailing" as const })),
    ],
  };
}

/** 调杠杆（SIGLA-2042）：HL 回 ok 就是 applied。 */
export function liveSettingOutcomeOf(result: HlLeverageResult, main: string): LiveWriteOutcome {
  return result.ok ? { status: "applied" } : failureOutcome(result.error, null, main);
}

/** 撤单：HL 受理了就是 applied（撤前已成交的由 strategy 分钟对账补记，`cancelsUnchecked`）。 */
export function liveCancelOutcomeOf(result: HlCancelResult, main: string): LiveWriteOutcome {
  return result.ok ? { status: "applied" } : failureOutcome(result.error, null, main);
}

/**
 * 给 strategy 的委托状态（spec §11.6）：在用 = active；在用的同时续签在途 = rotating（HL 按名字顶替，新 key 落账前旧 key 暂停签名，
 * 见 `signingDelegation`）；没有在用的（首次开通在途、已到期、已撤销）= inactive。`signing` = 在用的那份。
 */
export function liveDelegationOf(
  delegations: readonly Delegation[],
  nowMs: number,
): LiveReadiness["delegation"] & { readonly signing: Delegation | null } {
  const own = delegations.filter((delegation) => delegation.venue === "hl");
  const usable = own.find((delegation) => delegationUsable(delegation, nowMs));
  if (usable === undefined) return { status: "inactive", validUntil: null, signing: null };
  const rotating = own.some((delegation) => delegation.status === "submitted");
  return {
    status: rotating ? "rotating" : "active",
    validUntil: usable.validUntil,
    signing: usable,
  };
}
