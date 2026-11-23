/**
 * useCryptoSurfaceCounts — crypto surface **侧栏全档计数**的读 hook（ADR-0084 D4）。
 * 绑 `/api/prediction/v1/crypto/counts` + **只含 `type`** 的 queryKey。
 *
 * 🔴 **queryKey 里不许有 facet**：这正是拆端点的收益来源——切 facet 时本 query 的 key 不变 ⇒ 直接命中
 * 客户端缓存、零请求（服务端那份边缘缓存同理）。key 里混进 facet 就白拆了。
 *
 * `staleTime` 对齐**本端点**的服务端边缘 TTL（60s，比网格那档 15s 宽——计数是「每档几个」这个数字，
 * 滚动窗口轮换时进一出一、数值稳定）。⚠️ 别再往上放宽：它与网格是两条独立轮询，差距越大，
 * 「侧栏该档数字 == 网格卡数」（真值 ≤ 页大小的档，ADR-0084 自洽判据 ②）的收敛窗口越长。
 */
import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import {
  fetchCryptoSurfaceCountsApi,
  type CryptoSurfaceCountsData,
} from "../../../infrastructure/api/fetchCryptoSurfaceCountsApi";
import { useTagFacetSurface } from "./useTagFacetSurface";

export interface UseCryptoSurfaceCountsInput {
  /** market-type slug（类型 pill）；省略 = 全部。**计数唯一联动的维**。 */
  readonly type?: string;
  /** 屏级需求（ADR-0130）。 */
  readonly demand: MarketDataDemand;
}

export function useCryptoSurfaceCounts(input: UseCryptoSurfaceCountsInput) {
  const { type, demand } = input;
  const { api } = usePlatformRuntime();
  return useTagFacetSurface<CryptoSurfaceCountsData>({
    queryKey: ["prediction", "crypto-surface-counts", type ?? null],
    fetch: ({ signal }) =>
      fetchCryptoSurfaceCountsApi(api, { ...(type !== undefined ? { type } : {}), signal }),
    staleTime: 60_000,
    demand,
  });
}
