/**
 * Crypto surface canonical split reads —— bespoke 面的**服务端读聚合**（BFF 数据核，ADR-A / 票 03）。
 *
 * = 通用脊柱 `fetchFacetSurface`（ADR-0075 D1）的 **crypto 实例**：注入 crypto 的领域差异件——
 * ① 取数 = **按 facet×type 直查的窄查询组**（`narrow` source，ADR-0084 D1；4~5 次并行上游取代旧的 20 次
 * 串行翻页，形状与判据见 `narrowQueries`）；
 * ② gamma 查询 `active/closed/end_date_min` 剔僵尸；③ `select = selectLiveMarkets` 滚动窗口 collapse
 * （ADR-0074，**一行不动且不可省**——窄查询回的行里只有前几行是 live，其余是未来预建窗口）；
 * ④ `project` 绑 crypto 的 `{facet, type}` 二维（类型 pill 第二维是 crypto 侧正交胶水，不进脊柱）。
 *
 * **窄查询同时修掉一个线上 bug**：旧的全量翻页被 2000 行硬顶（已随票 10 退役的 offset 批量翻页）砍掉 ≥42% 工作集
 * （真实宇宙 3448–3471）、且 `order=volume24hr` 在滚动窗口上大量 null 使 offset 翻页不稳（2000 行里 95 行重复）
 * ⇒ 实测漏掉 xrp / bnb **当前**的 5M 窗口，collapse 退而取次早的，网格显示**还没开盘的下一个窗口**（ADR-0084 背景）。
 *
 * **侧栏计数走服务端公式**（ADR-0084 D2，票 03）：`type=all` 时 17 发并行 `/events/pagination` 拿非滚动
 * 左项 + 工作集里已 collapse 的滚动窗口当右项（零额外请求）；选了 type 时非滚动宇宙已被一发 keyset 查询
 * 拉全 ⇒ 本地分桶即真值。**这修掉的是错值不只是慢**：旧的 2000 行本地分桶实测 `all` 档显 259、真值 403。
 *
 * **BFF（边缘 Worker）与 dev vite 中间件共用同一函数**（ADR-0070 同构）——纯 I/O + domain 投影，零 React。
 * 判官 = docs.polymarket.com + findings/01（`.scratch/prediction-perf/FINDINGS.md`）。
 */
import {
  combineCryptoFacetCounts,
  projectCryptoSurface,
  selectLiveMarkets,
} from "../../../domain/calculators/browse/cryptoSurface";
import { isAllFacet } from "../../../domain/calculators/browse/facetSurface";
import type { PredictionEvent } from "../../../domain/entities/PredictionEvent";
import {
  CRYPTO_CADENCE_SLUGS,
  isRollingCadence,
} from "../../../domain/value-objects/cryptoTaxonomy";
import {
  cacheAlignedIso,
  WORKING_SET_CACHE_GRID_MS,
  type GammaQueryParams,
} from "../client/gammaQuery";
import {
  CRYPTO_ROOT_TAG,
  GAMMA_CRYPTO_TAG_ID,
  GAMMA_ROLLING_CADENCE_TAG_IDS,
} from "../tags/cryptoTagIds";
import { fetchCryptoFacetCounts } from "./fetchCryptoFacetCounts";
import { GAMMA_PAGE_SIZE } from "./fetchEventsByKeyset";
import {
  fetchFacetSurfaceCounts,
  fetchFacetSurfaceEvents,
  type FacetCountsSource,
  type FacetSurfaceCountsResponse,
  type FacetSurfaceEventDto,
  type FacetSurfaceEventsResponse,
  type FetchFacetSurfaceOptions,
  type NarrowQuery,
} from "./fetchFacetSurface";

/** 全部滚动 cadence facet slug（滚动 live 窗口按 cadence 逐个取，取法见 `rollingWindowQuery`）。 */
const ROLLING_CADENCE_FACETS = CRYPTO_CADENCE_SLUGS.filter((slug) => isRollingCadence(slug));

/**
 * 时间过滤共用参：`active/closed` 上游硬过滤 + `end_date_min` 剔 endDate 早已过的僵尸窗口（findings/03）。
 *
 * `end_date_min` 量化到 60s 网格（ADR-0084 D5 L0）——毫秒精度会让每发请求的 URL 都不同，上游与自家边缘
 * 两层缓存全打穿。放宽出来的 ≤59s 由 `selectLiveMarkets` 兜（**这条路径有第二道闸**，故用粗网格；计数
 * 左项没有，用细的那个，见 `COUNT_QUERY_CACHE_GRID_MS`）。
 */
function liveWindowParams(now: Date): GammaQueryParams {
  return {
    active: true,
    closed: false,
    end_date_min: cacheAlignedIso(now, WORKING_SET_CACHE_GRID_MS),
  };
}

