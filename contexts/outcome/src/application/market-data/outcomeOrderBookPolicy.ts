import BigNumber from "bignumber.js";

import { HlBookGrouping, type HlBookMarketPolicy, type Network } from "@sigla/shared-kernel";

import type { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import type { L2BookSnapshot } from "../../infrastructure/outcomeChannels";

/** Outcome 官方盘口最细展示梯度为 1e-5，与下单价格精度不是同一概念。 */
export const OUTCOME_BOOK_MAX_DECIMALS = 5;

/** Outcome 独立声明官方候选；不隐式继承普通 Perps/Spot 市场政策。 */
const OUTCOME_GROUPINGS = [
  HlBookGrouping.significant(5, 1),
  HlBookGrouping.significant(5, 2),
  HlBookGrouping.significant(5, 5),
  HlBookGrouping.significant(4),
  HlBookGrouping.significant(3),
  HlBookGrouping.significant(2),
] as const;

export function createOutcomeOrderBookPolicy(
  network: Network,
): HlBookMarketPolicy<OutcomeMarket, L2BookSnapshot> {
  return {
    describe: (market) => ({
      identity: { network, rawCoin: market.yesCoin },
      maxDecimalPlaces: OUTCOME_BOOK_MAX_DECIMALS,
      defaultGrouping: HlBookGrouping.significant(3),
      candidates: OUTCOME_GROUPINGS,
    }),
    bestBid: (snapshot) => {
      const raw = snapshot.bids[0]?.px;
      if (raw === undefined) return undefined;
      const bestBid = new BigNumber(raw);
      return bestBid.isFinite() && bestBid.isGreaterThan(0) ? bestBid : undefined;
    },
  };
}
