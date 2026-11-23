/**
 * PositionTpsl —— 持仓 TP/SL 表单草稿 → HL trigger order 写侧意图。
 *
 * 业务依据：
 * - HL TP/SL 用 mark price 触发；
 * - Market TP/SL 有 10% slippage tolerance；
 * - Position form 默认整仓，指定 size 后变为 fixed-sized。
 *
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";
import { POSITION_TPSL_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { computeMarketLimitPrice, type Side } from "../../domain/calculators/marketOrder";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { Position } from "../../domain/entities/Position";
import type { OrderTypeTab } from "../../domain/value-objects/orderDraftTypes";

export type PositionTpslMode = "entire" | "fixed";
export type PositionTpslOrderType = Extract<OrderTypeTab, "market" | "limit">;
export type PositionTpslKind = "tp" | "sl";
export type PositionTpslGrouping = "normalTpsl" | "positionTpsl";

export interface PositionTpslLegDraft {
  readonly enabled: boolean;
  readonly orderType: PositionTpslOrderType;
  readonly triggerPrice: string;
  readonly limitPrice: string;
}

export interface PositionTpslDraft {
  readonly mode: PositionTpslMode;
  readonly fixedSize: string;
  readonly tp: PositionTpslLegDraft;
  readonly sl: PositionTpslLegDraft;
}

export type PositionTpslBlocker =
  | "flatPosition"
  | "missingLeg"
  | "missingFixedSize"
  | "invalidFixedSize"
  | "fixedSizeExceedsPosition"
  | "missingTriggerPrice"
  | "invalidTriggerPrice"
  | "missingLimitPrice"
  | "invalidLimitPrice"
  | "immediateTriggerRisk";

export interface PositionTpslOrderRequest {
  readonly side: Side;
  readonly size: string;
  readonly price: string;
  readonly triggerPrice: string;
  readonly isMarket: boolean;
  readonly tpsl: PositionTpslKind;
}

export interface PositionTpslAssessment {
  readonly canSubmit: boolean;
  readonly blockers: ReadonlyArray<PositionTpslBlocker>;
  readonly grouping: PositionTpslGrouping | null;
  readonly orders: ReadonlyArray<PositionTpslOrderRequest>;
}

export interface PositionTpslContext {
  readonly position: Position;
  readonly market: PerpMarket;
  /** mark price 用于提前拦截“确认即触发”的风险；缺省时不臆造。 */
  readonly markPrice?: string;
}

function enabledLegs(
  draft: PositionTpslDraft,
): ReadonlyArray<[PositionTpslKind, PositionTpslLegDraft]> {
  const legs: Array<[PositionTpslKind, PositionTpslLegDraft]> = [];
  if (draft.tp.enabled) legs.push(["tp", draft.tp]);
  if (draft.sl.enabled) legs.push(["sl", draft.sl]);
  return legs;
}

/** TP/SL 腿的方向 = 平掉该持仓的方向；价格规整据此定向（事实源在 `Position.exitSide`）。 */
export function positionTpslExitSide(position: Position): Side {
  return position.exitSide;
}

/**
 * 触发价是否已被 mark 越过（会立即成交）——TP/SL 合法性的**唯一** HL 判据（vs mark，不 vs
 * entry）。HL 文档：「The mark price is used to trigger TP/SL orders.」+「dragging in a way that
 * causes the order to immediately execute will lead to an error.」故仅拦「相对当前价放错边」，不
 * 拦「相对开仓价」（后者会误杀锁利止损 / 减亏 TP 等 HL 本就允许的正当单）。
 * leg 编辑器的 inline 提示与本 assessment 共用此谓词，单一真相源。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl
 */
export function wouldTpslTriggerImmediately(
  position: Position,
  kind: PositionTpslKind,
  triggerPrice: string,
  markPrice?: string,
): boolean {
  if (markPrice === undefined) return false;
  const trigger = safeBN(triggerPrice);
  const mark = safeBN(markPrice);
  if (!trigger.isPositive() || !mark.isPositive()) return false;
  if (position.isLong) {
    return kind === "tp" ? mark.gte(trigger) : mark.lte(trigger);
  }
  return kind === "tp" ? mark.lte(trigger) : mark.gte(trigger);
}

function fixedSizeBlockers(
  draft: PositionTpslDraft,
  ctx: PositionTpslContext,
): ReadonlyArray<PositionTpslBlocker> {
  if (draft.mode !== "fixed") return [];
  if (draft.fixedSize === "") return ["missingFixedSize"];
  const size = safeBN(draft.fixedSize);
  if (!size.isPositive() || !ctx.market.isValidSizeLot(draft.fixedSize))
    return ["invalidFixedSize"];
  if (size.gt(ctx.position.absSize)) return ["fixedSizeExceedsPosition"];
  return [];
}

