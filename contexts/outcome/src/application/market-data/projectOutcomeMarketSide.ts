import BigNumber from "bignumber.js";

import type { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import type { OutcomeSide } from "../../domain/value-objects/OutcomeSide";
import type { L2BookSnapshot, OutcomeTrade } from "../../infrastructure/outcomeChannels";

const ONE = new BigNumber(1);

function complementPrice(price: string): string {
  return ONE.minus(new BigNumber(price)).toFixed();
}

/** Yes 概率投影为当前侧概率；供中价/概率条共用。 */
export function projectOutcomePriceSide(yesPrice: BigNumber, side: OutcomeSide): BigNumber {
  return side === "yes" ? yesPrice : ONE.minus(yesPrice);
}

/**
 * HIP-4 合并流动性投影：买 Yes@p 等价于卖 No@(1-p)。
 * No 侧换 bids/asks 并取补价，原有最优价顺序自然保持。
 */
export function projectOutcomeBookSide(
  snapshot: L2BookSnapshot,
  market: OutcomeMarket,
  side: OutcomeSide,
): L2BookSnapshot {
  if (side === "yes") return snapshot;
  return {
    coin: market.noCoin,
    time: snapshot.time,
    bids: snapshot.asks.map((level) => ({ ...level, px: complementPrice(level.px) })),
    asks: snapshot.bids.map((level) => ({ ...level, px: complementPrice(level.px) })),
  };
}

/** No 侧成交同样取补价并反转买卖方向，与镜像盘口语义一致。 */
export function projectOutcomeTradesSide(
  trades: ReadonlyArray<OutcomeTrade>,
  market: OutcomeMarket,
  side: OutcomeSide,
): ReadonlyArray<OutcomeTrade> {
  if (side === "yes") return trades;
  return trades.map((trade) => ({
    ...trade,
    coin: market.noCoin,
    px: complementPrice(trade.px),
    side: trade.side === "buy" ? "sell" : "buy",
  }));
}
