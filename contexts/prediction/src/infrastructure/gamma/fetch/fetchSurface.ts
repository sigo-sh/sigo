/**
 * Registry surface canonical split reads —— 纯浏览 facet 面的**服务端读聚合**（BFF 数据核，ADR-0077 D2）。
 *
 * = 通用脊柱 `fetchFacetSurface`（ADR-0075 D1）按 registry key 参数化的**统一实例**——取代 tech/culture 那两套
 * 逐字 twin（`fetchTechSurface`/`fetchCultureSurface`）。注入的领域差异全从 `PREDICTION_SURFACE_REGISTRY` 取。
 *
 * **九个面走同一条路**（票 10 起：`full-scan` 已退役，`isNarrowSurface` 这个分派谓词随之消失）——网格
 * 按当前 facet 一发直查、侧栏计数走服务端 `totalResults`、`events`/`counts` 拆两端点。**唯一的面间差异
 * 是 tag 条件怎么拼**，它由 `SurfaceSpec` 的判别式决定、收在 `surfaceTagQuery` 一处：
 *
 * | 面 | 子档的 tag 条件 | 侧栏计数 | 端点 |
 * |---|---|---|---|
 * | **sports / esports**（ADR-0084 D7，票 08） | 裸 `tag_slug`（union） | 服务端 `totalResults` + `Live` 档本地过 | 拆 `events` / `counts` |
 * | **tech / culture / iran**（D8，票 09） | 裸 `tag_slug`（union） | 同上，**无 `Live` 档 ⇒ 无右项**（`combine` 省略） | 拆 `events` / `counts` |
 * | **politics / finance / economics / geopolitics**（D8，票 10） | 🔴 `tag_slug` × `tag_id=<父>` **两路 AND** | 同上（无 `Live` 档） | 拆 `events` / `counts` |
 *
 * 🔴 **sports/esports 那条路重新启用了「独立 `live=true` 源」——ADR-0078 D5 曾否决过它，两条否决理由今天
 * 都不成立**：① 「会把 esports 泄漏进 sports」说的是 `tag_slug=sports&live=true`（父 tag 混装），我们用的是
 * **该面 union 的 `tag_id` OR AND `live=true`**，泄漏无从发生；② 「union 工作集本就翻页到底、live 盘全在」
 * 在网格改窄查询之后不再成立（工作集不再是全集）。**新的取法反而更严**：`live=true` 是精确等价于
 * `event.live === true` 的服务端三态过滤（实测 `closed=false` 12714 → `live=true` 6 / `live=false` 604），
 * 且 2026-07-26 全量爬两面（sports 1093 行 / esports 629 行）核对 **V4 成立**——没有一条 `live===true` 的行
 * 落在 `live=true` 查询之外，两面本地 `isLiveGame` 集合逐 id 相等。
 *
 * **BFF（边缘 Worker）与 dev vite 中间件共用同一函数**（ADR-0070 同构）——纯 I/O + domain 投影，零 React。
 * 判官 = docs.polymarket.com + 实况 `polymarket.com/<key>`（Polymarket 例外，ADR-0065）。
 */
import {
  hasLiveFacet,
  projectSurface,
  type SurfaceKey,
} from "../../../domain/calculators/browse/predictionSurfaceRegistry";
import { isLiveGame, LIVE_FACET_SLUG } from "../../../domain/calculators/game/liveGame";
import { surfaceTagIdList, surfaceTagQuery } from "../tags/surfaceTagIds";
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
import { fetchSurfaceFacetCounts } from "./fetchSurfaceFacetCounts";

/** 网格事件的线格式子集（= 通用脊柱 DTO；客户端经 `mapGammaEvent` 复原）。 */
export type SurfaceEventDto = FacetSurfaceEventDto;

export interface FetchSurfaceOptions extends FetchFacetSurfaceOptions {
  /** 单选 facet slug（子分类）；`"all"`/省略 = 不过滤。 */
  readonly facet?: string;
}

export type FetchSurfaceCountsOptions = Omit<FetchFacetSurfaceOptions, "offset" | "limit">;

/**
 * `Live` 档的**候选集查询**（仅 sports/esports 有该档）：`live=true` AND 该面 union 的 `tag_id` OR。
 *
 * - **`live=true` 是真过滤器**（三态：`closed=false` 12714 → `live=true` 6 / `live=false` 604，绝大多数事件
 *   该字段为空）⇒ 精确等价于 domain 的 `event.live === true`。
 * - 🔴 **不许再加 `ended=false` / `start_date_max=<now>` 做预筛**（票 08 反复警告）：前者**参数不存在、被
 *   静默忽略**（`live=true&ended=false` 与 `&ended=true` 同值 39；对照组胡编参数与裸查询同值），后者**过的
 *   是 `startDate` 不是 `startTime`**（实测 39/39 行两者不同）。用了不报错，只是悄悄返回错的集合。
 * - **`completeness: "keyset"`**：候选集小（今天两面各 3 行）但「装得下一页」是观测不是契约 ⇒ 游标翻到底，
 *   撞页数上限即抛。今天恰好一发（`next_cursor` 直接为空）。
 * - **不标 `gridTotal`**：这条查询的条件（`live===true`）**不等价于** `isLiveGame` 谓词（还要过 `!ended` +
 *   时间窗，今天两面各剔掉 2/1 条脏数据）⇒ 上游 `totalResults` 不是该档真值，`Live` 档的 total/计数一律
 *   由本地谓词算。
 */