/**
 * 滚动档权威窗口查询的取行数。**比脊柱的 `NARROW_MIN_ROWS` 大一倍，是 L0 量化逼出来的**：
 * `end_date_min` 向下取整最多带回 59s 内刚结束的窗口，而滚动窗口边界**全系列同相位**（5M 系列在每个
 * :00/:05 一起翻）⇒ 刚过边界那一瞬，一整轮已结束窗口（实测每档 6~8 个系列）会排在 `endDate` 升序的最前面，
 * **把 live 集整体往后推一轮**。20 行配额（原本给 ~2.8 个周期的余量）会被吃掉一半以上。
 *
 * 40 = 一轮已结束窗口（≤8）+ 一轮 live（6~8）+ 余量。撞满仍由 `warnIfNarrowSetTruncated` 报警。
 */
const ROLLING_WINDOW_ROWS = 40;

/**
 * 某滚动 cadence 的**权威 live 窗口查询**：`order=endDate&ascending=true` ⇒ 各系列当前窗口全落在最前面
 * （实测最深 live 行号 6/6/8/6，`ROLLING_WINDOW_ROWS=40` 留出「一轮刚结束的窗口 + 一轮 live」的余量）
 * ⇒ `selectLiveMarkets` collapse 拿到的就是**当前**窗口。
 *
 * 🔴 这条查询是修「显示未开盘窗口」那个线上 bug 的关键：`volume24hr` 在滚动窗口上大量为 null，是不稳定
 * 排序键（旧全量路径正是因此漏掉 xrp/bnb 的当前窗口，ADR-0084 背景）。`completeness: "single-page"`
 * ⇒ 配截断守卫（live 集落在前 20 行是**观测不是保证**）。
 */
function rollingWindowQuery(cadence: string, now: Date): NarrowQuery {
  return {
    params: {
      tag_slug: cadence,
      tag_id: GAMMA_CRYPTO_TAG_ID,
      ...liveWindowParams(now),
      order: "endDate",
      ascending: true,
    },
    rows: ROLLING_WINDOW_ROWS,
    completeness: "single-page",
  };
}

/**
 * 选了 type 时的**非滚动 `type ∩ crypto` 全宇宙**查询（实测 14~47 条）。
 *
 * 🔴 **`type` 必须占服务端那一路 AND，不能只在本地过滤**：本地过滤是「先取 top-20 再筛 type」，实测
 * `facet=all&type=up-or-down` 会从 20 张卡塌成 2 张（top-20 里只有 2 条 up-or-down）——官网/今天是 20 张。
 * 反过来把整个宇宙一次取全（`exclude_tag_id` 排掉四个滚动 tag），facet 维再本地过滤就是**精确**的
 * ——这也让**侧栏计数在这条路径上不用打计数请求**（全宇宙在手，本地分桶即出全部档，findings/U1 §3）。
 *
 * 🔴 `completeness: "keyset"`：「一页装得下」是**今天的观测不是契约**（14~47 vs 单页顶 100）。宇宙一旦涨过
 * 100，单页取法会静默少算——那正是今天线上 `all` 档显 259（真值 403）的成因。∴ 走游标翻到底。
 */
function typeUniverseQuery(type: string, now: Date): NarrowQuery {
  return {
    params: {
      tag_slug: type,
      tag_id: GAMMA_CRYPTO_TAG_ID,
      exclude_tag_id: GAMMA_ROLLING_CADENCE_TAG_IDS,
      ...liveWindowParams(now),
      order: "volume24hr",
      ascending: false,
    },
    rows: GAMMA_PAGE_SIZE,
    completeness: "keyset",
  };
}

