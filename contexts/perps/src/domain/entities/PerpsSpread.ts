// BBO 价差投影：不依赖 kernel 根 barrel，可经 `@sigla/perps/server` 门进 Worker（bot `hl__get_market`）。
import BigNumber from "bignumber.js";

interface RawOrderBookLevel {
  readonly px: string;
  readonly sz: string;
}

export interface PerpsBbo {
  readonly bid: BigNumber | undefined;
  readonly ask: BigNumber | undefined;
}

export interface PerpsSpreadMetrics {
  /** 权威 BBO mid = (best bid + best offer) / 2；任一侧未就绪时为空。 */
  readonly mid: BigNumber | null;
  readonly spread: BigNumber | null;
  readonly spreadPct: BigNumber | null;
  /** 同 {@link spreadPct} 的基点口径（1 bps = 0.01%）；移动端盘口中缝用。 */
  readonly spreadBps: BigNumber | null;
}

function projectPrice(value: string | undefined): BigNumber | undefined {
  if (value === undefined) return undefined;
  const price = new BigNumber(value);
  return price.isFinite() ? price : undefined;
}

/** 从默认精度 L2 快照投影最优买卖价；任一侧缺数据时独立为空。 */
export function projectPerpsBbo(
  bids: ReadonlyArray<RawOrderBookLevel>,
  asks: ReadonlyArray<RawOrderBookLevel>,
): PerpsBbo {
  return { bid: projectPrice(bids[0]?.px), ask: projectPrice(asks[0]?.px) };
}

const spreadProjections = new WeakMap<PerpsBbo, PerpsSpreadMetrics>();
const unavailableSpread: PerpsSpreadMetrics = {
  mid: null,
  spread: null,
  spreadPct: null,
  spreadBps: null,
};

export function projectPerpsSpread(bbo: PerpsBbo | undefined): PerpsSpreadMetrics {
  if (!bbo) return unavailableSpread;
  const cached = spreadProjections.get(bbo);
  if (cached) return cached;
  const value = calculatePerpsSpread(bbo);
  spreadProjections.set(bbo, value);
  return value;
}

/** 真实 BBO 价差；百分比口径与官方一致，以 `(bid + ask) / 2` 为分母。 */
function calculatePerpsSpread(bbo: PerpsBbo | undefined): PerpsSpreadMetrics {
  const bid = bbo?.bid;
  const ask = bbo?.ask;
  if (bid === undefined || ask === undefined) return unavailableSpread;
  const mid = bid.plus(ask).dividedBy(2);
  if (!mid.isFinite() || mid.isLessThanOrEqualTo(0)) {
    return unavailableSpread;
  }
  const spread = ask.minus(bid);
  const spreadRatio = spread.dividedBy(mid);
  return {
    mid,
    spread,
    spreadPct: spreadRatio.multipliedBy(100),
    spreadBps: spreadRatio.multipliedBy(10_000),
  };
}
