/**
 * useSeriesWindows — Instance strip 的**薄读**：同一 Rolling series 里 **Viewport origin** 附近的兄弟
 * Window instance（PRD B2/B7，票 03；基准从锚换成原点见 ADR-0065 Addendum 10 A-10.3）。
 *
 * 🔴 **降级是一等公民**（US 32/33）：取不到就返回空数组——壳据此让**整行安静地不出现**，
 * 图 / 盘口 / 下单全部照常。这里**不抛、不做 error 态、不给 Retry**（本仓前科：`/book` 的 404 被
 * 一把 catch 归为 error ⇒ 已结算市场显示一个永远点不成功的 Retry）。
 *
 * 🔴 **`live` 不在响应里**：服务端只给 `endMs`，谁是 Live instance 由壳逐秒派生
 * （`liveInstanceSlug`，B7）——随时钟翻面的布尔值一旦烘进缓存快照就会馊。
 */
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { usePlatformRuntime } from "@sigla/runtime-registry";

import {
  isSeriesWindowCadence,
  type WindowInstance,
} from "../../../domain/value-objects/seriesWindows";
import { fetchSeriesWindowsApi } from "../../../infrastructure/api/fetchSeriesWindowsApi";

export interface UseSeriesWindowsInput {
  /** Viewport origin 的 slug（落地时 = 锚）；`null` ⇒ 不取数。 */
  readonly slug: string | null;
  /** cadence facet slug；不在射程内（weekly+ 无窗口长度定义）⇒ 不取数。 */
  readonly cadence: string | null;
}

/**
 * 轮询间隔（ms）：窗口滚动时这一行要自己更新——刚结束的窗长出胜负、新的未来窗上架（US 19）。
 * 与 BFF 的短缓存档（`max-age=15`）同量级：轮询比 TTL 密，多出来的发必然拿到同一份边缘副本。
 */
const WINDOWS_POLL_MS = 15_000;

export function useSeriesWindows(input: UseSeriesWindowsInput): readonly WindowInstance[] {
  const { slug, cadence } = input;
  const enabled = slug !== null && cadence !== null && isSeriesWindowCadence(cadence);
  const { api } = usePlatformRuntime();

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- api 是平台运行时注入的页面常量（API origin 页面生命周期内不变），不参与缓存身份
  const query = useQuery<readonly WindowInstance[]>({
    queryKey: ["prediction", "series-windows", slug, cadence],
    queryFn: ({ signal }) => fetchSeriesWindowsApi(api, { slug: slug!, cadence: cadence!, signal }),
    enabled,
    staleTime: WINDOWS_POLL_MS,
    refetchInterval: WINDOWS_POLL_MS,
    /**
     * 🔴 **换原点时旧那份清单留着**：queryKey 带原点 slug（服务端按它算 ±12 个兄弟窗，语义上必须带）
     * ⇒ 不留旧数据的话，边缘推进换 queryKey 的瞬间 `data` 落空、整行 `null`、行高塌一下——**塌掉的正是
     * 他手指底下那个控件**。旧原点那份 ±12 里本来就含新原点的邻居，留着完全够排下一屏。
     */
    placeholderData: keepPreviousData,
  });

  return query.data ?? EMPTY;
}

/** 恒等空集——每次返回新 `[]` 会让消费方的记忆化白做（本行随价格 feed 每秒重渲）。 */
const EMPTY: readonly WindowInstance[] = [];
