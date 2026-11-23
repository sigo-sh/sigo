/**
 * perp Market Identity hooks（ADR-0180 §5）。HIP-3 计价要 spot token 符号表，由壳从 `@sigla/spot`
 * 包根取 `useSpotTokenSymbolByIndex` 注入（perps 不依赖 spot，同 ADR-0179）。
 */
import type { MarketIdentity } from "@sigla/market-selector";

import {
  perpCoinIdentity,
  perpMarketIdentity,
} from "../../../application/market/perpMarketIdentity";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { usePerpCollateralTokenIndexes } from "../market-data/universe/usePerpDexMultiverse";
import { useActiveCoin, useActiveMarket } from "../market-data/useActiveMarket";

export interface UsePerpMarketIdentityOptions {
  /** spot token index → 符号（壳从 `@sigla/spot` 包根取来注入）。 */
  readonly tokenSymbolByIndex: ReadonlyMap<number, string>;
}

/** 列表面（收藏栏）用：返回 market → identity 投影，dex 抵押币表只取一次。 */
export function usePerpMarketIdentityOf({
  tokenSymbolByIndex,
}: UsePerpMarketIdentityOptions): (market: PerpMarket) => MarketIdentity {
  const collateralTokenIndexes = usePerpCollateralTokenIndexes();
  return (market) => {
    const collateralIndex = collateralTokenIndexes?.get(market.perpDex ?? "");
    return perpMarketIdentity(
      market,
      collateralIndex === undefined ? undefined : tokenSymbolByIndex.get(collateralIndex),
    );
  };
}

/** 当前 perp 市场的展示标识；未种子（coin 为 null）→ `null`，市场未解析 → 凭 coin 兜底。 */
export function useActivePerpMarketIdentity(
  options: UsePerpMarketIdentityOptions,
): MarketIdentity | null {
  const coin = useActiveCoin();
  const market = useActiveMarket();
  const identityOf = usePerpMarketIdentityOf(options);
  if (market !== undefined) return identityOf(market);
  return coin === null ? null : perpCoinIdentity(coin);
}
