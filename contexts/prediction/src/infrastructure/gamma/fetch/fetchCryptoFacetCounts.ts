/**
 * fetchCryptoFacetCounts — 侧栏全档计数的**服务端左项**（ADR-0084 D2，`type=all` 那条路径）。
 *
 * 17 档（16 个 curated facet + `all`）各一发 `/events/pagination`，**全并行**：
 *
 * ```
 * totalResults( tag_slug=<facet 或 root tag crypto>
 *             & tag_id=21                                   ← crypto 那一路服务端 AND
 *             & exclude_tag_id=[5M,15M,1H,4h]               ← 滚动窗口整个推到服务端排除
 *             & active=true & closed=false & end_date_min=<now> & limit=1 )
 * ```
 *
 * **公式对着 3462-event 全量爬（`/events/keyset`）逐档校验、17/17 精确命中**（findings/01「计数判据表」+
 * 附录 A）。它替掉的是「拉 2000 行本地分桶」——那条路径不只是慢：2000 行硬顶砍掉 ≥42% 工作集，实测
 * `all` 档显示 259、真值 403。
 *
 * 右项（滚动 live 窗口的贡献）**不在本文件**：它由 `combineCryptoFacetCounts` 从网格那四个滚动窄查询的
 * 结果里白拿（零额外请求）。**选了 type 时整条路径不走这里**——那时非滚动宇宙塌成 14~47 条，网格那一发
 * 就把全宇宙拉全了，本地分桶即出全部 12 档（findings/U1 §3~4）。
 *
 * ⚠️ 上游次数：17 发都是 `limit=1` 的小响应（~7–29 KB）。`/events` 限额 500 req/10s（超限是**节流不报错**）
 * ⇒ 与网格那 5 发合计 22 次，仍远低于配额；真正省的是字节数（18.4 MB → ~0.8 MB）。
 */
import { CRYPTO_FACET_ALL } from "../../../domain/calculators/browse/cryptoSurface";
import { CRYPTO_FACET_SLUGS } from "../../../domain/value-objects/cryptoTaxonomy";
import {
  cacheAlignedIso,
  COUNT_QUERY_CACHE_GRID_MS,
  type GammaQueryParams,
} from "../client/gammaQuery";
import {
  CRYPTO_ROOT_TAG,
  GAMMA_CRYPTO_TAG_ID,
  GAMMA_ROLLING_CADENCE_TAG_IDS,
} from "../tags/cryptoTagIds";
import { fetchEventsTotals } from "./fetchEventsTotals";

export interface FetchCryptoFacetCountsOptions {
  /** 时间判定的 now（与网格窄查询、`selectLiveMarkets` 共用同一时刻）。 */
  readonly now: Date;
  readonly signal?: AbortSignal;
}

/**
 * 某档的计数查询参（`tag_slug` 之外的部分 17 档逐字相同）。
 *
 * `end_date_min` 量化到缓存网格（ADR-0084 D5 L0）让这 17 发在同一格内成为**全站同一组 URL**，吃得到上游
 * `max-age=300` 与自家边缘缓存。
 *
 * 🔴 **用的是细网格（10s）不是工作集那条的 60s**：本查询的结果**不过 `selectLiveMarkets`**——`totalResults`
 * 是上游直接给的数，量化放宽多少就可能多算多少，而同 cadence 的非滚动窗口**同刻一起结束** ⇒ 粗网格下
 * 轮换点之后那一段会**整批**多算（daily 22 报成 44），正是票 03 刚修掉的那类错值。判据见
 * `COUNT_QUERY_CACHE_GRID_MS`。
 */
function countQuery(tagSlug: string, now: Date): GammaQueryParams {
  return {
    tag_slug: tagSlug,
    tag_id: GAMMA_CRYPTO_TAG_ID,
    exclude_tag_id: GAMMA_ROLLING_CADENCE_TAG_IDS,
    active: true,
    closed: false,
    end_date_min: cacheAlignedIso(now, COUNT_QUERY_CACHE_GRID_MS),
  };
}

/**
 * 侧栏各档的**非滚动真值**（`{ all, [facetSlug]: n }`）。取数池（并发上限 6 / 任一发失败即整体拒绝）
 * 共用 `fetchEventsTotals`——判据与实测表都在那个文件头；本文件只回答「这一档查什么」。
 */
export async function fetchCryptoFacetCounts(
  options: FetchCryptoFacetCountsOptions,
): Promise<Readonly<Record<string, number>>> {
  const { now, signal } = options;
  return fetchEventsTotals(
    [CRYPTO_FACET_ALL, ...CRYPTO_FACET_SLUGS],
    (key) => countQuery(key === CRYPTO_FACET_ALL ? CRYPTO_ROOT_TAG : key, now),
    signal,
  );
}
