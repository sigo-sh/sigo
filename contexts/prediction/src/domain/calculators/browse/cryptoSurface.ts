/**
 * cryptoSurface — crypto bespoke 面的**页面级领域投影**（分桶 + 计数 + facet×type 交集 + 排序）。
 *
 * 纯函数、React-free（domain 铁律）——**BFF（服务端边缘）与客户端 hook 共用同一份**（跑边缘是部署
 * 选择，不是另写一遍）。喂 `PredictionEvent[]`（BFF 已翻页越过 Gamma 100-cap 拉回的活跃 crypto 工作集），
 * 吐：① 全部单选 facet 档的计数（联动当前 type 选择）② 当前 facet×type 过滤后、按成交量降序的事件列表。
 *
 * **交互模型 = 侧栏单选 facet + 类型 pill 正交二维**（findings/01 官网实测；PRD D3）：
 * - `facet` = cadence/coin/board 混在一条单选列表里的**单个 slug**；`"all"`/省略 = 不按 facet 过滤。
 * - `type`  = market-type 第二维单选；`"all"`/省略 = 不按类型过滤。
 * 计数口径：每档 count = 「当前 type 过滤集」里带该 facet tag 的事件数（∴ 选 type 时侧栏 count 联动）。
 */
import type { PredictionEvent } from "../../entities/PredictionEvent";
import {
  CRYPTO_FACET_SLUGS,
  cryptoAssetOrderIndex,
  isRollingCadence,
} from "../../value-objects/cryptoTaxonomy";
import {
  FACET_ALL,
  projectFacetSurface,
  type FacetDef,
  type FacetSurfaceProjection,
} from "./facetSurface";

/** 侧栏「All」档 + 「无 facet 选择」哨兵值（= 通用脊柱 `FACET_ALL`，URL 无 facet 段 = 全部 crypto）。 */
export const CRYPTO_FACET_ALL = FACET_ALL;

export interface CryptoSurfaceQuery {
  /** 单选 facet slug（cadence/coin/board）；`"all"`/省略 = 不过滤。 */
  readonly facet?: string;
  /** market-type slug（`up-or-down`/`multi-strikes`/`neg-risk`/`hit-price`）；`"all"`/省略 = 不过滤。 */
  readonly type?: string;
}

/** crypto surface 投影 = 通用脊柱投影（单维单选 facet 计数 + 过滤 + 排序）。 */
export type CryptoSurfaceProjection = FacetSurfaceProjection;

/** crypto 侧栏全档 = 每个 curated facet slug 一个「带该 tag」谓词桶（脊柱 `FacetDef` 形态）。 */
const CRYPTO_FACET_DEFS: readonly FacetDef[] = CRYPTO_FACET_SLUGS.map((slug) => ({
  slug,
  matches: (event: PredictionEvent) => event.hasTag(slug),
}));