/**
 * 网格工作集的窄查询组（已绑定 facet×type）。形状由**服务端只有两路 AND** 逼出来（`tag_slug` × `tag_id`
 * 集合，重复 `tag_id` 是 OR 不是 AND ⇒ 三路谓词装不下，findings/U1）：
 *
 * | facet | type | 查询组 | 上游次数 |
 * |---|---|---|---|
 * | 滚动档 | `all` | 四个 cadence 的权威 live 窗口（网格取其中那档） | 4 |
 * | 其余 / all | `all` | 目标 tag 的成交量 top-N + 四个滚动窗口 | 5 |
 * | 任意 | 具体 | **非滚动 `type ∩ crypto` 全宇宙**（keyset 取全）+ 四个滚动窗口 | 5+ |
 *
 * 🔴 **四个滚动窗口查询恒发，不按 facet 裁**：在 `all` 与各 coin 档上，滚动窗口是**网格成员本身**
 * （BTC 的 5M/15M/1H/4h 当前窗口挂着 `bitcoin` tag，而 top-N 那条 `exclude_tag_id` 把滚动整个排掉了）
 * ⇒ 裁掉这些档的网格就凭空少卡。
 * （票 03 时它们还兼着**侧栏计数公式的右项**；ADR-0084 D4 拆端点后，计数那份右项由 `countsQueries`
 * 自己发，网格这组不再背计数的账。）
 *
 * ⚠️ **残留浪费，另票**：静态 cadence（daily/weekly/monthly/yearly）与 board 档的网格会把滚动窗口全过滤掉
 * ⇒ 这 4 发对它们纯属白发。没顺手裁是因为判据本身要先验证——「哪些 facet 可能被滚动窗口携带」今天只是
 * 对 tag 形态的观测（滚动窗口挂 crypto/type/coin/cadence 四类 tag），照观测裁掉查询正是「网格漏掉真实存在
 * 的 live 卡」那类 bug 的成因（ADR-0084 背景）。要裁就配实测收据单独一票。
 *
 * 🔴 **滚动窗口一律走 `rollingWindowQuery` 单独取，不靠成交量那条查询顺带**：成交量序里滚动窗口是残缺的
 * （只看得到 top-N 里露头的那几个），拿残缺集合做 collapse 正是「显示未开盘窗口」的成因。两条查询的结果
 * 按 event id 合并去重后再 collapse ⇒ 权威窗口一定在集合里，collapse 结果必然正确。
 *
 * `end_date_min` 已量化到 60s 网格（ADR-0084 D5 L0，票 05）：同一分钟内全世界共享同一 URL，两层缓存才有
 * 键可命中。代价是最多带回 59s 内刚结束的窗口——它们**占滚动档的取数行数**，故 `ROLLING_WINDOW_ROWS`
 * 同批从 20 上调到 40。
 */
function narrowQueries(
  facet: string | undefined,
  type: string | undefined,
  now: Date,
  gridRows: number,
): readonly NarrowQuery[] {
  const rolling = ROLLING_CADENCE_FACETS.map((cadence) => rollingWindowQuery(cadence, now));

  // 选了 type：一发拉全非滚动宇宙（网格与全档计数同源于它）+ 滚动窗口。
  if (type !== undefined && !isAllFacet(type)) return [typeUniverseQuery(type, now), ...rolling];

  // 滚动档网格：该 cadence 的权威 live 窗口已在 `rolling` 里，无需另发 top-N。
  if (facet !== undefined && isRollingCadence(facet)) return rolling;

  // 其余档 / all：目标 tag 的**非滚动**成交量 top-N（网格口径本就是成交量降序，实测 null 排最后）。
  //
  // 🔴 `exclude_tag_id` 在这条 top-N 上也不可省：滚动成员一律由上面四条权威窗口查询供给，而 coin/all 的
  // tag 宇宙里**绝大多数行是未来预建的滚动窗口**（`bitcoin` 489 行里只 48 行非滚动）——不排掉它们，20 行
  // 取数配额会被「稍后就要被 collapse 掉的未来窗口」吃光，网格因此**漏掉真实存在的非滚动 live 卡**
  // （实测 dogecoin 侧栏 7 而网格只画 6、bnb 7 vs 5）。排掉后 20 行全是真候选，逐档自洽性才成立。
  const topN: NarrowQuery = {
    params: {
      tag_slug: facet === undefined || isAllFacet(facet) ? CRYPTO_ROOT_TAG : facet,
      tag_id: GAMMA_CRYPTO_TAG_ID,
      exclude_tag_id: GAMMA_ROLLING_CADENCE_TAG_IDS,
      ...liveWindowParams(now),
      order: "volume24hr",
      ascending: false,
    },
    rows: gridRows,
    completeness: "top-n",
  };
  return [topN, ...rolling];
}

/**
 * **计数端点**的窄查询组（ADR-0084 D4）——比网格那组少一条：
 *
 * | type | 查询组 | 为什么够 |
 * |---|---|---|
 * | `all` | 只有四个滚动权威窗口 | 非滚动左项由 `fetchCryptoFacetCounts` 的 17 发 pagination 供，滚动右项只能本地 collapse |
 * | 具体 | 非滚动 `type ∩ crypto` 全宇宙（keyset 取全）+ 四个滚动窗口 | 宇宙已在手 ⇒ 本地分桶即全档真值，零计数请求 |
 *
 * 🔴 **网格那条成交量 top-N 不在这里**：它是「当前 facet 的一页」，对计数零贡献却是最大的一发
 * （~130 KB）。省掉它正是 `narrowQueries` 头上那条 🔴 记的账——网格不再背计数、计数也不再背网格。
 */
function countsQueries(type: string | undefined, now: Date): readonly NarrowQuery[] {
  const rolling = ROLLING_CADENCE_FACETS.map((cadence) => rollingWindowQuery(cadence, now));
  if (type !== undefined && !isAllFacet(type)) return [typeUniverseQuery(type, now), ...rolling];
  return rolling;
}

