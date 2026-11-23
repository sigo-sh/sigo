/**
 * fetchSurfaceFacetCounts — **全部 9 个 registry 面**侧栏计数的**服务端左项**（ADR-0084 **D7** 票 08 起、
 * **D8** 票 09 扩到 union 三面、票 10 补齐 root-universe 四面）。
 *
 * 每档一发 `/events/pagination?limit=1` 取 `totalResults`；**「这一档查什么」整个委托给 `surfaceTagQuery`**
 * ——与网格直查同一个来源。两处各写一份公式就是「侧栏说 35、网格画出 98」那类不一致的来源：
 *
 * ```
 * union 面（tech/culture/iran/sports/esports）
 *   每档: totalResults( tag_slug=<档> & closed=false )                 ← AND 段恒真 no-op，整段删掉
 *   All:  totalResults( tag_id=<该面全部 root id 重复传 = OR> & closed=false )
 *
 * root-universe 面（politics/finance/economics/geopolitics）
 *   每档: totalResults( tag_slug=<子档> & tag_id=<父 id> & closed=false )  ← 🔴 AND 不可省
 *   All:  totalResults( tag_id=<父 id> & closed=false )
 * ```
 *
 * 票 06 实测：union 桶 17/17 个 ratio 恰好 1.00×（桶 slug ∈ 并集条件 ⇒ 跨垂类污染结构上不可能）；
 * root-universe 桶污染 **1.01×–2.80×**（`finance/weekly` 98→35 被 BTC/ETH/SOL/XRP 串入）。
 * 票 09 复核 union 三面逐档相等；票 10 复核 root-universe 四面全 69 档（65 子档 + 4 个 `All`）逐档相等（哨兵爬父宇宙本地分桶对拍）。
 *
 * **`Live` 档不在这里**（仅 sports/esports 有）——它是时间谓词，服务端算不出来（`ended` 参数不存在且被静默
 * 吞、`start_date_max` 过的是 `startDate` 不是 `startTime`，FINDINGS-surfaces §B）。它由 `fetchSurface` 的
 * `combine` 从工作集里那条 `live=true` 窄查询白拿（零额外请求）；**无该档的面连 `combine` 都不注**。
 *
 * ⚠️ **查询里没有任何时间参**（口径 = `closed=false`，与已退役的 `full-scan` 路径逐字一致）⇒ 无需
 * `cacheAlignedIso` 量化：URL 本就与时刻无关，全站共享同一组缓存键。
 */
import { FACET_ALL } from "../../../domain/calculators/browse/facetSurface";
import {
  surfaceFacetSlugs,
  type SurfaceKey,
} from "../../../domain/calculators/browse/predictionSurfaceRegistry";
import { surfaceTagQuery } from "../tags/surfaceTagIds";
import { fetchEventsTotals } from "./fetchEventsTotals";

export interface FetchSurfaceFacetCountsOptions {
  readonly signal?: AbortSignal;
}

/**
 * 某面各 tag 档 + `All` 的**全库真值计数**（`{ all, [facetSlug]: n }`；`live` 档不在内，见文件头）。
 * 取数池（并发上限 / 失败即整体拒绝）共用 `fetchEventsTotals`，本文件只回答「这一档查什么」。
 */
export async function fetchSurfaceFacetCounts(
  key: SurfaceKey,
  options: FetchSurfaceFacetCountsOptions = {},
): Promise<Readonly<Record<string, number>>> {
  return fetchEventsTotals(
    [FACET_ALL, ...surfaceFacetSlugs(key)],
    // `FACET_ALL` 正是 `surfaceTagQuery` 认的 `all` 哨兵 ⇒ 直接透传，不必在这里再分一次支。
    (facet) => ({ ...surfaceTagQuery(key, facet), closed: false }),
    options.signal,
  );
}
