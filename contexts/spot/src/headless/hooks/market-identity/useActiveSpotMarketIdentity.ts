import type { MarketIdentity } from "@sigla/market-selector";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { spotMarketIdentity } from "../../../application/market/spotMarketIdentity";
import { resolveSpotMarketLocator } from "../../../application/market/spotMarketLocator";
import { useActiveSpotCoin } from "../market-data/useActiveSpotMarket";
import { useSpotMarkets } from "../market-data/useSpotMarkets";

/** 当前 spot 市场的展示标识（ADR-0180 §5）；定位串尚未解析出市场 → 只有 `locator`。 */
export function useActiveSpotMarketIdentity(demand: MarketDataDemand): MarketIdentity {
  const coin = useActiveSpotCoin();
  const { markets } = useSpotMarkets(demand);
  const resolved = resolveSpotMarketLocator(coin, markets);
  return resolved === null
    ? { kind: "spot", locator: coin, displayName: null, logo: null }
    : spotMarketIdentity(resolved.market, markets);
}
