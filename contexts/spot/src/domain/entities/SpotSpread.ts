// spot BBO / 价差投影：只依赖 bignumber 与 kernel 类型，可经 `@sigla/spot/server` 门进 Worker（bot `hl__get_market`）。
import BigNumber from "bignumber.js";

import type { ChaseBbo } from "@sigla/trading-kernel";

interface PriceLevel {
  readonly px: string;
}

export function projectSpotBbo(
  bids: ReadonlyArray<PriceLevel>,
  asks: ReadonlyArray<PriceLevel>,
): ChaseBbo | undefined {
  const bid = new BigNumber(bids[0]?.px ?? "");
  const ask = new BigNumber(asks[0]?.px ?? "");
  return bid.isFinite() && bid.gt(0) && ask.isFinite() && ask.gt(0) ? { bid, ask } : undefined;
}

/** 权威价差读模型；`null` 表示真实 BBO 未就绪——调用方不得回退到可视分组档。 */
export interface SpotSpreadMetrics {
  readonly mid: BigNumber | null;
  readonly spread: BigNumber | null;
  readonly spreadPct: BigNumber | null;
  /** 同 {@link spreadPct} 的基点口径（1 bps = 0.01%）；移动端盘口中缝用。 */
  readonly spreadBps: BigNumber | null;
}

const SPREAD_UNAVAILABLE: SpotSpreadMetrics = {
  mid: null,
  spread: null,
  spreadPct: null,
  spreadBps: null,
};

const spreadProjections = new WeakMap<ChaseBbo, SpotSpreadMetrics>();

/** 真实 BBO 价差；百分比口径与官方一致，以 `(bid + ask) / 2` 为分母而非买一价。 */
export function projectSpotSpread(bbo: ChaseBbo | undefined): SpotSpreadMetrics {
  if (bbo === undefined) return SPREAD_UNAVAILABLE;
  const cached = spreadProjections.get(bbo);
  if (cached) return cached;
  const mid = bbo.bid.plus(bbo.ask).dividedBy(2);
  if (!mid.isFinite() || mid.isLessThanOrEqualTo(0)) return SPREAD_UNAVAILABLE;
  const spread = bbo.ask.minus(bbo.bid);
  const spreadRatio = spread.dividedBy(mid);
  const result = {
    mid,
    spread,
    spreadPct: spreadRatio.multipliedBy(100),
    spreadBps: spreadRatio.multipliedBy(10_000),
  };
  spreadProjections.set(bbo, result);
  return result;
}