function liveCandidateQuery(key: SurfaceKey): NarrowQuery {
  return {
    params: { tag_id: surfaceTagIdList(key), closed: false, live: true },
    rows: GAMMA_PAGE_SIZE,
    completeness: "keyset",
  };
}

/**
 * 当前 facet 的**网格直查**：条件 = 该面该档的 tag 条件（`surfaceTagQuery`——union 面裸 `tag_slug`、
 * root-universe 面 `tag_slug` × `tag_id=<父>` 两路 AND、`All` 一律 `tag_id`）。成交量降序取 top-N
 * （= 网格口径），并标 `gridTotal` ⇒ 走 `/events/pagination` 一发同时拿回「这一页的行」与「全库匹配总数」。
 *
 * 🔴 **tag 条件必须与侧栏计数用的那一份逐字同源**（同走 `surfaceTagQuery`）：否则「网格 total」与「侧栏
 * 该档计数」是两个公式算的两个数，root-universe 面上还会差到 2.80×（污染倍数逐桶不同）。
 */
function gridQuery(key: SurfaceKey, facet: string | undefined, gridRows: number): NarrowQuery {
  return {
    params: {
      ...surfaceTagQuery(key, facet),
      closed: false,
      order: "volume24hr",
      ascending: false,
    },
    rows: gridRows,
    completeness: "top-n",
    gridTotal: true,
  };
}

/**
 * **网格**的工作集查询组：`Live` 档 = 候选集查询本身；其余档 = 该 facet 的 top-N。**恒 1 发**。
 *
 * ⚠️ `Live` 那一支**只对有 `liveFacet` 的面开**（sports/esports）：其余七面上 `?facet=live` 只是个
 * 未注册的 slug，照常走 tag 直查（本地投影同样退化成 `hasTag("live")`，两侧自洽）。
 */
function gridQueries(
  key: SurfaceKey,
  facet: string | undefined,
  gridRows: number,
): readonly NarrowQuery[] {
  if (facet === LIVE_FACET_SLUG && hasLiveFacet(key)) return [liveCandidateQuery(key)];
  return [gridQuery(key, facet, gridRows)];
}

/**
 * 侧栏计数的取数插件（ADR-0084 D2 在 registry 各面上的退化形态）：
 * 左项 = 各 tag 档 + `All` 的服务端 `totalResults`（各面 11~24 发并行 `limit=1`）；
 * 右项 = `Live` 档，从工作集里那条 `live=true` 候选集**本地过 `isLiveGame`**（零额外请求）。
 *
 * 🔴 **右项必须本地算**：`isLiveGame` 四个分量里只有 `live===true` 能服务端表达（见 `liveCandidateQuery`）。
 * 它剔的是真脏数据不是保守冗余——今天两面各剔掉 `endDate` 早于 `startTime` 的错标盘 2 条 / 1 条。
 *
 * **无 `Live` 档的面（其余七面）省略 `combine`** ⇒ 服务端左项就是全部答案（ADR-0084 D8），
 * 连那条候选集查询都不发。
 */
function surfaceCountsSource(key: SurfaceKey): FacetCountsSource {
  const fetchServerCounts: FacetCountsSource["fetchServerCounts"] = (_now, signal) =>
    fetchSurfaceFacetCounts(key, { ...(signal ? { signal } : {}) });
  if (!hasLiveFacet(key)) return { fetchServerCounts };
  return {
    fetchServerCounts,
    combine: (serverCounts, working, now) => ({
      ...serverCounts,
      [LIVE_FACET_SLUG]: working.filter((event) => isLiveGame(event, now)).length,
    }),
  };
}

/**
 * **网格端点**的聚合（`GET /api/prediction/v1/<key>/events`，ADR-0084 D4/D7/D8）：只算当前 facet 的那一页，
 * **不碰侧栏计数**（省掉那 11~24 发 `/events/pagination`）⇒ **一发上游**。
 */
export async function fetchSurfaceEvents(
  key: SurfaceKey,
  options: FetchSurfaceOptions = {},
): Promise<FacetSurfaceEventsResponse> {
  const { facet, ...rest } = options;
  return fetchFacetSurfaceEvents(
    {
      source: { queries: (_now, gridRows) => gridQueries(key, facet, gridRows) },
      project: (events, now) => projectSurface(key, events, facet, now),
    },
    rest,
  );
}

/**
 * **计数端点**的聚合（`GET /api/prediction/v1/<key>/counts`，ADR-0084 D4/D7）：侧栏全档计数，**不随 facet 变**
 * ——这正是它能全站共享缓存的理由。
 *
 * 取数 = 各面 11~24 发并行 `limit=1` 的 `totalResults`（各 tag 档 + `All`）+ **仅有 `Live` 档的面**再加一发
 * `live=true` 候选集（该档本地过 `isLiveGame`）。`facet` **刻意不绑**：计数是全档真值，`project` 只用来给
 * 右项分桶。
 *
 * ⚠️ **无 `Live` 档的面工作集查询组为空**（其余七面）：右项不存在 ⇒ 一条工作集都不必取，计数
 * 就是那批 `totalResults`（ADR-0084 D8）。
 */
export async function fetchSurfaceCounts(
  key: SurfaceKey,
  options: FetchSurfaceCountsOptions = {},
): Promise<FacetSurfaceCountsResponse> {
  return fetchFacetSurfaceCounts(
    {
      source: { queries: () => (hasLiveFacet(key) ? [liveCandidateQuery(key)] : []) },
      project: (events, now) => projectSurface(key, events, undefined, now),
      counts: surfaceCountsSource(key),
    },
    options,
  );
}
