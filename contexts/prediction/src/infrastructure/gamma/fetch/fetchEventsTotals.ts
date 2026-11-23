/**
 * fetchEventsTotals — 一组侧栏档计数的**并发取数池**（ADR-0084 D2 左项的共用取法；crypto 与窄查询面各自
 * 只提供「这一档查什么」）。
 *
 * 🔴 **限并发不是礼貌是更快**：crypto 侧实测对拍（22 发全并行 vs 网格并行 + 计数并发 6，同一份查询组）——
 *
 * | | 墙钟 | 单发 p50 | 单发最慢 |
 * |---|---|---|---|
 * | 全并行 22 | 6.5s | 2770ms | 6448ms |
 * | **计数并发 6** | **5.0s** | **1114ms** | **2346ms** |
 *
 * 瓶颈不是 Gamma 的配额（500 req/10s，我们才十几发），是自己把链路挤爆：不限并发时实测出现过连
 * `limit=1` 的计数发都 `TimeoutError`。⚠️ 这不是瀑布——6 发一波、波与波之间不等全部完成（谁回来谁接
 * 下一个），且与网格取数**同时**在跑。
 */
import type { GammaQueryParams } from "../client/gammaQuery";
import { fetchEventsTotal } from "./fetchEventsTotal";

/** 并发上限（判据见文件头那张实测表）。 */
const COUNT_CONCURRENCY = 6;

/**
 * 逐档取 `totalResults` → `{ [facetKey]: n }`。`queryFor` 把档 key 映射成该档的查询参。
 *
 * 任一发失败 → 整个 Promise 拒绝（调用方转 502）：**部分成功的计数比没有计数更糟**——它看起来像真值。
 */
export async function fetchEventsTotals(
  facetKeys: readonly string[],
  queryFor: (facetKey: string) => GammaQueryParams,
  signal?: AbortSignal,
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  // 并发 `COUNT_CONCURRENCY` 条「工人」共吃一条队列：谁回来谁领下一个 key（无波次栅栏）。
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(COUNT_CONCURRENCY, facetKeys.length) }, async () => {
      while (next < facetKeys.length) {
        const facetKey = facetKeys[next++]!;
        counts[facetKey] = await fetchEventsTotal(queryFor(facetKey), signal);
      }
    }),
  );
  return counts;
}
