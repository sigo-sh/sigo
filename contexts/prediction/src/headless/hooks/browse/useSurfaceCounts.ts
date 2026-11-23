/**
 * useSurfaceCounts — 纯浏览 facet 面**侧栏全档计数**的读 hook（ADR-0084 D4/D7/D8）。
 *
 * 🔴 **queryKey 与请求 URL 里都没有 facet**——这正是拆端点的收益来源：切 facet 时本 query 的 key 不变
 * ⇒ 直接命中客户端缓存、零请求（服务端那份边缘缓存同理）。key 里混进 facet 就白拆了。**九个面一律如此**
 * （票 10 起 `full-scan` 那条「与网格共用合并端点缓存条目」的分支已退役）。规则编码在 `surfaceQueryKeys`
 * 里，别在这里各写一份。
 *
 * 平台中立 headless（零 JSX / 零 web 栈）。`staleTime` 对齐服务端边缘 TTL（60s）。
 */
import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { SurfaceKey } from "../../../domain/calculators/browse/predictionSurfaceRegistry";
import {
  fetchSurfaceCountsApi,
  surfaceQueryKeys,
  type SurfaceCountsData,
} from "../../../infrastructure/api/fetchSurfaceApi";
import { useTagFacetSurface } from "./useTagFacetSurface";

export function useSurfaceCounts(key: SurfaceKey, demand: MarketDataDemand) {
  const { api } = usePlatformRuntime();
  return useTagFacetSurface<SurfaceCountsData>({
    queryKey: surfaceQueryKeys(key).counts,
    fetch: ({ signal }) => fetchSurfaceCountsApi(api, key, { signal }),
    staleTime: 60_000,
    demand,
  });
}