function orderSize(draft: PositionTpslDraft, ctx: PositionTpslContext): string {
  if (draft.mode === "entire") return "0";
  return ctx.market.formatSize(draft.fixedSize);
}

export function positionTpslDefaultFixedSize(ctx: PositionTpslContext): string {
  return ctx.market.formatSize(ctx.position.absSize);
}

export function positionTpslFixedSizeToPercent(fixedSize: string, position: Position): BigNumber {
  const size = safeBN(fixedSize);
  if (!size.isFinite() || size.lte(0) || position.absSize.lte(0)) return new BigNumber(0);
  return BigNumber.min(100, size.div(position.absSize).times(100));
}

export function positionTpslFixedSizeFromPercent(
  percent: number,
  ctx: PositionTpslContext,
): string {
  const pct = BigNumber.min(100, BigNumber.max(0, new BigNumber(percent)));
  if (!pct.isFinite() || pct.lte(0) || ctx.position.absSize.lte(0)) return "";
  const size = ctx.position.absSize.times(pct).div(100);
  const rounded = ctx.market.roundSizeToLot(size);
  if (rounded.lte(0)) return "";
  return ctx.market.formatSize(rounded);
}

function legBlockers(
  kind: PositionTpslKind,
  leg: PositionTpslLegDraft,
  ctx: PositionTpslContext,
): ReadonlyArray<PositionTpslBlocker> {
  const blockers: PositionTpslBlocker[] = [];
  if (leg.triggerPrice === "") {
    blockers.push("missingTriggerPrice");
  } else if (
    !ctx.market.isValidPriceTick(leg.triggerPrice) ||
    !safeBN(leg.triggerPrice).isPositive()
  ) {
    blockers.push("invalidTriggerPrice");
  } else if (wouldTpslTriggerImmediately(ctx.position, kind, leg.triggerPrice, ctx.markPrice)) {
    blockers.push("immediateTriggerRisk");
  }

  if (leg.orderType === "limit") {
    if (leg.limitPrice === "") {
      blockers.push("missingLimitPrice");
    } else if (
      !ctx.market.isValidPriceTick(leg.limitPrice) ||
      !safeBN(leg.limitPrice).isPositive()
    ) {
      blockers.push("invalidLimitPrice");
    }
  }

  return blockers;
}

function buildOrder(
  kind: PositionTpslKind,
  leg: PositionTpslLegDraft,
  draft: PositionTpslDraft,
  ctx: PositionTpslContext,
): PositionTpslOrderRequest {
  const side = positionTpslExitSide(ctx.position);
  return {
    side,
    size: orderSize(draft, ctx),
    price:
      leg.orderType === "market"
        ? computeMarketLimitPrice(
            ctx.market,
            side,
            leg.triggerPrice,
            POSITION_TPSL_MAX_SLIPPAGE_BPS,
          )
        : ctx.market.roundToValidTick(leg.limitPrice, side),
    // 触发价会真挂上链（归「协议量化」门，ADR-0134 决策 1）——按**退出方向**规整，
    // 与该腿自己的 side 一致，不是持仓方向。
    triggerPrice: ctx.market.roundToValidTick(leg.triggerPrice, side),
    isMarket: leg.orderType === "market",
    tpsl: kind,
  };
}

export function assessPositionTpslDraft(
  draft: PositionTpslDraft,
  ctx: PositionTpslContext,
): PositionTpslAssessment {
  const blockers: PositionTpslBlocker[] = [];
  const legs = enabledLegs(draft);

  if (ctx.position.isFlat) blockers.push("flatPosition");
  if (legs.length === 0) blockers.push("missingLeg");
  blockers.push(...fixedSizeBlockers(draft, ctx));

  for (const [kind, leg] of legs) {
    blockers.push(...legBlockers(kind, leg, ctx));
  }

  if (blockers.length > 0) {
    return { canSubmit: false, blockers, grouping: null, orders: [] };
  }

  return {
    canSubmit: true,
    blockers,
    // 给已有持仓挂 TP/SL 一律 positionTpsl（无 main order）：entire size=0 整仓跟随、
    // fixed size=fixedSize 固定量。normalTpsl 是 OCO 需主订单打头（HL：「Main order cannot
    // be trigger order」），不适用于已有持仓——之前 fixed 误用 normalTpsl 才报错。
    grouping: "positionTpsl",
    orders: legs.map(([kind, leg]) => buildOrder(kind, leg, draft, ctx)),
  };
}
