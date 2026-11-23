import BigNumber from "bignumber.js";

export interface OutcomeSpreadMetrics {
  readonly mid: BigNumber | null;
  readonly spread: BigNumber | null;
  readonly spreadPct: BigNumber | null;
  readonly spreadBps: BigNumber | null;
}

interface OutcomeTopOfBook {
  readonly bids: ReadonlyArray<{ readonly px: string }>;
  readonly asks: ReadonlyArray<{ readonly px: string }>;
}

const unavailable: OutcomeSpreadMetrics = {
  mid: null,
  spread: null,
  spreadPct: null,
  spreadBps: null,
};

/** 当前侧未分组最优报价的价差；与官方同口径，以中点为分母。 */
export function projectOutcomeSpread(book: OutcomeTopOfBook | undefined): OutcomeSpreadMetrics {
  const bidPrice = book?.bids[0]?.px;
  const askPrice = book?.asks[0]?.px;
  if (bidPrice === undefined || askPrice === undefined) return unavailable;
  const bid = new BigNumber(bidPrice);
  const ask = new BigNumber(askPrice);
  const mid = bid.plus(ask).dividedBy(2);
  if (!bid.isFinite() || !ask.isFinite() || !mid.isFinite() || mid.lte(0)) return unavailable;
  const spread = ask.minus(bid);
  const ratio = spread.dividedBy(mid);
  return { mid, spread, spreadPct: ratio.times(100), spreadBps: ratio.times(10_000) };
}
