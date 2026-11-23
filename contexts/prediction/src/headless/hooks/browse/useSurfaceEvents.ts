/**
 * useSurfaceEvents — 纯浏览 facet 面**网格**的读 hook（ADR-0077 D2 + ADR-0084 D7/D8）。= 通用脊柱
 * `useTagFacetSurface` 按 registry key 参数化的统一实例。
 *
 * 与 `useSurfaceCounts` 是**两条独立的 React Query**（同 crypto 拆端点后的形态）：切 facet 只重打本
 * query、侧栏计数直接命中缓存；两者的加载态也各自独立（侧栏未到时显 `—`、网格照常渲染）。key 与 URL
 * 的对应关系统一在 `fetchSurfaceApi.ts`。
 *
 * 平台中立 headless（零 JSX / 零 web 栈）。facet 进 queryKey ⇒ 换过滤 = 换 cache，绝不复用旧过滤数据。
 * 返回**领域态**（`events: PredictionEvent[]` 已复原）。纯浏览面偏长周期（政治里程碑 / 财报 / 地缘 / 赛程），
 * 变化慢 ⇒ 客户端 staleTime 60s（对齐服务端边缘 TTL）。
 */
import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { SurfaceKey } from "../../../domain/calculators/browse/predictionSurfaceRegistry";
import {
  fetchSurfaceEventsApi,
  surfaceQueryKeys,
  type SurfaceEventsData,
} from "../../../infrastructure/api/fetchSurfaceApi";
import { useTagFacetSurface } from "./useTagFacetSurface";

export interface UseSurfaceEventsInput {
  /** 单选 facet slug（子分类）；省略 = 全部。 */
  readonly facet?: string;
  /** 屏级需求（ADR-0130）。 */
  readonly demand: MarketDataDemand;
}

export function useSurfaceEvents(key: SurfaceKey, input: UseSurfaceEventsInput) {
  const { facet, demand } = input;
  const { api } = usePlatformRuntime();
  return useTagFacetSurface<SurfaceEventsData>({
    queryKey: surfaceQueryKeys(key, facet).events,
    fetch: ({ signal }) =>
      fetchSurfaceEventsApi(api, key, {
        ...(facet !== undefined ? { facet } : {}),
        signal,
      }),
    staleTime: 60_000,
    demand,
  });
}
