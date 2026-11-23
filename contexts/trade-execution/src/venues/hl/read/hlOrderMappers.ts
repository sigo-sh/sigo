import { hlDecimal, passesSymbolWhitelist } from "@sigla/agent-tooling";
import type { OpenOrder, UserFill } from "@sigla/perps/server";
import type { SpotFillFields, SpotOrderSnapshot, SpotTwapSliceFillDto } from "@sigla/spot/server";

import { summarizeTwapSlices } from "../calculators/twapProgress";
import type { HlCardOrder, HlCardTwap } from "../tools/hlCards";
import type { HlMarketType } from "../tools/hlMarkets";
import { HL_RUNNING_TWAP_STATUSES, type HlOrderRow, type HlTwapRow } from "../tools/hlOrders";
import type { HlFillRow } from "../tools/hlTradeHistory";

// `hl__get_orders` / `hl__get_trade_history` 的实体 → 输出行映射（`HlReadService` 的纯函数部分）。只挑字段、落精度、排序与
// 去重；派生（TWAP 进度、按币聚合）来自 domain 公式。

const MINUTE_MS = 60_000;

/** spot pair 的 token 名（HIP-1 `name`，(b) 级）；perp 两者 null。 */
export interface MarketSymbols {
  readonly base: string | null;
  readonly quote: string | null;
}

export const NO_SYMBOLS: MarketSymbols = { base: null, quote: null };

const iso = (time: number): string => new Date(time).toISOString();

/** HL 非触发单的 `triggerCondition` 是 `"N/A"`、`triggerPx` 是 `"0.0"`：此时两者都出 null。 */
function triggerOf(isTrigger: boolean, triggerPx: string, triggerCondition: string) {
  return isTrigger
    ? { triggerPx: hlDecimal(triggerPx), triggerCondition }
    : { triggerPx: null, triggerCondition: null };
}

/** 一次订单状态（挂单 = `open` @ 下单时刻；历史 / 单查 = HL 状态事件）。 */
export interface OrderStatusOf {
  readonly status: string;
  readonly statusTimestamp: number;
}

export function perpOrderRow(order: OpenOrder, state: OrderStatusOf): HlOrderRow {
  return {
    marketType: "perp",
    coin: order.coin,
    ...NO_SYMBOLS,
    oid: order.oid,
    cloid: order.cloid ?? null,
    side: order.side,
    orderType: order.orderType,
    tif: order.tif,
    limitPx: hlDecimal(order.limitPx),
    size: hlDecimal(order.sz),
    originalSize: hlDecimal(order.origSz),
    ...triggerOf(order.triggerCondition !== "N/A", order.triggerPx, order.triggerCondition),
    reduceOnly: order.reduceOnly,
    isPositionTpsl: order.isPositionTpsl,
    placedAt: iso(order.timestamp),
    status: state.status,
    statusAt: iso(state.statusTimestamp),
    tpsl: (order.attachedTpslLegs ?? []).map((leg) => ({
      orderType: leg.orderType,
      triggerCondition: leg.triggerCondition,
      triggerPx: hlDecimal(leg.triggerPx),
      limitPx: hlDecimal(leg.limitPx),
      size: hlDecimal(leg.sz),
    })),
  };
}

export function spotOrderRow(
  order: SpotOrderSnapshot,
  state: OrderStatusOf,
  symbols: MarketSymbols,
): HlOrderRow {
  return {
    marketType: "spot",
    coin: order.coin,
    ...symbols,
    oid: order.oid,
    cloid: order.cloid,
    side: order.side,
    orderType: order.orderType,
    tif: order.tif,
    limitPx: hlDecimal(order.limitPx),
    size: hlDecimal(order.sz),
    originalSize: hlDecimal(order.origSz),
    ...triggerOf(order.isTrigger, order.triggerPx, order.triggerCondition),
    reduceOnly: order.reduceOnly,
    isPositionTpsl: order.isPositionTpsl,
    placedAt: iso(order.timestamp),
    status: state.status,
    statusAt: iso(state.statusTimestamp),
    tpsl: [],
  };
}

