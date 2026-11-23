import BigNumber from "bignumber.js";

import { safeBN } from "../money";

interface RawOrderBookLevel {
  readonly px: string;
  readonly sz: string;
}

export interface OrderBookLevel extends RawOrderBookLevel {
  /** 当前单档 quote Size = price × size。 */
  readonly quoteSize: BigNumber;
  /** 从最优价起的累计 base 数量。 */
  readonly total: BigNumber;
  /** 从最优价起逐档 Σ(price × size) 的累计 quote 名义额。 */
  readonly totalQuote: BigNumber;
  /** 累计 quote ÷ 累计 base；累计 base 无效或不大于 0 时为空。 */
  readonly averagePrice: BigNumber | null;
}

interface OrderBookLevelDetails {
  readonly distanceFromMid: BigNumber | null;
  readonly averagePrice: BigNumber | null;
  readonly cumulativeBase: BigNumber;
  readonly cumulativeQuote: BigNumber;
}

export interface OrderBookProjection {
  readonly bids: ReadonlyArray<OrderBookLevel>;
  readonly asks: ReadonlyArray<OrderBookLevel>;
  readonly maxTotal: BigNumber;
  readonly bestBid: BigNumber | null;
  readonly bestAsk: BigNumber | null;
  readonly spread: BigNumber | null;
  readonly bidDepth: BigNumber;
  readonly askDepth: BigNumber;
  readonly bidRatio: BigNumber;
  readonly detailsFor: (level: OrderBookLevel, midPx: string | undefined) => OrderBookLevelDetails;
}

function projectSide(levels: ReadonlyArray<RawOrderBookLevel>, depth: number): OrderBookLevel[] {
  const projected: OrderBookLevel[] = [];
  let runningBase = new BigNumber(0);
  let runningQuote = new BigNumber(0);
  for (const level of levels) {
    if (projected.length >= depth) break;
    const price = new BigNumber(level.px);
    const size = new BigNumber(level.sz);
    if (
      !price.isFinite() ||
      price.isLessThanOrEqualTo(0) ||
      !size.isFinite() ||
      size.isNegative()
    ) {
      continue;
    }
    const quoteSize = price.multipliedBy(size);
    runningBase = runningBase.plus(size);
    runningQuote = runningQuote.plus(quoteSize);
    projected.push({
      px: level.px,
      sz: level.sz,
      quoteSize,
      total: runningBase,
      totalQuote: runningQuote,
      averagePrice: runningBase.isGreaterThan(0) ? runningQuote.dividedBy(runningBase) : null,
    });
  }
  return projected;
}

function projectOrderBookLevelDetails(
  level: OrderBookLevel,
  midPx: string | undefined,
): OrderBookLevelDetails {
  const mid = midPx === undefined ? null : new BigNumber(midPx);
  const levelPrice = new BigNumber(level.px);
  const canProjectDistance =
    mid !== null && mid.isFinite() && mid.isGreaterThan(0) && levelPrice.isFinite();
  return {
    distanceFromMid: canProjectDistance
      ? levelPrice.minus(mid).abs().dividedBy(mid).multipliedBy(100)
      : null,
    averagePrice: level.averagePrice,
    cumulativeBase: level.total,
    cumulativeQuote: level.totalQuote,
  };
}

// 每组不可变 bids 只保留最近一个 asks/depth 投影；旧快照释放后缓存随之回收。
const projections = new WeakMap<
  ReadonlyArray<RawOrderBookLevel>,
  {
    readonly asks: ReadonlyArray<RawOrderBookLevel>;
    readonly depth: number;
    readonly value: OrderBookProjection;
  }
>();

export function projectOrderBook(
  bids: ReadonlyArray<RawOrderBookLevel>,
  asks: ReadonlyArray<RawOrderBookLevel>,
  depth: number,
): OrderBookProjection {
  const cached = projections.get(bids);
  if (cached?.asks === asks && cached.depth === depth) return cached.value;
  const value = calculateOrderBook(bids, asks, depth);
  projections.set(bids, { asks, depth, value });
  return value;
}

/** 从原始 bids/asks 投影 top `depth` 档与累计深度。 */
function calculateOrderBook(
  bids: ReadonlyArray<RawOrderBookLevel>,
  asks: ReadonlyArray<RawOrderBookLevel>,
  depth: number,
): OrderBookProjection {
  const projectedBids = projectSide(bids, depth);
  const projectedAsks = projectSide(asks, depth);
  const lastTotal = (side: OrderBookLevel[]): BigNumber => {
    const last = side.at(-1);
    return last ? last.total : new BigNumber(0);
  };

  const bestBid = projectedBids[0] ? safeBN(projectedBids[0].px) : null;
  const bestAsk = projectedAsks[0] ? safeBN(projectedAsks[0].px) : null;
  const spread = bestBid !== null && bestAsk !== null ? bestAsk.minus(bestBid) : null;
  const bidDepth = lastTotal(projectedBids);
  const askDepth = lastTotal(projectedAsks);
  const depthSum = bidDepth.plus(askDepth);
  const bidRatio = depthSum.isZero() ? new BigNumber(0.5) : bidDepth.dividedBy(depthSum);

  return {
    bids: projectedBids,
    asks: projectedAsks,
    maxTotal: BigNumber.max(bidDepth, askDepth),
    bestBid,
    bestAsk,
    spread,
    bidDepth,
    askDepth,
    bidRatio,
    detailsFor: projectOrderBookLevelDetails,
  };
}
