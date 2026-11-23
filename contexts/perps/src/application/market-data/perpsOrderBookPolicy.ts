import BigNumber from "bignumber.js";

import { HlBookGrouping, type HlBookMarketPolicy, type Network } from "@sigla/shared-kernel";

import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { L2BookSnapshot } from "../../infrastructure/realtime/perpsChannels";

/** Perps 只提供市场政策；descriptor 投影、等价类与生命周期归 shared-kernel 深 Module。 */
export function createPerpsOrderBookPolicy(
  network: Network,
): HlBookMarketPolicy<PerpMarket, L2BookSnapshot> {
  return {
    describe: (market) => ({
      identity: { network, rawCoin: market.coin },
      maxDecimalPlaces: market.priceMaxDecimals,
      defaultGrouping: HlBookGrouping.full(),
    }),
    bestBid: (snapshot) => {
      const raw = snapshot.bids[0]?.px;
      if (raw === undefined) return undefined;
      const bestBid = new BigNumber(raw);
      return bestBid.isFinite() && bestBid.isGreaterThan(0) ? bestBid : undefined;
    },
  };
}