/** 历史订单是「每个状态事件一条」：每个 oid 只留最新那条，按状态时间倒序（新在前）。 */
export function latestPerOrder<T extends { readonly oid: number; readonly statusAt: string }>(
  rows: ReadonlyArray<T>,
): T[] {
  const byOid = new Map<number, T>();
  for (const row of rows) {
    const seen = byOid.get(row.oid);
    if (seen === undefined || row.statusAt > seen.statusAt) byOid.set(row.oid, row);
  }
  return [...byOid.values()].sort(newestFirst);
}

/** 挂单按下单时间倒序；同刻按 oid 倒序（稳定）。 */
export function newestPlacedFirst(a: HlOrderRow, b: HlOrderRow): number {
  return a.placedAt === b.placedAt ? b.oid - a.oid : a.placedAt < b.placedAt ? 1 : -1;
}

function newestFirst(
  a: { readonly oid: number; readonly statusAt: string },
  b: { readonly oid: number; readonly statusAt: string },
): number {
  return a.statusAt === b.statusAt ? b.oid - a.oid : a.statusAt < b.statusAt ? 1 : -1;
}

/** `twapHistory` 一条事件的最小面（perps / spot DTO 共形）。 */
export interface TwapEventLike {
  readonly time: number;
  readonly status: string;
  readonly twapId?: number;
  readonly state: {
    readonly coin: string;
    readonly side: "buy" | "sell";
    readonly sz: string;
    readonly minutes: number;
    readonly randomize: boolean;
    readonly reduceOnly?: boolean;
    readonly timestamp: number;
  };
}

const RUNNING: ReadonlySet<string> = new Set(HL_RUNNING_TWAP_STATUSES);

function hasTwapId<T extends TwapEventLike>(event: T): event is T & { readonly twapId: number } {
  return event.twapId !== undefined;
}

function isRunningStatus(status: string): status is HlTwapRow["status"] {
  return RUNNING.has(status);
}

/**
 * 运行中的 TWAP：按 twapId 取最新一条事件（同秒时终态优先——激活与终止可能落在同一秒），状态仍是 activated /
 * waitingForTrigger 的才算。HL REST 没有 `twapStates`，只能这样从 `twapHistory` 推。
 */
export function runningTwaps<T extends TwapEventLike>(
  events: ReadonlyArray<T>,
): Array<T & { readonly twapId: number }> {
  const latest = new Map<number, T & { readonly twapId: number }>();
  for (const event of events) {
    if (!hasTwapId(event)) continue;
    const seen = latest.get(event.twapId);
    if (
      seen === undefined ||
      event.time > seen.time ||
      (event.time === seen.time && !RUNNING.has(event.status))
    ) {
      latest.set(event.twapId, event);
    }
  }
  return [...latest.values()]
    .filter((event) => RUNNING.has(event.status))
    .sort((a, b) => b.state.timestamp - a.state.timestamp);
}

export function twapRow(
  marketType: HlMarketType,
  event: TwapEventLike & { readonly twapId: number },
  slices: ReadonlyArray<{ readonly px: string; readonly sz: string }>,
  symbols: MarketSymbols,
): HlTwapRow {
  const progress = summarizeTwapSlices(slices);
  const { state } = event;
  return {
    marketType,
    coin: state.coin,
    ...symbols,
    twapId: event.twapId,
    side: state.side,
    size: hlDecimal(state.sz),
    executedSize: hlDecimal(progress.executedSize),
    averagePx: progress.averagePx === null ? null : hlDecimal(progress.averagePx),
    minutes: state.minutes,
    randomize: state.randomize,
    reduceOnly: state.reduceOnly ?? false,
    startedAt: iso(state.timestamp),
    endsAt: iso(state.timestamp + state.minutes * MINUTE_MS),
    // 调用方只传 `runningTwaps` 筛过的事件；万一不是也不谎报成运行中。
    status: isRunningStatus(event.status) ? event.status : "activated",
  };
}

