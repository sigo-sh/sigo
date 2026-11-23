/**
 * useCryptoSurfaceEvents — crypto surface **网格**的读 hook（ADR-0084 D4）。= 通用脊柱
 * `useTagFacetSurface` 的 crypto 网格实例：绑 `/api/prediction/v1/crypto/events` + facet×type 二维 queryKey。
 *
 * 与 `useCryptoSurfaceCounts` **刻意是两条独立的 React Query**：切 facet 只重打本 query，侧栏计数直接命中
 * 缓存；两者的加载态也因此各自独立（侧栏不再被网格锁住、反之亦然）。
 *
 * 平台中立 headless（零 JSX / 零 web 栈）。返回**领域态**（`events: PredictionEvent[]` 已复原）。
 */
import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import {
  fetchCryptoSurfaceEventsApi,
  type CryptoSurfaceEventsData,
} from "../../../infrastructure/api/fetchCryptoSurfaceEventsApi";
import { predictionApiLocale } from "../../../infrastructure/api/predictionApiLocale";
import { useTagFacetSurface } from "./useTagFacetSurface";

export interface UseCryptoSurfaceEventsInput {
  /** 单选 facet slug（cadence/coin/board）；省略 = 全部。 */
  readonly facet?: string;
  /** market-type slug（类型 pill）；省略 = 全部。 */
  readonly type?: string;
  /** 屏级需求（ADR-0130）。 */
  readonly demand: MarketDataDemand;
}

export function useCryptoSurfaceEvents(input: UseCryptoSurfaceEventsInput) {
  const { facet, type, demand } = input;
  const locale = predictionApiLocale.get();
  const { api } = usePlatformRuntime();
  return useTagFacetSurface<CryptoSurfaceEventsData>({
    queryKey: ["prediction", "crypto-surface-events", locale ?? null, facet ?? null, type ?? null],
    fetch: ({ signal }) =>
      fetchCryptoSurfaceEventsApi(api, {
        ...(facet !== undefined ? { facet } : {}),
        ...(type !== undefined ? { type } : {}),
        signal,
      }),
    staleTime: 45_000,
    demand,
  });
}
