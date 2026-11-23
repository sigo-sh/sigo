import type { MarketDataDemand, Numeric } from "@sigla/shared-kernel";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { useSpotAssetCtx } from "./useSpotAssetCtx";

/** 盘口渲染门与整列 formatter 共用当前市场的 assetCtx mid。 */
export function useSpotOrderBookPriceFormatterState(
  market: SpotMarket | null | undefined,
  demand: MarketDataDemand,
): {
  readonly formatPrice: (value: Numeric) => string;
  readonly isReferencePriceReady: boolean;
} {
  const mid = useSpotAssetCtx(market ?? null, demand)?.midPx;
  return {
    formatPrice: market?.createOfficialPriceFormatterForDisplay(mid) ?? String,
    isReferencePriceReady: market != null && mid != null,
  };
}
