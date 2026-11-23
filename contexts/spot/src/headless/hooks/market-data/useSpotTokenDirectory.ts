/**
 * useSpotTokenDirectory —— spot 拓扑反查索引（token → USDC 市场 / 任一市场 / 元数据 / weiDecimals）。
 *
 * 只依赖 spot meta 快照，**不依赖价格帧**：价格每 tick 换身份，拓扑不换，故本 hook 的返回值在
 * 两次 meta 轮询之间恒等——订阅它的组件不会跟着行情重渲。索引按快照身份缓存，render 期 O(1)。
 */
import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { spotTokenDirectoryFor, type SpotTokenDirectory } from "../../../domain/SpotTokenDirectory";
import type { SpotTokenMetadata } from "../../../infrastructure/catalog/spotMetadataDto";
import { useSpotMarkets } from "./useSpotMarkets";

export function useSpotTokenDirectory(
  demand: MarketDataDemand,
): SpotTokenDirectory<SpotMarket, SpotTokenMetadata> {
  const { markets, tokens } = useSpotMarkets(demand);
  return spotTokenDirectoryFor(markets, tokens);
}
