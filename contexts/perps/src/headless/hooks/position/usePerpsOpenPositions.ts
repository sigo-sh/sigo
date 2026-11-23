import type { Address, FeedFreshness, MarketDataDemand } from "@sigla/shared-kernel";

import {
  projectVisiblePositions,
  type VisiblePosition,
} from "../../../application/position/positionsSelectors";
import { useAllPerpMarkets } from "../market-data/useMarketMid";
import { usePerpsDexPositions } from "./usePerpsDexPositions";

export interface PerpsOpenPositionsRead {
  /**
   * 全部 DEX（主 DEX + HIP-3）的可见持仓，逐行带所属 DEX 账户切片；
   * `undefined` = 持仓首帧或全 multiverse 市场目录未到（此时零行不代表「没有仓位」）。
   */
  readonly data: ReadonlyArray<VisiblePosition> | undefined;
  readonly isLoading: boolean;
  /** 逐 DEX 新鲜度，见 {@link PerpsDexPositionsRead.freshnessOfDex}；行按 `market.perpDex` 查。 */
  readonly freshnessOfDex: (perpDex: string | null) => FeedFreshness;
}

/**
 * 交易页 / Portfolio 持仓面板的持仓读（SIGLA-1076）：全 DEX 持仓 × 全 multiverse 市场 join。
 *
 * 持仓源是 {@link usePerpsDexPositions}（WS `allDexsClearinghouseState`，一条订阅覆盖全部 DEX，
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions）；
 * 市场目录必须是全 multiverse——主 DEX 的 `usePerpMarkets` 查不到 `xyz:*`，HIP-3 行会被整条丢掉。
 * 两壳的持仓列表、平仓 / TP·SL / 反手 / 调保证金入口都按 coin 从这里取仓，不再读主 DEX 摘要。
 */
export function usePerpsOpenPositions(
  user: Address | undefined,
  demand: MarketDataDemand,
): PerpsOpenPositionsRead {
  const dexPositions = usePerpsDexPositions(user, demand);
  const perpMarkets = useAllPerpMarkets();
  const byCoin = new Map(perpMarkets.markets.map((market) => [market.coin, market]));
  const data =
    dexPositions.data === undefined || !perpMarkets.isReady
      ? undefined
      : projectVisiblePositions(dexPositions.data, byCoin);
  return {
    data,
    isLoading: dexPositions.isLoading || (user !== undefined && perpMarkets.isLoading),
    freshnessOfDex: dexPositions.freshnessOfDex,
  };
}
