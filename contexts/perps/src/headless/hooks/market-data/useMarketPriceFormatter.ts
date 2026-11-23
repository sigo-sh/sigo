import type { MarketDataDemand, Numeric } from "@sigla/shared-kernel";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { useAssetCtx } from "./useAssetCtx";
import { useMarketMid } from "./useMarketMid";

export type MarketPriceFormatter = (value: Numeric) => string;

export interface MarketPriceFormatterState {
  readonly formatPrice: MarketPriceFormatter;
  readonly isReferencePriceReady: boolean;
}

/** 盘口只认当前订阅的 assetCtx mid；HIP-3 不在默认 allMids 内，不能据此回退精度。 */
export function useOrderBookPriceFormatterState(
  market: PerpMarket | null | undefined,
  demand: MarketDataDemand,
): MarketPriceFormatterState {
  const mid = useAssetCtx(market?.coin, demand)?.midPx;
  return {
    formatPrice: market?.createOfficialPriceFormatterForDisplay(mid) ?? String,
    isReferencePriceReady: market != null && mid != null,
  };
}

/** 同时发布 formatter 与参考价就绪态，需避免回退精度首帧的价格面消费。 */
export function useMarketPriceFormatterState(
  market: PerpMarket | null | undefined,
  demand: MarketDataDemand,
): MarketPriceFormatterState {
  const mid = useMarketMid(market?.coin, demand);
  return {
    formatPrice: market?.createOfficialPriceFormatterForDisplay(mid) ?? String,
    isReferencePriceReady: market !== null && market !== undefined && mid !== undefined,
  };
}

/** 把当前 market 中间价绑定到展示格式器，壳层无需各自寻找参考价。 */
export function useMarketPriceFormatter(
  market: PerpMarket | null | undefined,
  demand: MarketDataDemand,
): MarketPriceFormatter {
  return useMarketPriceFormatterState(market, demand).formatPrice;
}
