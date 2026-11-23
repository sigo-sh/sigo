import BigNumber from "bignumber.js";

import { HlBookGrouping, type HlBookMarketPolicy, type Network } from "@sigla/shared-kernel";

import type { SpotMarket } from "../../domain/entities/SpotMarket";
import type { SpotL2BookSnapshot } from "../../infrastructure/spotChannels";

/** Spot 只声明市场政策；descriptor、候选投影与生命周期归 shared-kernel 深 Module。 */
export function createSpotOrderBookPolicy(
  network: Network,
): HlBookMarketPolicy<SpotMarket, SpotL2BookSnapshot> {
  return {
    describe: (market) => ({
      identity: { network, rawCoin: market.wsCoin },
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
