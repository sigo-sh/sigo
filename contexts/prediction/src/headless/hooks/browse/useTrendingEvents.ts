/**
 * useTrendingEvents — Trending 落地页事件网格的读 hook（React Query 包**自家 BFF**，ADR-0085 D3）。
 *
 * 平台中立 headless（零 JSX / 零 web 栈，两壳共同消费门）。返回归一化 `PredictionEvent[]`；
 * 卡片分流（binary/multi/updown/game/unsupported）由消费方按 `event.kind` 决定。全公共免鉴权、零身份。
 * 实时价由 WS（`PolymarketTransport`）覆盖，本 hook 的轮询只管**列表成员与成交量的漂移**。
 *
 * ⚠️ **无 `tagSlug` 参**（ADR-0085 D3 一并拔掉）：十一个 category key 今天全是 bespoke surface，
 * 传 `tagSlug` 的调用点必然同时 `enabled: false` ⇒ 那条分支从没执行过。要按分类过滤请走 facet 面。
 */
import { queryOptions, useQuery } from "@tanstack/react-query";

import { usePlatformRuntime } from "@sigla/runtime-registry";
import { demandQueryGates, type ApiConfig, type MarketDataDemand } from "@sigla/shared-kernel";

import type { HotTopic } from "../../../domain/calculators/browse/hotTopics";
import type { TrendingLayers } from "../../../domain/calculators/browse/trendingView";
import {
  fetchTrendingApi,
  type TrendingSurface,
} from "../../../infrastructure/api/fetchTrendingApi";
import { predictionApiLocale } from "../../../infrastructure/api/predictionApiLocale";

export interface UseTrendingEventsOptions {
  /** `false` = 不取（分类页走各自的 bespoke / facet surface，此处不必再拉 trending）。默认 `true`。 */
  readonly enabled?: boolean;
  /**
   * `false` = **被动 observer**：读同一份缓存，但不自己起轮询。默认 `true`。
   *
   * 给的是那种「这份列表不是我的主体，只是顺带显示一下规模」的消费者。它们通常跟着用户走遍很多
   * 视图，若也按 60s 轮询，就会在**根本不展示这份列表**的视图上常驻一条请求（停留 10 分钟 = 10 次）。
   * React Query 对同一 `queryKey` 的多 observer 取**最短**的 `refetchInterval` ⇒ 只要主体消费者
   * （真正渲这份列表的那个）还挂着，新鲜度就由它保证；主体不在时，被动 observer 也就真的不再轮询。
   */
  readonly poll?: boolean;
  /** 屏级需求（ADR-0130）：失焦即停轮询、不重取。壳外调用方传恒真常量。 */
  readonly demand: MarketDataDemand;
}

/**
 * 两个 hook 共用的**同一份 query**（同 queryKey ⇒ 同一份缓存、同一条请求）。抽出来是为了让
 * 「Hot topics 不带来任何额外取数」这件事结构上成立：它不是「刚好也用了 60s」，而是**根本没有第二个
 * queryKey 可以漂移**。
 */
function trendingQueryOptions(api: ApiConfig, options: UseTrendingEventsOptions) {
  const locale = predictionApiLocale.get();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- api 是平台运行时注入的页面常量（API origin 页面生命周期内不变），不参与缓存身份
  return queryOptions<TrendingSurface>({
    queryKey: ["prediction", "trending", locale ?? null],
    queryFn: ({ signal }) => fetchTrendingApi(api, signal),
    // 🔴 **两个 60 都与端点的边缘 TTL 对齐**（ADR-0085 D4）：BFF 的 TTL 是 60s，比它密的重取必然拿到
    // 同一份缓存副本。理由不是「省请求」而是周期不匹配没有意义——改这两个数前先看 `TRENDING_CACHE_SECONDS`。
    // `staleTime` 与 `refetchInterval` 必须一起改：只调后者，remount / 窗口聚焦那条重取路径仍按旧周期跑。
    ...demandQueryGates(options.demand, options.enabled ?? true),
    staleTime: 60_000,
    refetchInterval: (options.poll ?? true) ? 60_000 : false,
  });
}

/**
 * 响应体的**两层**（ADR-0087 D6）——`select` 提到模块级是为了让它有稳定 identity：内联箭头每次渲染
 * 都是新函数 ⇒ React Query 每渲染重跑一次 select、每次产出新对象引用。
 */
const selectLayers = (surface: TrendingSurface): TrendingLayers => ({
  featured: surface.featured,
  events: surface.events,
});

/**
 * Trending 池的**两层**（精选层 + 成交量层）——直接喂 `projectTrendingView`。
 *
 * ⚠️ 返回的不再是单个数组（ADR-0087 D6/D7）：头条要**显式从精选层挑**，把两层在这里拼成一个数组
 * 会让壳再也分不出层、头条规则只能退回「池序首个」= 隐式耦合到拼接顺序。
 */
export function useTrendingEvents(options: UseTrendingEventsOptions) {
  const { api } = usePlatformRuntime();
  return useQuery<TrendingSurface, Error, TrendingLayers>({
    ...trendingQueryOptions(api, options),
    select: selectLayers,
  });
}

/**
 * Hot topics 榜（ADR-0086）——**同一份响应的另一半**，故与 `useTrendingEvents` 共用 queryKey：
 * 零新端点、零新请求、零新缓存层，跟着现有 60s 走。榜空 / 尚未到达 ⇒ `data` 为空数组或 `undefined`，
 * 壳据此整栏不渲、横幅满宽。
 */
export function useTrendingHotTopics(options: UseTrendingEventsOptions) {
  const { api } = usePlatformRuntime();
  return useQuery<TrendingSurface, Error, readonly HotTopic[]>({
    ...trendingQueryOptions(api, options),
    select: (surface) => surface.hotTopics,
  });
}
