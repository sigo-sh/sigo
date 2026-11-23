/**
 * useEventBySlug — 详情页按服务端 slug 取单个 event 的读 hook（React Query 包 Gamma 发现 REST）。
 *
 * 平台中立 headless。返回归一化 `PredictionEvent | null`（未命中 → null，页面渲空态）。
 * `enabled` 守 slug 为空的场景。全公共免鉴权、零身份。
 */
import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";

import type { PredictionEvent } from "../../../domain/entities/PredictionEvent";
import { fetchEventBySlug } from "../../../infrastructure/gamma/fetch/fetchEventBySlug";

/**
 * 未结算事件的轮询间隔（ms）。
 *
 * 盘会在用户**停在页上**时结束（updown 5m 窗尤其），而 `closed` 只会在重取时翻转——不轮询就永远
 * 停在下单票据上。已全部结算后停轮询：终局事实不会再变。形状照抄 `useCryptoWindow`。
 */
const UNRESOLVED_POLL_MS = 30_000;

/** 该事件的每条腿都已结算 ⇒ 没什么可等的了。空 markets 视为「还没到齐」，继续轮询。 */
function isFullyResolved(event: PredictionEvent | null | undefined): boolean {
  if (!event || event.markets.length === 0) return false;
  return event.markets.every((market) => market.isResolved);
}

/**
 * 这一发的 query 定义**本身**（key + fn + 新鲜度策略），供 hook 与**预取**共用。
 *
 * 🔴 **导出它而不是只导出 hook**：壳要在用户 hover 兄弟窗时提前把 event 拉进缓存
 * （`queryClient.prefetchQuery(eventBySlugQueryOptions(slug))`）。若预取方自己拼一份 queryKey /
 * staleTime，两处一漂就变成「预取了 A、读的是 B」——预取静默失效且**没有红灯**（本仓「第二份真相」前科）。
 */
export function eventBySlugQueryOptions(slug: string, locale: string) {
  return queryOptions<PredictionEvent | null>({
    queryKey: ["prediction", "event", slug, locale],
    queryFn: ({ signal }) => fetchEventBySlug({ slug, locale, signal }),
    staleTime: UNRESOLVED_POLL_MS,
    refetchInterval: (query) => (isFullyResolved(query.state.data) ? false : UNRESOLVED_POLL_MS),
  });
}

export function useEventBySlug(slug: string, locale: string) {
  return useQuery({
    ...eventBySlugQueryOptions(slug, locale),
    enabled: slug.length > 0,
    /**
     * 🔴 **换 slug 时旧 event 原样留在屏上**（`isPlaceholderData` 为真），不落回 `undefined`。
     *
     * 详情页把 `undefined` 渲成整页 spinner ⇒ 每次切窗都把 body 整棵拆掉重建：标的价曲线累积的
     * buffer 归零、盘口 WS 重连、切换条重取。而切窗在语义上**不是换页面，是同一个 Rolling series
     * 换 Anchor instance**——旧读数留半拍远比整页塌掉诚实。
     *
     * 「首次进页仍要 Loading」由此**零特判**成立：那时没有上一份数据 ⇒ placeholder 不存在
     * ⇒ `isPending` 照旧为真。
     *
     * ⚠️ 代价是那半拍里屏上的数字属于**上一个窗**——调用方必须按 `isPlaceholderData` 把这些面
     * 标成在刷新，并**掐掉下单/盘口的交互**（否则用户可能对着上一窗的 tokenId 下单）。
     */
    placeholderData: keepPreviousData,
  });
}
