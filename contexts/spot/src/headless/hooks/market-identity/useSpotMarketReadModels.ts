/**
 * spot 市场的壳面读模型（ADR-0323 §5）：壳不再拿 `spotMarketLocator` / `spotMarketIdentity` /
 * `spotTickerFromAssetCtx` 这类 domain 函数自己拼，hook 直接交回已投影好的值。
 */
import type { MarketIdentity } from "@sigla/market-selector";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { spotMarketIdentity } from "../../../application/market/spotMarketIdentity";
import {
  resolveSpotMarketLocator,
  spotMarketLocator,
  spotQuoteDisplayNames,
  type ResolvedSpotMarketLocator,
} from "../../../application/market/spotMarketLocator";
import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { spotTickerFromAssetCtx, type SpotTicker } from "../../../domain/entities/SpotTicker";
import { spotTokenDirectoryFor } from "../../../domain/SpotTokenDirectory";
import { useSpotFavorites } from "../../stores/spotFavorites";
import { useSpotMarkets } from "../market-data/useSpotMarkets";
import { useSpotMarketsAndCtxs } from "../market-data/useSpotMarketsAndCtxs";

/** 收藏栏的一条 spot 收藏（收藏序；元数据未到的收藏不出行）。 */
export interface SpotFavoriteMarket {
  readonly wsCoin: string;
  readonly market: SpotMarket;
  readonly identity: MarketIdentity;
  /** 当帧 ctx 投影；ctx 未到为 undefined。 */
  readonly ticker: SpotTicker | undefined;
}

/** 收藏栏 spot 行：收藏 wsCoin × 市场元数据 × 当帧 ctx。 */
export function useSpotFavoriteMarkets(
  demand: MarketDataDemand,
): ReadonlyArray<SpotFavoriteMarket> {
  const favorites = useSpotFavorites();
  const { markets, ctxs } = useSpotMarketsAndCtxs(demand);
  const byWsCoin = new Map(markets.map((market) => [market.wsCoin, market]));
  return favorites.flatMap((wsCoin) => {
    const market = byWsCoin.get(wsCoin);
    if (!market) return [];
    const ctx = ctxs.get(wsCoin);
    return [
      {
        wsCoin,
        market,
        identity: spotMarketIdentity(market, markets),
        ticker: ctx ? spotTickerFromAssetCtx(ctx) : undefined,
      },
    ];
  });
}

/** 外部定位串（通知 / 深链）→ 唯一 spot 市场；市场未到或解析不到为 `resolved: null`。 */
export function useResolvedSpotMarketLocator(
  locator: string,
  demand: MarketDataDemand,
): { readonly resolved: ResolvedSpotMarketLocator | null; readonly isLoading: boolean } {
  const { markets, isLoading } = useSpotMarkets(demand);
  return { resolved: resolveSpotMarketLocator(locator, markets), isLoading };
}

/** Spot 计价币子类键（L1 名，如 `USDT0`）→ chip 文案（显示名 `USDT`，ADR-0167）。 */
export function useSpotQuoteLabels(demand: MarketDataDemand): ReadonlyMap<string, string> {
  return spotQuoteDisplayNames(useSpotMarkets(demand).markets);
}

/**
 * token → 该 token 的 BASE/USDC 市场的规范定位串（Earn 表「去交易」入口）；无 USDC 市场为 undefined。
 * 返回的查询函数随 meta 快照换身份，行列表里逐行调。
 */
export function useSpotUsdcTradeLocatorOf(
  demand: MarketDataDemand,
): (token: number) => string | undefined {
  const { markets, tokens } = useSpotMarkets(demand);
  const directory = spotTokenDirectoryFor(markets, tokens);
  return (token) => {
    const market = directory.usdcMarketFor(token);
    return market === undefined ? undefined : spotMarketLocator(market, markets);
  };
}