/**
 * 侧栏计数的取数插件（ADR-0084 D2）——**只在 `type=all` 时挂**：
 * - `type=all`：非滚动宇宙 373 条拉不动 ⇒ 17 发 `/events/pagination` 拿左项 + 工作集里的滚动窗口当右项。
 * - 选了 type：宇宙塌成 14~47 且已被 `typeUniverseQuery` 拉全 ⇒ 本地分桶即真值，**一发计数请求都不必发**
 *   （findings/U1 §3：这条路径比 type=all 还便宜）。
 */
function countsSourceFor(type: string | undefined): FacetCountsSource | undefined {
  if (type !== undefined && !isAllFacet(type)) return undefined;
  return {
    fetchServerCounts: (now, signal) =>
      fetchCryptoFacetCounts({ now, ...(signal ? { signal } : {}) }),
    combine: combineCryptoFacetCounts,
  };
}

/**
 * 已绑定 facet/type 的 crypto 投影插件（三个出口共用）。`exactOptionalPropertyTypes` ⇒ 缺省的维
 * **省略键位**而非塞 `undefined`。
 */
function cryptoProject(
  facet: string | undefined,
  type: string | undefined,
): (events: readonly PredictionEvent[]) => ReturnType<typeof projectCryptoSurface> {
  return (events) =>
    projectCryptoSurface(events, {
      ...(facet !== undefined ? { facet } : {}),
      ...(type !== undefined ? { type } : {}),
    });
}

/** 网格事件的线格式子集（= 通用脊柱 DTO；客户端经 `mapGammaEvent` 复原）。 */
export type CryptoSurfaceEventDto = FacetSurfaceEventDto;

export interface FetchCryptoSurfaceOptions extends FetchFacetSurfaceOptions {
  /** 单选 facet slug（cadence/coin/board）；`"all"`/省略 = 不过滤。 */
  readonly facet?: string;
  /** market-type slug（`up-or-down`/`multi-strikes`/`neg-risk`/`hit-price`）；`"all"`/省略 = 不过滤。 */
  readonly type?: string;
}

/**
 * **网格端点**的聚合（`GET /api/prediction/v1/crypto/events`，ADR-0084 D4）：窄查询组（4~5 次并行上游）
 * → 合并去重 → `selectLiveMarkets` → `projectCryptoSurface` 过滤/排序 → 翻页 → 裁形状。
 *
 * 与上面那个合并版的差别只有一处：**不挂 `counts` 插件** ⇒ `type=all` 时省掉 17 发 `/events/pagination`。
 * 侧栏计数改由 `fetchCryptoSurfaceCounts` 独立供给（它的缓存键不含 facet/offset，切 facet 直接命中）。
 */
export async function fetchCryptoSurfaceEvents(
  options: FetchCryptoSurfaceOptions = {},
): Promise<FacetSurfaceEventsResponse> {
  const { facet, type, ...rest } = options;
  return fetchFacetSurfaceEvents(
    {
      source: { queries: (now, gridRows) => narrowQueries(facet, type, now, gridRows) },
      select: selectLiveMarkets,
      project: cryptoProject(facet, type),
    },
    rest,
  );
}

export interface FetchCryptoSurfaceCountsOptions extends Omit<
  FetchFacetSurfaceOptions,
  "offset" | "limit"
> {
  /** market-type slug（`up-or-down`/`multi-strikes`/`neg-risk`/`hit-price`）；`"all"`/省略 = 不过滤。 */
  readonly type?: string;
}

/**
 * **计数端点**的聚合（`GET /api/prediction/v1/crypto/counts`，ADR-0084 D4）：侧栏全档计数，**只随 `type` 变**。
 *
 * `type=all`：17 发并行 `/events/pagination` 左项（`fetchCryptoFacetCounts`）+ 四发滚动权威窗口做右项；
 * 选了 type：一发 keyset 拉全非滚动宇宙 + 四发滚动窗口，本地分桶即真值（零计数请求）。
 *
 * ⚠️ 别与 `fetchCryptoFacetCounts` 混：那个是本函数内部的**左项取数**（17 发 pagination 的原始数字），
 * 本函数是**端点级出口**（左项 + 滚动右项合成后的全档计数）。
 */
export async function fetchCryptoSurfaceCounts(
  options: FetchCryptoSurfaceCountsOptions = {},
): Promise<FacetSurfaceCountsResponse> {
  const { type, ...rest } = options;
  const counts = countsSourceFor(type);
  return fetchFacetSurfaceCounts(
    {
      source: { queries: (now) => countsQueries(type, now) },
      select: selectLiveMarkets,
      // facet **刻意不绑**：计数是全档真值，不随侧栏选中项变——这正是本端点缓存能全站共享的理由。
      project: cryptoProject(undefined, type),
      ...(counts !== undefined ? { counts } : {}),
    },
    rest,
  );
}
