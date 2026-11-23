/**
 * useTagFacetSurface — facet 浏览面读 hook 的**通用脊柱**（ADR-0075 D1；crypto/weather 复用）。
 *
 * 平台中立 headless（零 JSX / 零 web 栈）。把 facet 状态进 `queryKey` ⇒ 换过滤 = 换 cache，React Query
 * 天然处理 loading/缓存，绝不复用旧过滤数据。封装 facet 面统一的 RQ 配置：失败最多重试一次（浏览面不必
 * 激进重试，让错误态**及时**呈现）+ `staleTime`/`refetchInterval` 对齐服务端边缘缓存 TTL（免每次重取）。
 *
 * 各实例只需提供 `queryKey` + 已绑定 facet 参数的 `fetch` + 该面 cadence 的 `staleTime`。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { demandQueryGates, type MarketDataDemand } from "@sigla/shared-kernel";

export interface UseTagFacetSurfaceInput<TData> {
  /** React Query cache key（须含 facet/type 等过滤维，换维即换 cache）。 */
  readonly queryKey: readonly unknown[];
  /** 打自家 BFF 拉聚合（已绑定 facet 参数）；`signal` 用于取消。 */
  readonly fetch: (params: { signal: AbortSignal }) => Promise<TData>;
  /** 客户端缓存/轮询窗口（对齐服务端边缘缓存 TTL；crypto 45s、weather 更宽）。 */
  readonly staleTime: number;
  /** 屏级需求（ADR-0130）：失焦即停轮询。壳外调用方传恒真常量。 */
  readonly demand: MarketDataDemand;
}

export function useTagFacetSurface<TData>(
  input: UseTagFacetSurfaceInput<TData>,
): UseQueryResult<TData> {
  const { queryKey, fetch, staleTime, demand } = input;
  // exhaustive-deps 误报：`fetch` 是调用方按 facet 状态构好的闭包，其闭包变量已全部编入调用方传的
  // `queryKey`（换 facet = 换 key）。把每渲染新身份的 `fetch` 塞进 key 反而会 cache 抖动。
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- queryKey 由调用方负责、已完备编码 fetch 的闭包维
  return useQuery<TData>({
    queryKey,
    queryFn: ({ signal }) => fetch({ signal }),
    // 失败最多重试一次（浏览面不必激进重试）——让错误态**及时**呈现，别一直卡加载。
    retry: 1,
    ...demandQueryGates(demand, true),
    staleTime,
    refetchInterval: staleTime,
  });
}