/** 卡片只带过白名单的 token 名（卡永不显示被包装的文本）；不过的退回 null、壳显示 coin。 */
export function cardSymbols(row: MarketSymbols): MarketSymbols {
  return row.base !== null &&
    row.quote !== null &&
    passesSymbolWhitelist(row.base) &&
    passesSymbolWhitelist(row.quote)
    ? { base: row.base, quote: row.quote }
    : NO_SYMBOLS;
}

export function cardOrderOf(row: HlOrderRow): HlCardOrder {
  return {
    marketType: row.marketType,
    coin: row.coin,
    ...cardSymbols(row),
    oid: row.oid,
    side: row.side,
    orderType: row.orderType,
    size: row.size,
    px: row.triggerPx ?? row.limitPx,
    status: row.status,
  };
}

export function cardTwapOf(row: HlTwapRow): HlCardTwap {
  return {
    marketType: row.marketType,
    coin: row.coin,
    ...cardSymbols(row),
    twapId: row.twapId,
    side: row.side,
    size: row.size,
    executedSize: row.executedSize,
    minutes: row.minutes,
  };
}

export function perpFillRow(fill: UserFill, twapId: number | null): HlFillRow {
  return {
    time: iso(fill.timestamp),
    marketType: "perp",
    coin: fill.coin,
    ...NO_SYMBOLS,
    side: fill.side,
    dir: fill.dir ?? null,
    px: hlDecimal(fill.px),
    size: hlDecimal(fill.sz),
    fee: hlDecimal(fill.fee),
    // 主 perp DEX 的手续费恒以 USDC 计（HL userFills `feeToken`）。
    feeAsset: "USDC",
    closedPnl: hlDecimal(fill.closedPnl),
    crossed: fill.crossed ?? null,
    oid: fill.oid,
    tid: fill.tid,
    twapId,
  };
}

/** spot 成交（`userFillsByTime`）或 TWAP 子单（`userTwapSliceFills`；spot 子单读模型 `SpotTwapSliceFillDto` 不带 dir / crossed）。 */
export interface SpotFillLike {
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly price: string;
  readonly size: string;
  readonly fee: string;
  readonly feeToken: string;
  readonly timestamp: number;
  readonly oid: number;
  readonly tid: number;
  readonly dir: string | null;
  readonly crossed: boolean | null;
  readonly twapId: number | null;
}

export function spotFillOf(fill: SpotFillFields): SpotFillLike {
  return {
    coin: fill.coin,
    side: fill.side,
    price: String(fill.price),
    size: String(fill.size),
    fee: String(fill.fee),
    feeToken: fill.feeToken,
    timestamp: fill.timestamp,
    oid: fill.oid,
    tid: fill.tid,
    dir: fill.dir ?? null,
    crossed: fill.crossed,
    twapId: null,
  };
}

/** spot TWAP 子单：读模型 `SpotTwapSliceFillDto` 不带 dir / crossed（HL wire 其实有），出 null。 */
export function spotSliceFillOf(slice: SpotTwapSliceFillDto): SpotFillLike {
  return {
    coin: slice.coin,
    side: slice.side,
    price: slice.px,
    size: slice.sz,
    fee: slice.fee,
    feeToken: slice.feeToken,
    timestamp: slice.timestamp,
    oid: slice.oid,
    tid: slice.tid,
    dir: null,
    crossed: null,
    twapId: slice.twapId,
  };
}

export function spotFillRow(fill: SpotFillLike, symbols: MarketSymbols): HlFillRow {
  return {
    time: iso(fill.timestamp),
    marketType: "spot",
    coin: fill.coin,
    ...symbols,
    side: fill.side,
    dir: fill.dir,
    px: hlDecimal(fill.price),
    size: hlDecimal(fill.size),
    fee: hlDecimal(fill.fee),
    feeAsset: fill.feeToken,
    closedPnl: null,
    crossed: fill.crossed,
    oid: fill.oid,
    tid: fill.tid,
    twapId: fill.twapId,
  };
}
