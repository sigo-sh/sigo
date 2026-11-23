/**
 * Perp 行情 / 市场身份读模型 hook（ADR-0323 §5）：hook 自己取数（本 context 的 feed / 查询），
 * 再调 domain / application 公式，壳只拿算好的值（ADR-0009：UI 只格式化）。
 */
import type { MarketDataDemand } from "@sigla/shared-kernel";

import {
  resolvePerpLocator,
  type ResolvedPerpLocator,
} from "../../application/market/perpMarketLocator";
import { tickerFromAssetCtx, type Ticker } from "../../domain/entities/Ticker";
import { useAllAssetCtxs } from "../hooks/market-data/useAllAssetCtxs";
import { useAssetCtx } from "../hooks/market-data/useAssetCtx";
import { useAllPerpMarkets } from "../hooks/market-data/useMarketMid";

/**
 * 单 coin Ticker 读模型（订该 coin 的 `activeAssetCtx`，24h 涨跌 / OI 名义价值等派生归 entity）；
 * coin 缺席或 ctx 未到 ⇒ undefined。
 */
export function usePerpTicker(
  coin: string | undefined,
  demand: MarketDataDemand,
): Ticker | undefined {
  const ctx = useAssetCtx(coin, demand);
  return coin && ctx ? tickerFromAssetCtx(coin, ctx) : undefined;
}

/**
 * 全市场 ctx（`allDexsAssetCtxs` 单订阅）→ 按 coin 取 Ticker 的读口；列表 / 收藏条逐项取用，
 * 只给真被取到的 coin 建 entity。ctx 未到的 coin ⇒ undefined。
 */
export function usePerpTickerOf(demand: MarketDataDemand): (coin: string) => Ticker | undefined {
  const ctxs = useAllAssetCtxs(demand);
  return (coin) => {
    const ctx = ctxs.get(coin);
    return ctx ? tickerFromAssetCtx(coin, ctx) : undefined;
  };
}

export interface ResolvedPerpLocatorRead {
  /** 规范 perp 定位；市场未到或解析不到 ⇒ null。 */
  readonly resolved: ResolvedPerpLocator | null;
  /** 市场全集仍在加载。 */
  readonly isLoading: boolean;
}

/** 定位串（通知 / 深链）→ 规范 perp 定位（自取全 DEX 市场表解析）。 */
export function useResolvedPerpLocator(locator: string): ResolvedPerpLocatorRead {
  const { markets, isLoading } = useAllPerpMarkets();
  return { resolved: resolvePerpLocator(locator, markets), isLoading };
}
