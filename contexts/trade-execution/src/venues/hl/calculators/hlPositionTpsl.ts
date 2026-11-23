import BigNumber from "bignumber.js";

import { trailingRetracementWire } from "@sigla/perps/server";
import { formatHlSize, roundHlPriceTo, safeBN } from "@sigla/shared-kernel/server";
import { POSITION_TPSL_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel/server";

import type { HlOrderSide } from "../protocol/hlOrderProtocol";
import type {
  HlPositionStop,
  HlPositionTpslIntent,
  HlPositionTpslQuote,
  HlPositionTpslReplaced,
} from "../protocol/hlPositionTpslProtocol";
import type { HlOrderWireLeg } from "./hlOrderQuote";

// 仓位止盈止损的纯函数（SIGLA-1837，spec §6.2）：建意图时快照要替换的旧单、报价成 wire（`positionTpsl` 触发腿 + `trailingStop`）。
// BigNumber 全程（铁律 3）；价格规则同下单：5 位有效数字、≤ 6 − szDecimals 位小数，取整向对用户保守的方向（平仓方向）。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-trailing-stop-order ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size · 实测 docs/spikes/hl-modify-trailing-tpsl/FINDINGS.md

/** trailing 百分比回撤 wire 只有 4 位小数（`"2.0000%"`，SIGLA-540 实测）。 */
const TRAILING_PCT_MAX_DECIMALS = 4;

/** 现有挂单里与「整仓 TP/SL」相关的字段（`frontendOpenOrders`）。 */
export interface PositionTpslOpenOrder {
  readonly oid: number;
  readonly coin: string;
  readonly orderType: string;
  readonly sz: string;
  readonly reduceOnly: boolean;
  readonly isPositionTpsl: boolean;
  /** 触发价（HL 原值；trailing 未激活为 "0.0"）。 */
  readonly triggerPx: string;
}

function isTrailing(order: PositionTpslOpenOrder): boolean {
  return order.orderType.startsWith("Trailing");
}

function slotOf(order: PositionTpslOpenOrder): "tp" | "sl" | null {
  if (order.orderType.startsWith("Take Profit")) return "tp";
  if (order.orderType.startsWith("Stop") || isTrailing(order)) return "sl";
  return null;
}

/**
 * 这次设置要替换的旧单：整仓 TP（`isPositionTpsl` 且 size 0，设 tp 时）；整仓 SL + 该币 reduce-only trailing（设 sl 时）。固定数量的
 * TP/SL、随单附带的腿不动。按 oid 升序。HL 重复下整仓 TP/SL 不会替换（实测并存），故「设置」由这里显式撤旧。
 */
export function replacedOrdersOf(
  open: readonly PositionTpslOpenOrder[],
  coin: string,
  slots: { readonly tp: boolean; readonly sl: boolean },
): HlPositionTpslReplaced[] {
  return open
    .flatMap((order): HlPositionTpslReplaced[] => {
      if (order.coin !== coin) return [];
      const slot = slotOf(order);
      if (slot === null || !slots[slot]) return [];
      const wholePosition = order.isPositionTpsl && safeBN(order.sz).isZero();
      if (!wholePosition && !(isTrailing(order) && order.reduceOnly)) return [];
      const trigger = safeBN(order.triggerPx);
      return [
        {
          oid: order.oid,
          slot,
          orderType: order.orderType,
          triggerPx: trigger.gt(0) ? order.triggerPx : null,
        },
      ];
    })
    .sort((a, b) => a.oid - b.oid);
}

/** 报价用到的市场与仓位事实。 */
export interface PositionTpslMarket {
  readonly assetId: number;
  readonly szDecimals: number;
  readonly markPx: string;
}

export interface PositionTpslPosition {
  readonly absSize: string;
  /** 平仓方向（多仓 = sell）。 */
  readonly exitSide: HlOrderSide;
  readonly entryPx: string | null;
}

/** trailingStop action 的内容（签名键序归执行适配器）。 */
export interface HlTrailingStopWire {
  readonly asset: number;
  readonly isBuy: boolean;
  readonly sz: string;
  readonly reduceOnly: true;
  readonly retracement: { readonly pct: string } | { readonly px: string };
  readonly activationPx: string | null;
}

export interface HlPositionTpslWire {
  readonly asset: number;
  /** `positionTpsl` 组的触发腿（size "0" = 跟随整仓）：tp 在前、sl 在后；空 = 不发 `order`。 */
  readonly legs: readonly (HlOrderWireLeg & { readonly slot: "tp" | "sl" })[];
  readonly trailing: HlTrailingStopWire | null;
}

export type PositionTpslQuoteResult =
  | { readonly ok: true; readonly quote: HlPositionTpslQuote; readonly wire: HlPositionTpslWire }
  | {
      readonly ok: false;
      readonly error:
        "no_position" | "price_would_cross" | "invalid_input" | "connector_unavailable";
      readonly message: string;
    };

/**
 * 触发价对 mark 已在「会立即成交」一侧（实测 HL 不拒、直接市价平掉）：平多（卖）tp 须高于 mark、sl 须低于；平空相反。
 */
export function tpslWouldFire(
  slot: "tp" | "sl",
  exitSide: HlOrderSide,
  triggerPx: string,
  markPx: string,
): boolean {
  const trigger = safeBN(triggerPx);
  const mark = safeBN(markPx);
  const wantsAbove = (slot === "tp") === (exitSide === "sell");
  return wantsAbove ? !trigger.gt(mark) : !trigger.lt(mark);
}

/**
 * trailing 激活价已越过（实测：卖 = mark ≥ 它即激活，买 = mark ≤ 它；下单时已满足即立即激活，与不给等价）。要求它在盈利一侧，
 * 否则让模型省略——确认卡不会印一个「等到 X 才开始」却其实已经在追踪的价。
 */
export function activationAlreadyReached(
  exitSide: HlOrderSide,
  activationPx: string,
  markPx: string,
): boolean {
  const activation = safeBN(activationPx);
  const mark = safeBN(markPx);
  return exitSide === "sell" ? !activation.gt(mark) : !activation.lt(mark);
}

function roundExit(raw: string | BigNumber, szDecimals: number, exitSide: HlOrderSide): string {
  return roundHlPriceTo(raw, szDecimals, exitSide, "perp");
}

function retracementOf(
  stop: Extract<HlPositionStop, { kind: "trailing" }>,
  market: PositionTpslMarket,
):
  | { readonly ok: true; readonly wire: { readonly pct: string } | { readonly px: string } }
  | { readonly ok: false; readonly message: string } {
  const value = safeBN(stop.retracement.value);
  if (stop.retracement.kind === "pct") {
    if ((value.decimalPlaces() ?? 0) > TRAILING_PCT_MAX_DECIMALS)
      return { ok: false, message: "the trailing pct has more than 4 decimals" };
    return {
      ok: true,
      wire: trailingRetracementWire({ kind: "percent", percent: stop.retracement.value }),
    };
  }
  if (!value.lt(safeBN(market.markPx)))
    return { ok: false, message: "the trailing px distance must be below the mark price" };
  if ((value.decimalPlaces() ?? 0) > 6 - market.szDecimals)
    return {
      ok: false,
      message: `the trailing px distance has more than ${String(6 - market.szDecimals)} decimals`,
    };
  return {
    ok: true,
    wire: trailingRetracementWire({ kind: "absolute", priceDelta: stop.retracement.value }),
  };
}

/**
 * 意图 + 现读仓位 / mark → wire + 展示快照。仓位没了 / 方向翻了 → `no_position`；触发价会立即成交、激活价已越过 →
 * `price_would_cross`（建意图时回给模型；批准时由管线映射成 `price_moved`）。
 */
export function quotePositionTpsl(
  intent: HlPositionTpslIntent,
  market: PositionTpslMarket,
  position: PositionTpslPosition | null,
  asOf: string,
): PositionTpslQuoteResult {
  const mark = safeBN(market.markPx);
  if (!mark.isFinite() || !mark.gt(0))
    return { ok: false, error: "connector_unavailable", message: "no live price for this market" };
  if (position === null || position.exitSide !== intent.side || !safeBN(position.absSize).gt(0))
    return {
      ok: false,
      error: "no_position",
      message: `there is no open ${intent.label} position`,
    };
  const exitSide = position.exitSide;
  const slippage = safeBN(POSITION_TPSL_MAX_SLIPPAGE_BPS).div(10_000);
  const exitSign = exitSide === "buy" ? 1 : -1;
  const legs: (HlOrderWireLeg & { readonly slot: "tp" | "sl" })[] = [];
  const triggers: { tp: string | null; sl: string | null } = { tp: null, sl: null };
  const requested = {
    tp: intent.tpTriggerPx,
    sl: intent.sl?.kind === "trigger" ? intent.sl.triggerPx : null,
  };
  try {
    for (const slot of ["tp", "sl"] as const) {
      const raw = requested[slot];
      if (raw === null) continue;
      const triggerPx = roundExit(raw, market.szDecimals, exitSide);
      if (tpslWouldFire(slot, exitSide, triggerPx, market.markPx))
        return {
          ok: false,
          error: "price_would_cross",
          // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- 给模型的英文错误说明，不是用户界面展示位
          message: `the ${slot === "tp" ? "take-profit" : "stop-loss"} trigger ${triggerPx} would fire immediately at the mark price ${mark.toFixed()}; for a ${exitSide === "sell" ? "long" : "short"} it must be ${(slot === "tp") === (exitSide === "sell") ? "above" : "below"} the mark`,
        };
      triggers[slot] = triggerPx;
      legs.push({
        slot,
        isBuy: exitSide === "buy",
        px: roundExit(
          safeBN(triggerPx).times(new BigNumber(1).plus(slippage.times(exitSign))),
          market.szDecimals,
          exitSide,
        ),
        // size 0 = 跟随整仓（HL `positionTpsl` 语义）
        sz: "0",
        reduceOnly: true,
        type: { trigger: { isMarket: true, triggerPx, tpsl: slot } },
      });
    }
  } catch {
    return { ok: false, error: "invalid_input", message: "the trigger price is too small" };
  }

  let trailing: HlTrailingStopWire | null = null;
  let activationPx: string | null = null;
  if (intent.sl?.kind === "trailing") {
    const retracement = retracementOf(intent.sl, market);
    if (!retracement.ok) return { ok: false, error: "invalid_input", message: retracement.message };
    if (intent.sl.activationPx !== null) {
      try {
        activationPx = roundExit(intent.sl.activationPx, market.szDecimals, exitSide);
      } catch {
        return { ok: false, error: "invalid_input", message: "the activation price is too small" };
      }
      if (activationAlreadyReached(exitSide, activationPx, market.markPx))
        return {
          ok: false,
          error: "price_would_cross",
          // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- 给模型的英文错误说明，不是用户界面展示位
          message: `the activation price ${activationPx} is already reached at the mark price ${mark.toFixed()} (for a ${exitSide === "sell" ? "long it must be above" : "short it must be below"} the mark); omit activationPx to start trailing now`,
        };
    }
    let sz: string;
    try {
      sz = formatHlSize(position.absSize, market.szDecimals);
    } catch {
      return { ok: false, error: "no_position", message: "the position is below one lot" };
    }
    trailing = {
      asset: market.assetId,
      isBuy: exitSide === "buy",
      sz,
      reduceOnly: true,
      retracement: retracement.wire,
      activationPx,
    };
  }

  return {
    ok: true,
    quote: {
      asOf,
      markPx: mark.toFixed(),
      entryPx: position.entryPx,
      positionSize: safeBN(position.absSize).toFixed(),
      tpTriggerPx: triggers.tp,
      slTriggerPx: triggers.sl,
      activationPx,
    },
    wire: { asset: market.assetId, legs, trailing },
  };
}

/** 「新的下成了再撤旧的」：某个槽位的新单挂上了，才撤该槽位的旧单。 */
export function replacedToCancel(
  replaces: readonly HlPositionTpslReplaced[],
  placedSlots: ReadonlySet<"tp" | "sl">,
): HlPositionTpslReplaced[] {
  return replaces.filter((order) => placedSlots.has(order.slot));
}
