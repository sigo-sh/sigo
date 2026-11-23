/**
 * useSupportedAssets — 实时拉取 bridge 支持的链 / 资产 / 最小充值额，并按链分组。
 *
 * 🔴 **零硬编码**（ADR-0066 决策 5）：官方原话「Always call `/supported-assets` for the current list
 * before initiating a deposit」，且文档在链清单 / 最小额 / 字段名上**系统性落后于实现**（findings §7）。
 *
 * 清单是慢变量（Polymarket 偶尔加链）⇒ `staleTime` 5 分钟，不必每次进页面都拉。
 *
 * 平台中立（headless 层）：零 JSX、零 web 专属 API，两壳共用。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { groupAssetsByChain, type SupportedChain } from "../../../domain/entities/SupportedAsset";
import { fetchSupportedAssets } from "../../../infrastructure/bridge/fetchSupportedAssets";

const SUPPORTED_ASSETS_STALE_MS = 5 * 60_000;

export type UseSupportedAssetsResult = UseQueryResult<readonly SupportedChain[]>;

export function useSupportedAssets(): UseSupportedAssetsResult {
  return useQuery({
    queryKey: ["prediction", "supported-assets"],
    queryFn: async ({ signal }) => groupAssetsByChain(await fetchSupportedAssets(signal)),
    staleTime: SUPPORTED_ASSETS_STALE_MS,
  });
}