/** 事件 endDate 的毫秒时间戳；无 / 非法 → null（无法判定窗口）。 */
function endDateMs(event: PredictionEvent): number | null {
  if (event.endDateIso === null) return null;
  const ms = Date.parse(event.endDateIso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * 滚动系列成员的 collapse 键 `{ series, end }`；**非滚动 / 无 seriesSlug / 无 endDate → null**（不参与
 * collapse，原样保留）。map-build 与 final-filter 两趟共用此判据（免重复写守卫 + 口径漂移）。
 */
function rollingCollapseKey(event: PredictionEvent): { series: string; end: number } | null {
  const rolling = event.cadence !== null && isRollingCadence(event.cadence);
  const end = endDateMs(event);
  if (!rolling || event.seriesSlug === null || end === null) return null;
  return { series: event.seriesSlug, end };
}

/**
 * `selectLiveMarkets` — 从 gamma 拉回的原始 crypto 全集里选出「当前真正可下单的 live 集」（票 09，findings/03）。
 *
 * 这是 crypto surface 的**语义核**——count / grid / LIVE 徽全部从它派生 → 天然自洽。两步：
 *
 * ① **Tradeable predicate**：剔 `endDate <= now`——同时剔掉**已结束窗口**和 gamma 里 `active:true/closed:false`
 *    但 endDate 早已过的**僵尸窗口**（findings/03 坐实：`active`/`closed`/`acceptingOrders` 都区分不了僵尸，
 *    **endDate 是唯一判据**）。无 endDate 的事件保留（无法证伪已结束，保守，对齐 mapGammaMarket「漏画比误杀保守」）。
 *    ⚠️ 完整 tradeable = `active && !closed && endDate > now`，但 `active/closed` 由**上游 gamma 查询硬过滤**
 *    （`active=true&closed=false`，见 fetchCryptoSurface），本函数只补 endDate 那半（entity 不带 active/closed）。
 *
 * ② **滚动系列 collapse**：cadence ∈ rolling 集（5M/15M/1H/4h）的事件同一时刻仅一个 live 实例——按 `seriesSlug`
 *    分组，每组只留 **endDate 最早**的一条（= 当前 live 窗口）。`seriesSlug` 比 coin tag 稳（HYPE 无 curated
 *    coin tag 但有 seriesSlug）。粗 cadence（daily+）/ 无 seriesSlug / 无 endDate **不 collapse**。
 *
 * 纯函数、React-free、`now` 注入（不自取时钟）。**保序**（下游 `projectCryptoSurface` 再按 volume 排序）。
 */
export function selectLiveMarkets(
  events: readonly PredictionEvent[],
  now: Date,
): readonly PredictionEvent[] {
  const nowMs = now.getTime();

  // ① Tradeable：剔僵尸/已结束（endDate <= now）；无 endDate 保留。
  const tradeable = events.filter((e) => {
    const end = endDateMs(e);
    return end === null || end > nowMs;
  });

  // ② 每个滚动系列的当前 live 实例 = endDate 最早的窗口。
  const soonestEndBySeries = new Map<string, number>();
  for (const e of tradeable) {
    const key = rollingCollapseKey(e);
    if (key === null) continue;
    const incumbent = soonestEndBySeries.get(key.series);
    if (incumbent === undefined || key.end < incumbent) soonestEndBySeries.set(key.series, key.end);
  }

  // 非滚动 / 无 series / 无 endDate → 原样保留；滚动系列成员 → 只留最早 endDate 那条（并列全留，罕见）。
  return tradeable.filter((e) => {
    const key = rollingCollapseKey(e);
    return key === null || key.end === soonestEndBySeries.get(key.series);
  });
}

/**
 * **curated 资产序比较器**（rolling 面专用，ADR-0079）——照抄官方前端在 5M/15M/1H/4H 四档的行为：
 * 丢弃 `volume_24hr` 序、改按 `CRYPTO_UPDOWN_ORDER` 下标排，认不出的资产 `+∞` 沉底。
 *
 * 为什么滚动面不能按成交量排：`selectLiveMarkets` 已把每个滚动系列 collapse 成「当前那一个窗口」，
 * 该窗口的 `volume24hr` **每 5 分钟从 0 重新累积** → 是噪声键，顺序几分钟抖一次（实测官方顺序 8/8 采样
 * 跨窗口切换纹丝不动，因为它压根不看成交量）。粗 cadence（daily+）无 collapse，成交量仍是真信号，故不换。
 *
 * 平局返 0：交给 `projectFacetSurface` 的稳定排序保住底层 volume 序（沉底项彼此仍按成交量降序）。
 */
function compareByCuratedAsset(a: PredictionEvent, b: PredictionEvent): number {
  const indexA = cryptoAssetOrderIndex(a.asset);
  const indexB = cryptoAssetOrderIndex(b.asset);
  return indexA === indexB ? 0 : indexA - indexB;
}

/** type 是否为「不过滤」（省略 / 空串 / `"all"` 哨兵）。 */
function isAllType(type: string | undefined): boolean {
  return type === undefined || type === "" || type === CRYPTO_FACET_ALL;
}

/**
 * **服务端计数公式的两项相加**（ADR-0084 D2 —— `type=all` 那条路径的计数装配）：
 *
 * ```
 * live_count(F) = totalResults(tag_slug=F & tag_id=crypto & exclude_tag_id=[四滚动] & …)   ← 左项（服务端）
 *               + |{ 工作集里带 tag F 的 live 滚动窗口 }|                                  ← 右项（本地）
 * ```
 *
 * 为什么右项只能在本地算：滚动系列同刻只有一个 live 实例，而 Gamma 的 `totalResults` 数的是**全部未来预建
 * 窗口**（`tag_slug=5m` 报 2016、真值 7，288×）——collapse 是领域语义（ADR-0074），服务端表达不出来。
 * ∴ 左项用 `exclude_tag_id` 把四个滚动 cadence 整个排掉，右项从**已 collapse 的工作集**里白拿
 * （网格本来就要发那四个滚动窄查询，零额外请求）。
 *
 * 🔴 **右项只数滚动窗口**：非滚动事件已在左项里，再数一遍就是重复计数。判据 = `isRollingCadence(cadence)`
 * ——这是「哪些事件被左项排除了」的镜像，不是「计数按档分支」（后者已被 `exclude_tag_id` 推到服务端消灭）。
 *
 * 键位齐全（每个 curated facet slug + `all` 都有键，哪怕 0）：侧栏常驻可切走，空档显 0 而非消失。
 */
export function combineCryptoFacetCounts(
  serverCounts: Readonly<Record<string, number>>,
  liveEvents: readonly PredictionEvent[],
): Readonly<Record<string, number>> {
  // 右项 = 对「工作集里的滚动 live 窗口」跑同一套脊柱分桶（不另写一遍计数循环——两份计数循环
  // 迟早会在「某档该不该算进 All」这种细节上分叉）。
  const rollingLive = liveEvents.filter(
    (event) => event.cadence !== null && isRollingCadence(event.cadence),
  );
  const { facets: rollingCounts } = projectFacetSurface(rollingLive, CRYPTO_FACET_DEFS);

  const counts: Record<string, number> = {};
  for (const key of [CRYPTO_FACET_ALL, ...CRYPTO_FACET_DEFS.map((def) => def.slug)]) {
    counts[key] = (serverCounts[key] ?? 0) + (rollingCounts[key] ?? 0);
  }
  return counts;
}

/**
 * 事件流（已是 crypto 工作集） → 侧栏计数 + facet×type 过滤网格。
 *
 * crypto 的**类型 pill 第二维**是脊柱之外的正交胶水（ADR-0075 D1）：这里先按 `type` **预过滤**工作集
 * （选 type 时全部侧栏 count 联动收窄），再把 type 过滤集喂进通用脊柱 `projectFacetSurface` 做单维单选
 * facet 的计数 + 过滤 + `volume24hr` 降序。
 */
export function projectCryptoSurface(
  events: readonly PredictionEvent[],
  query: CryptoSurfaceQuery = {},
): CryptoSurfaceProjection {
  const { facet, type } = query;

  // ① type 过滤集（计数口径的基准——选 type 时全部侧栏 count 联动收窄）。
  const typeFiltered = isAllType(type) ? events : events.filter((e) => e.hasTag(type!));

  // ② 脊柱：type 过滤集 → 侧栏计数（All + 每 curated facet）+ facet 过滤网格。
  //    排序：rolling 四档换 curated 资产序，其余维持 volume24hr 降序（见下）。
  const compare =
    facet !== undefined && isRollingCadence(facet) ? compareByCuratedAsset : undefined;
  return projectFacetSurface(typeFiltered, CRYPTO_FACET_DEFS, facet, compare);
}
