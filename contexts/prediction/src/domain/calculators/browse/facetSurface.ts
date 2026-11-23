/**
 * facetSurface — facet 浏览面的**通用页面级领域投影**（分桶 + 计数 + 单选 facet 过滤 + 排序）。
 *
 * 这是 crypto surface 那条 bespoke 管道抽出的**通用脊柱**（ADR-0075 D1）——crypto 与 weather 两实例
 * 复用之：给定一份工作集事件 + 一组 curated facet 定义（`{slug, matches}`），吐 ① 侧栏全档计数
 * ②当前单选 facet 过滤后、按成交量降序的事件列表。纯函数、React-free（domain 铁律）——**BFF（服务端
 * 边缘）与客户端 hook 共用同一份**。
 *
 * **单维单选**：这里只处理「一条单选 facet 列表」这一维（`facet` = 单个 slug，`"all"`/省略 = 不过滤）。
 * crypto 的**类型 pill 第二维**是 crypto 侧的正交胶水（在 `projectCryptoSurface` 里对工作集**预过滤**后
 * 再喂进本函数），不进脊柱——恰是两实例的语义分叉处（ADR-0075 D1「差异件各当插件」）。
 *
 * **桶谓词而非裸 tag**：每个 facet = `{slug, matches}`，`matches` 是任意 `(event) => boolean`。crypto 全是
 * `e => e.hasTag(slug)`；weather 的 `Global` = 余项谓词（in union 且不落任何具体桶，票 02）——故脊柱不假设
 * 「slug === tag」，把「怎么算属于这个桶」留给各实例。
 */
import type { PredictionEvent } from "../../entities/PredictionEvent";

/** 侧栏「All」档 + 「无 facet 选择」哨兵值（URL 无 facet 段 = 不按 facet 过滤）。 */
export const FACET_ALL = "all";

/**
 * 一个 facet 桶的定义：`slug`（= URL path 段 + 计数键）+ `matches`（判定某 event 是否属于该桶）。
 * 顺序即计数/侧栏遍历顺序。
 */
export interface FacetDef {
  readonly slug: string;
  readonly matches: (event: PredictionEvent) => boolean;
}

export interface FacetSurfaceProjection {
  /**
   * 侧栏全档计数：`{ all: <工作集总数>, [facetSlug]: <该档条数> }`。
   * 每个已知 facet slug 都有键（哪怕 0）——侧栏常驻可切走，空档显 0 而非消失（诚实）。
   */
  readonly facets: Readonly<Record<string, number>>;
  /** 当前 facet 过滤后、按 `volume24hr` 降序的事件（未翻页——分页由 BFF/壳按 offset/limit 切）。 */
  readonly matched: readonly PredictionEvent[];
  /** = `matched.length`（当前过滤下的匹配总数，供 hasMore 判定）。 */
  readonly total: number;
}

/** facet 是否为「不过滤」（省略 / 空串 / `"all"` 哨兵）。 */
export function isAllFacet(facet: string | undefined): boolean {
  return facet === undefined || facet === "" || facet === FACET_ALL;
}

/**
 * 工作集事件 → 侧栏计数 + 当前单选 facet 过滤网格。
 *
 * 计数遍历全部 `facets` 定义（每档 = 满足其 `matches` 的条数，含 0）；网格 = 当前 facet 过滤 + `volume24hr`
 * 降序（JS `sort` 稳定 → 同量保序）。`activeFacet` 命中某 `FacetDef` → 用它的 `matches` 过滤；未命中任何
 * 定义的非 `"all"` slug → 退化为 `hasTag(activeFacet)`（保 crypto「任意 tag 都能过滤」的旧行为；壳层已守
 * 非法 facet 落 All，故这只影响直接 curl 手改 URL 的边角）。
 *
 * `compare` = **可选排序差异件**（第四件插件，与 `gammaParams`/`select`/`project` 同构，ADR-0075「差异件
 * 各当插件」）：省略 = 缺省 volume24hr 降序；传入则在缺省序**之上**再稳定排一趟（∴ 比较器判平局时保住
 * volume 序）。crypto 的 rolling 面借此换成 curated 资产序（ADR-0079）。
 *
 * ⚠️ 排序必须留在本投影里：`fetchFacetSurface` 是**先 project 排序、再按 offset/limit 切页**，挪到壳层
 * 会让翻页顺序错乱。
 */
export function projectFacetSurface(
  events: readonly PredictionEvent[],
  facets: readonly FacetDef[],
  activeFacet?: string,
  compare?: (a: PredictionEvent, b: PredictionEvent) => number,
): FacetSurfaceProjection {
  // ① 侧栏计数：All = 工作集总数；每个 facet = 满足其谓词的条数。
  const counts: Record<string, number> = { [FACET_ALL]: events.length };
  for (const def of facets) counts[def.slug] = 0;
  for (const event of events) {
    for (const def of facets) {
      // slug 上面已预置 0，`?? 0` 仅满足 noUncheckedIndexedAccess。
      if (def.matches(event)) counts[def.slug] = (counts[def.slug] ?? 0) + 1;
    }
  }

  // ② 网格 = 当前 facet 过滤（命中定义用其谓词、否则退化 hasTag），按成交量降序。
  const activeDef = facets.find((def) => def.slug === activeFacet);
  const filtered = (
    isAllFacet(activeFacet)
      ? events
      : events.filter(activeDef ? (e) => activeDef.matches(e) : (e) => e.hasTag(activeFacet!))
  )
    .slice()
    .sort((a, b) => b.volume24hr.comparedTo(a.volume24hr) ?? 0);

  // ③ 可选差异件：在 volume 序**之上**稳定重排（平局保住 volume 序——沉底项彼此仍按成交量降序）。
  const matched = compare === undefined ? filtered : filtered.slice().sort(compare);

  return { facets: counts, matched, total: matched.length };
}
