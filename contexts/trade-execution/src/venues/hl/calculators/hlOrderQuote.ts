import BigNumber from "bignumber.js";

import { ratioToPct, toUsd } from "@sigla/agent-tooling";
import { formatHlSize, roundHlPriceTo, safeBN, type Numeric } from "@sigla/shared-kernel/server";
import { TRIGGER_MARKET_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel/server";

import type {
  HlOrderIntent,
  HlOrderMarketType,
  HlOrderQuote,
  HlOrderSide,
  HlOrderTif,
} from "../protocol/hlOrderProtocol";

// 报价归一 `PricedIntent`（ADR-0218 §1 第 2 段，SIGLA-1832）：意图 + 现读行情 → 发给 HL 的 wire 订单 + 展示快照。纯函数、
// BigNumber 全程（铁律 3）。价格规则：5 位有效数字且 ≤ MAX_DECIMALS − szDecimals 位小数（perp 6 / spot 8），整数价恒合法；
// 数量截到 szDecimals（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size）。
// 取整一律向**对用户保守**的方向：买价 floor、卖价 ceil（`roundHlPriceTo`），数量 floor。

/**
 * 市价单的价格保护：IOC 限价 = mark × (1 ± 3%)（买加卖减）。取 3% 与 HL TWAP 单片滑点上限同值
 *（https://hyperliquid.gitbook.io/hyperliquid-docs/trading/twap）；最终默认值由 SIGLA-1833 定稿回写 spec §3。
 */
export const MARKET_ORDER_SLIPPAGE = "0.03";

/** 报价用到的市场事实（application 从 perps / spot `/server` 门的读里拼）。 */
export interface HlOrderMarket {
  readonly marketType: HlOrderMarketType;
  /** HL wire coin（perp ticker / spot `@N`）。 */
  readonly coin: string;
  /** `/exchange` 的 asset id：perp = 主 DEX universe 下标，spot = 10000 + spot index。 */
  readonly assetId: number;
  readonly szDecimals: number;
  readonly markPx: string;
  readonly midPx?: string | null;
}

/** perp 才有：该币当前杠杆与该方向可开量（base，已按限价口径换算）。 */
export interface HlOrderCapacity {
  readonly leverage: number;
  readonly maxSize: string;
}

export type HlOrderLegType =
  | { readonly limit: { readonly tif: HlOrderTif } }
  | {
      readonly trigger: {
        readonly isMarket: boolean;
        readonly triggerPx: string;
        readonly tpsl: "tp" | "sl";
      };
    };

export interface HlOrderWireLeg {
  readonly isBuy: boolean;
  readonly px: string;
  readonly sz: string;
  readonly reduceOnly: boolean;
  readonly type: HlOrderLegType;
}

/** 一次 `order` action 的内容（cloid / builder / nonce 归执行适配器）。首腿是主单。 */
export interface HlOrderWire {
  readonly asset: number;
  readonly grouping: "na" | "normalTpsl";
  readonly legs: readonly HlOrderWireLeg[];
}

export type HlOrderQuoteResult =
  | { readonly ok: true; readonly quote: HlOrderQuote; readonly wire: HlOrderWire }
  | {
      readonly ok: false;
      readonly error: "invalid_input" | "connector_unavailable";
      readonly breakoutUnavailable?: true;
      readonly message: string;
    };

export function quoteHlOrder(
  intent: HlOrderIntent,
  market: HlOrderMarket,
  capacity: HlOrderCapacity | null,
  asOf: string,
): HlOrderQuoteResult {
  const mark = safeBN(market.markPx);
  if (!mark.isFinite() || !mark.gt(0))
    return { ok: false, error: "connector_unavailable", message: "no live price for this market" };

  const { side, marketType } = intent;
  const takeProfit = intent.triggerKind === "tp";
  const sign = side === "buy" ? 1 : -1;
  let price: string;
  let triggerPx: string | null = null;
  let crossed = false;
  try {
    if (intent.triggerPx !== undefined) {
      triggerPx = roundHlPriceTo(
        intent.triggerPx,
        market.szDecimals,
        takeProfit ? side : side === "buy" ? "sell" : "buy",
        marketType,
      );
      const trigger = safeBN(triggerPx);
      const beyond = (reference: BigNumber) =>
        (side === "buy") !== takeProfit ? reference.gte(trigger) : reference.lte(trigger);
      crossed = beyond(mark);
      // mark 尚未到价而 mid 已越过时，HL 可能拒绝这个方向的触发单。
      if (!crossed && beyond(safeBN(market.midPx ?? market.markPx)))
        return {
          ok: false,
          error: "invalid_input",
          ...(takeProfit ? {} : { breakoutUnavailable: true }),
          message: `the mid has crossed the ${takeProfit ? "take profit" : "breakout"} price before the mark`,
        };
    }
    const slippage =
      triggerPx === null
        ? safeBN(MARKET_ORDER_SLIPPAGE)
        : safeBN(TRIGGER_MARKET_MAX_SLIPPAGE_BPS).div(10_000);
    const rawPrice =
      intent.orderType === "limit"
        ? safeBN(intent.limitPx)
        : safeBN(crossed ? market.markPx : (triggerPx ?? market.markPx)).times(
            slippage.times(sign).plus(1),
          );
    price = roundHlPriceTo(rawPrice, market.szDecimals, side, marketType);
  } catch {
    return { ok: false, error: "invalid_input", message: "the price is too small for this market" };
  }
  // 参考价用于数量与名义价值；独立突破市价单以触发价为锚。
  const reference =
    intent.orderType === "limit"
      ? safeBN(price)
      : safeBN(crossed ? market.markPx : (triggerPx ?? market.markPx));

  let size: string;
  try {
    size = formatHlSize(
      intent.size === null ? safeBN(intent.notionalUsd).div(reference) : safeBN(intent.size),
      market.szDecimals,
    );
  } catch {
    return {
      ok: false,
      error: "invalid_input",
      message: `the size is below the smallest lot (${market.szDecimals} decimals) of this market`,
    };
  }

  const triggers = triggerLegs(intent, reference, size, market);
  if (!triggers.ok) return triggers;

  const openingSize =
    intent.reversalSize === undefined ? null : safeBN(size).minus(intent.reversalSize);
  if (openingSize !== null && !openingSize.gt(0))
    return {
      ok: false,
      error: "invalid_input",
      message: "the new position is below the smallest lot",
    };

  // 市价保护由服务端计算；用户给的突破限价只量相对触发价的额外偏离。
  const protectionReference = triggerPx === null ? mark : safeBN(triggerPx);
  const adverse = safeBN(price).minus(protectionReference).times(sign).div(protectionReference);
  const quote: HlOrderQuote = {
    asOf,
    markPx: mark.toFixed(),
    price,
    size,
    notionalUsd: toUsd(safeBN(size).times(reference)),
    adverseDeviationPct: ratioToPct(adverse),
    ...(triggerPx === null || takeProfit ? {} : { breakoutTriggerPx: triggerPx }),
    ...(crossed && !takeProfit ? { breakoutFallback: "trigger_already_crossed" as const } : {}),
    ...(openingSize === null ? {} : { openingNotionalUsd: toUsd(openingSize.times(reference)) }),
    leverage: capacity?.leverage ?? null,
    maxSize: capacity === null ? null : safeBN(capacity.maxSize).toFixed(),
    tpTriggerPx: triggers.tp,
    slTriggerPx: triggers.sl,
  };
  const main: HlOrderWireLeg = {
    isBuy: side === "buy",
    px: price,
    sz: size,
    reduceOnly: intent.reduceOnly,
    type:
      triggerPx === null || crossed
        ? { limit: { tif: intent.orderType === "market" ? "Ioc" : intent.tif } }
        : {
            trigger: {
              triggerPx,
              isMarket: intent.orderType === "market",
              tpsl: intent.triggerKind ?? "sl",
            },
          },
  };
  return {
    ok: true,
    quote,
    wire: {
      asset: market.assetId,
      grouping: triggers.legs.length > 0 ? "normalTpsl" : "na",
      legs: [main, ...triggers.legs],
    },
  };
}

/**
 * 平仓数量（SIGLA-1836）= |仓位| × 比例（报价时再按 `szDecimals` 向下截断：部分平仓不会多平，全平时 |仓位| 本就在 lot 上）。
 * 批准时给 `confirmedSize`（确认卡上那一刻的数量）封顶：仓位在确认前长大了也只平用户看到的那么多，绝不多平。
 */
export function closeSizeOf(
  absPositionSize: Numeric,
  fraction: string,
  confirmedSize: string | null = null,
): string {
  const size = safeBN(absPositionSize).times(safeBN(fraction));
  return confirmedSize === null
    ? size.toFixed()
    : BigNumber.min(size, safeBN(confirmedSize)).toFixed();
}

/**
 * 价格从 `from` 到 `to` 对该方向的不利变动（买单涨 / 卖单跌为正），百分数 4 位。批准时量 mark 相对确认卡那一刻的漂移。
 */
export function adverseMovePct(side: HlOrderSide, from: string, to: string): string {
  const base = safeBN(from);
  if (!base.gt(0)) return ratioToPct(0);
  return ratioToPct(
    safeBN(to)
      .minus(base)
      .times(side === "buy" ? 1 : -1)
      .div(base),
  );
}

/**
 * 随单 TP / SL（perp）：反向、reduce-only、整单数量、市价触发；触发后的保护限价同市价单（平多 = 卖：触发价 × (1 − 3%)）。
 * 多单止盈须高于入场参考价、止损须低于；空单相反——方向反了 HL 会立即触发，按入参错误拒。
 */
function triggerLegs(
  intent: HlOrderIntent,
  reference: BigNumber,
  size: string,
  market: HlOrderMarket,
):
  | {
      readonly ok: true;
      readonly legs: HlOrderWireLeg[];
      readonly tp: string | null;
      readonly sl: string | null;
    }
  | { readonly ok: false; readonly error: "invalid_input"; readonly message: string } {
  const closeSide: HlOrderSide = intent.side === "buy" ? "sell" : "buy";
  const closeSign = closeSide === "buy" ? 1 : -1;
  const slippage = safeBN(MARKET_ORDER_SLIPPAGE);
  const legs: HlOrderWireLeg[] = [];
  const out: { tp: string | null; sl: string | null } = { tp: null, sl: null };
  for (const tpsl of ["tp", "sl"] as const) {
    const raw = tpsl === "tp" ? intent.tpTriggerPx : intent.slTriggerPx;
    if (raw === null) continue;
    let triggerPx: string;
    let px: string;
    try {
      triggerPx = roundHlPriceTo(raw, market.szDecimals, closeSide, market.marketType);
      px = roundHlPriceTo(
        safeBN(triggerPx).times(new BigNumber(1).plus(slippage.times(closeSign))),
        market.szDecimals,
        closeSide,
        market.marketType,
      );
    } catch {
      return { ok: false, error: "invalid_input", message: `the ${tpsl} price is too small` };
    }
    // 多单：tp 在上、sl 在下；空单反过来
    const above = safeBN(triggerPx).gt(reference);
    const wantsAbove = (tpsl === "tp") === (intent.side === "buy");
    if (above !== wantsAbove || safeBN(triggerPx).eq(reference))
      return {
        ok: false,
        error: "invalid_input",
        // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- 给模型的英文错误说明，不是用户界面展示位
        message: `the ${tpsl === "tp" ? "take-profit" : "stop-loss"} trigger must be ${wantsAbove ? "above" : "below"} the entry price ${reference.toFixed()}`,
      };
    out[tpsl] = triggerPx;
    legs.push({
      isBuy: closeSide === "buy",
      px,
      sz: size,
      reduceOnly: true,
      type: { trigger: { isMarket: true, triggerPx, tpsl } },
    });
  }
  return { ok: true, legs, ...out };
}
