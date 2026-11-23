/**
 * fetchFacetSurface — facet 浏览面的**通用服务端读聚合脊柱**（ADR-0075 D1；crypto/weather/registry 三实例复用）。
 *
 * **三个 canonical 出口，同一段取数**：`fetchFacetSurfaceEvents`（网格页）/
 * `fetchFacetSurfaceCounts`（侧栏全档计数）/ `fetchFacetSurfaceFullSet`（小体量全集面）。
 * 拆的理由是**缓存键**：计数只随 `type` 变、不随 `facet`/`offset` 变，合在一起等于每格重算同一份计数。
 *
 * **取数只有一条策略**（`FacetSurfaceSource`，ADR-0084 D1 + **D8 票 10**）：**按目标 facet 直查**——一组
 * 并行窄查询（`tag_slug` × `tag_id` 就是服务端 AND）。⚠️ 唯一的**第二发**是足球行的 SPREAD/TOTAL 跨 event
 * 归组（票 06，`joinSiblingGameMarkets`）：它不是另一条工作集策略，而是对已取回的行按 `parentEventId`
 * 做的一次补档，且**只有真需要的行才触发**（没有 ⇒ 零额外请求）。
 *
 * ⚠️ 曾经并列的 `full-scan`（拉 root tag 并集工作集后本地分桶）**已随票 10 退役**：它的两条前提被
 * findings/01 实测推翻（ADR-0084 部分 supersede ADR-0072 背景 2/3）——`tag_slug` × `tag_id` **就是 AND**
 * （重复 `tag_slug` 才不 AND，多传的被静默吞掉）；`/events/pagination` **有**真全库 count
 * （`{pagination:{totalResults}}`）。最后四个用户（politics/finance/economics/geopolitics）迁走时它一并删掉，
 * 连同 offset 批量翻页那两处存量风险（offset 端点已 sunset、`>2000` 返 422；并列排序键上 offset 翻页不稳）。
 *
 * **脊柱唯一泛化点 = working set 怎么取**（各实例自己写那组窄查询）；
 * 其余（去重 / 映射 / 分桶计数 / 过滤 / 排序 / 分页 / 裁形状）各实例逐字相同。领域差异当**配置插件**注入
 * （`FacetSurfaceConfig`）：取数 source、可选 `select` 变换（crypto 的 `selectLiveMarkets` 滚动 collapse）、
 * 已绑定 facet/type 的 `project` 投影。
 *
 * **BFF（边缘 Worker）与 dev vite 中间件共用同一函数**（ADR-0070 同构）——纯 I/O + domain 投影，零 React。
 */
import type { FacetSurfaceProjection } from "../../../domain/calculators/browse/facetSurface";
import { GAME_ODDS_MARKET_TYPES } from "../../../domain/calculators/game/gameOdds";
import type {
  PredictionEvent,
  PredictionEventKind,
} from "../../../domain/entities/PredictionEvent";
import { gammaClient } from "../client/gammaClient";
import { toGammaLocale, type GammaLocale } from "../client/gammaLocale";
import {
  SURFACE_UPSTREAM_TIMEOUT_MS,
  toSearchParams,
  type GammaQueryParams,
} from "../client/gammaQuery";
import type { GammaEventDto, GammaMarketDto, GammaTeamDto } from "../map/gammaDto";
import { mapGammaEvent } from "../map/mapGammaEvent";
import { joinSiblingGameMarkets } from "../map/siblingGameMarkets";
import { annotateCanonicalOutcomes } from "./canonicalOutcomes";
import { fetchEventsByKeyset, GAMMA_PAGE_SIZE } from "./fetchEventsByKeyset";

/** 网格默认页大小（官网 `_l=20`）。 */
const DEFAULT_GRID_LIMIT = 20;
/**
 * 网格窄查询（top-N 那条）的**最小取行数地板** = 默认页大小：首页只要 20 行，别因为 `limit` 传小了
 * 就把工作集取得比一页还薄。
 *
 * ⚠️ **不是「窄查询通用行数」**：滚动档那种「集合必须整个落在前 N 行里」的查询自己定行数
 * （`fetchCryptoSurface` 的 `ROLLING_WINDOW_ROWS`）——它随 L0 量化上调，而本地板不该跟着涨，
 * 否则每次翻页都白拉两倍的 top-N（那条是最大的一发，~130 KB）。
 */
const NARROW_MIN_ROWS = 20;

/** 网格事件的**线格式子集**（= `GammaEventDto` 可 map 的字段 + tags）——客户端再经 `mapGammaEvent` 复原。 */
export interface FacetSurfaceEventDto {
  readonly id: string;
  readonly slug: string;
  readonly title?: string;
  readonly image?: string | null;
  readonly icon?: string | null;
  readonly endDate?: string | null;
  readonly volume?: number | string | null;
  readonly volume24hr?: number | string | null;
  readonly liquidity?: number | string | null;
  readonly negRisk?: boolean;
  readonly closed?: boolean;
  readonly new?: boolean;
  readonly createdAt?: string | null;
  /**
   * 滚动系列身份。**曾经漏在线格式外，是一条会静默画错标题的漏裁**（ADR-0085 D3 订正 ADR-0085 D1
   * 订正 3）：`mapGammaEvent` → `PredictionEvent.asset` 走的是 `resolveCryptoAsset(tags, slug, seriesSlug)`
   * 三级链，而 HYPE 的 updown 事件**不带任何 coin tag**（ADR-0079 实测）⇒ 只有 seriesSlug 认得出它。
   * 丢了它 = updown 卡退回冗长原始 title，没有任何红灯。
   */
  readonly seriesSlug?: string | null;
  /** 赛事 live 三字段（`isLiveGame` 的四分量之三）；普通盘缺省。 */
  readonly live?: boolean;
  readonly ended?: boolean;
  readonly startTime?: string | null;
  /** 赛事双方（每队裁到 4 字段，见 `shapeTeamDto`）；普通盘缺省。 */
  readonly teams?: readonly GammaTeamDto[];
  /** 比分 / 赛程进度的原样展示串（解析在 domain 白名单，PRD D8）；普通盘缺省。 */
  readonly score?: string | null;
  readonly period?: string | null;
  /** 只留有 slug 的 tag（客户端 `mapGammaEvent` 复原 facet 派生只认 slug）。 */
  readonly tags?: readonly { readonly slug: string }[];
  // NonNullable：`GammaEventDto["markets"]` 索引访问会带上 undefined，去掉后本 DTO 才结构可赋给 GammaEventDto。
  readonly markets?: NonNullable<GammaEventDto["markets"]>;
}

/**
 * **网格端点**一次返回（`/events`，ADR-0084 D4）：当前 facet×type 过滤的网格页 + 分页元信息。
 *
 * 🔴 **`total`/`hasMore` 归本端点、不归 counts**（D4 留给本票定的归属）：它们的语义是「当前
 * facet×type 过滤下的匹配总数 / 还有没有下一页」= **翻页元信息**，与侧栏那份「全档真值计数」
 * 既不同源（网格是 top-N 窗口、侧栏是全库公式）也不同维（`total` 随 facet 变、计数不随）。
 * 两边都给 = 两个都叫「总数」的数字长期打架。
 */
export interface FacetSurfaceEventsResponse {
  /** 当前 facet 过滤 + volume 降序 + 按 offset/limit 翻页后的网格事件。 */
  readonly events: readonly FacetSurfaceEventDto[];
  /** 当前过滤下的匹配总数（= projection 的 total）。 */
  readonly total: number;
  /** 是否还有下一页（`offset + 本页数 < total`）。 */
  readonly hasMore: boolean;
}

/**
 * **计数端点**一次返回（`/counts`，ADR-0084 D4）：侧栏全档计数 `{ all, [facetSlug]: n }`。
 * **只随 `type` 变、不随 `facet` 变**——这正是它单独成端点的全部理由（缓存键从 facet×type×offset
 * 塌成 ≤5 个全站共享的键）。
 */
export interface FacetSurfaceCountsResponse {
  /** 侧栏全档计数 `{ all, [facetSlug]: n }`。 */
  readonly facets: Readonly<Record<string, number>>;
}

/**
 * **全量端点**一次返回（`/weather/events`，票 15）：整份工作集，**不过滤、不翻页、不带计数**。
 *
 * 🔴 **只有「工作集本就是全集且体量小」的面配用这个形状**——今天只有 weather（一发 `tag_id` OR 并集
 * 198 行 = 888,616 B 原始 / **255,266 B gzip**，2026-07-27 实测）。它成立的前提是实测出来的两条：① 服务端每一发 facet 请求**本来就把整份并集全拉了**
 * 再扔掉 90% ⇒ 回全量的服务端边际成本为 0；② 瓶颈是 RTT 不是字节（暖命中也要 1.0s）⇒ 把过滤挪到壳侧、
 * 让切档**不发请求**，才是这个面唯一真正的性能杠杆。tech 的并集是 19.97 MB，照抄这个形状是灾难。
 *
 * **不回 `facets` 是刻意的**：调用方拿到全集后本地投影一次即同时得到计数与网格 ⇒ 两者同源、结构上
 * 不可能打架。服务端再算一份 = 同一公式两处实现。
 */
export interface FacetSurfaceFullSetResponse {
  /** 整份工作集（去重后；序不承诺——调用方本地投影会按成交量重排）。 */
  readonly events: readonly FacetSurfaceEventDto[];
  /** = `events.length`。显式给出，供调用方断言「拿到的确实是全集」。 */
  readonly total: number;
}

/**
 * 一条窄查询的**完整性语义**——它决定「取回的行数撞满了」意味着什么，∴ 决定守卫（findings/01 U4）：
 *
 * - `top-n`：语义本就是取头部（成交量降序的网格页）。撞满 `rows` 是**意图本身**，无守卫（报警只会变噪音）。
 * - `single-page`：声称「目标集合全在前 `rows` 行里」，且这个「全」由**领域语义**兜住（滚动 cadence 每系列
 *   同刻只有一个 live 窗口 ⇒ live 集必在最前面）。这是**当前数据形态的观测、不是 Gamma 的保证**
 *   ⇒ 撞满行数配运行时报警（`warnIfNarrowSetTruncated`）。
 * - `keyset`：声称「必须取全」，且集合大小**没有领域上限**（选了 type 的非滚动宇宙实测 14~47，但那是观测）
 *   ⇒ 走 `/events/keyset` 游标翻到底，不靠单页装得下。🔴 **不许静默截断**——今天线上侧栏算错数（`all` 显
 *   259、真值 403）的成因正是「以为一次取回的就是全集」。
 *
 * 一条窄查询 = gamma 查询参 + 取行数（`keyset` 下 = 每页行数）+ 上面这个完整性语义。写成**联合**而非
 * 「一个 interface 加可选 `gridTotal`」，是为了让非法组合根本表达不出来：`gridTotal` 只有 `top-n` 认
 * （脊柱走 `/events/pagination` 那条分支），挂在 `keyset` 上会被静默忽略。
 */
export type NarrowQuery =
  | {
      readonly params: GammaQueryParams;
      readonly rows: number;
      readonly completeness: "single-page" | "keyset";
      readonly gridTotal?: never;
    }
  | {
      readonly params: GammaQueryParams;
      readonly rows: number;
      readonly completeness: "top-n";
      /**
       * 这条查询的**条件就是当前 facet 过滤条件** ⇒ 走 `/events/pagination` 一发同时拿回「这一页的行」与
       * 「全库匹配总数」，后者直接当网格 `total`（ADR-0084 D7）。
       *
       * 🔴 **不标它的 top-N 面，`total` 就只是「取回了多少行」**（crypto 现状：live collapse 之后的 matched
       * 数，与全库真值无关）。标了它的面则 `total` 是全库真值 ⇒ 与侧栏计数同源、自洽。**只有当查询条件与
       * facet 谓词等价时才准标**：本地 `project` 还会再过一遍谓词，两者不等价就会「total 说 163、网格只画
       * 得出 12 张」。一组查询里**至多标一条**（多标时脊柱取第一条——两条都自称「当前 facet 全库总数」时，
       * 取谁都是错的，别指望这个兜底）。
       *
       * 顺带的好处：`/events/pagination` 与 `/events` 参数/行形状逐字相同、响应多一层 `{data, pagination}`
       * 包装，但**没有** `/events` 那组 `deprecation: true` / `sunset`（已过期）/ `warning` 头。
       */
      readonly gridTotal?: boolean;
    };

/**
 * 侧栏计数的**服务端取数插件**（ADR-0084 D2；省略 = 计数照旧从工作集本地分桶算）。
 *
 * 两阶段而非一个函数，是为了让左项**与工作集取数并行开火**（它不依赖工作集）：
 * - `fetchServerCounts`：打上游拿服务端算得出的那部分（crypto = 17 发 `/events/pagination`）。
 * - `combine`：**可选**——用工作集补上服务端算不出的那部分（crypto = 已 collapse 的 live 滚动窗口；
 *   sports/esports = 过 `isLiveGame` 的 `Live` 谓词档。两者都零额外请求）。`now` 注入供时间相关的右项
 *   （与取数共用同一时刻）。**省略 = 服务端左项就是全部答案**（tech/culture/iran 这类无谓词档的面，
 *   ADR-0084 D8）——别让每个面各写一个恒等函数。
 */
export interface FacetCountsSource {
  readonly fetchServerCounts: (
    now: Date,
    signal?: AbortSignal,
  ) => Promise<Readonly<Record<string, number>>>;
  readonly combine?: (
    serverCounts: Readonly<Record<string, number>>,
    working: readonly PredictionEvent[],
    now: Date,
  ) => Readonly<Record<string, number>>;
}

/**
 * 工作集取数策略（ADR-0084 D1；**票 10 起是单形态**）：**按目标 facet 直查**，一组查询**并行 + 按 event id
 * 去重合并**成工作集。查询由实例闭包**绑好当前 facet/type**（与 `project` 同构，故脊柱不需要认识 facet
 * 这个概念）。
 *
 * 多条而非一条，是因为服务端只有两路 AND（`tag_slug` × `tag_id`）：三路谓词（facet ∩ root ∩ type）
 * 装不下，且滚动窗口的 collapse 需要一份**按 endDate 升序取的权威窗口集**（crypto 的用法见
 * `fetchCryptoSurface`）。**一条也算一组**——weather 的整个并集工作集就是单条 `tag_id` OR 的
 * `keyset` 查询（票 07），它不绑 facet：本策略的判据是「查询自己表达工作集」，不是「必须窄」。
 * **零条也算一组**——无谓词档的面在 counts 出口一条工作集都不取（ADR-0084 D8）。
 *
 * ⚠️ **工作集是不是全集由那组查询自己决定，不由本类型决定**（曾经有个 `kind` 判别式，票 10 删）：crypto
 * 的是「当前 facet 的一页」，weather 的是整个并集。计数怎么算因此看 `counts` 插件挂没挂。
 *
 * `gridRows` = 脊柱按 `offset`/`limit` 算出的「覆盖当前页所需行数」，供 top-N 那条查询用。
 */
export interface FacetSurfaceSource {
  readonly queries: (now: Date, gridRows: number) => readonly NarrowQuery[];
}

/** 各实例注入的领域差异配置（取数 source / 可选 select / 已绑定 facet 的投影）。 */
export interface FacetSurfaceConfig {
  /** 工作集怎么取（这组窄查询自己表达）。 */
  readonly source: FacetSurfaceSource;
  /**
   * 可选后处理变换（crypto: `selectLiveMarkets` 剔僵尸 + 滚动 collapse；weather: 省略 = identity）。
   * 在映射之后、投影之前对工作集做——`now` 注入（与 gamma `end_date_min` 共用同一时刻）。
   */
  readonly select?: (events: readonly PredictionEvent[], now: Date) => readonly PredictionEvent[];
  /**
   * 页面级投影（已绑定 facet/type 等维度）：工作集 → 侧栏计数 + 过滤网格 + total。
   * crypto 绑 `{facet, type}`、weather 绑 `{facet}`。`now` 注入（与 `source.queries`/`select` 共用同一时刻）
   * 供时间相关投影（sports/esports 的 `Live` predicate facet）；无需者忽略入参即可（TS 允许少参回调）。
   */
  readonly project: (events: readonly PredictionEvent[], now: Date) => FacetSurfaceProjection;
  /**
   * 可选：侧栏计数改由**服务端**算（ADR-0084 D2）。省略 = 计数取 `project` 的本地分桶结果。
   *
   * ⚠️ **判据是「工作集是不是全集」**：crypto 的窄查询只取「当前 facet 的一页」，本地分桶算
   * 不出全档真值 ⇒ 必须挂；weather 那一条查询取的就是整个并集 ⇒ **刻意不挂**（挂了是
   * 纯加请求换同一批数字，且它有 5 档服务端算的是错成员，ADR-0084 D6 用实测拒过一次，别再挂回来）。
   */
  readonly counts?: FacetCountsSource;
}

export interface FetchFacetSurfaceOptions {
  /** 网格页起点（默认 0）。 */
  readonly offset?: number;
  /** 网格页大小（默认 20）。 */
  readonly limit?: number;
  /** 时间判定的 now（注入，默认 `new Date()`）——取数 source 与 `select` 共用。 */
  readonly now?: Date;
  readonly locale?: string;
  readonly signal?: AbortSignal;
}

function localizedSearchParams(params: GammaQueryParams, locale?: GammaLocale): URLSearchParams {
  const searchParams = toSearchParams(params);
  if (locale !== undefined) searchParams.set("locale", locale);
  return searchParams;
}

/** 拉 `/events` 的一页（两条取数策略共用的唯一 I/O 出口）。 */
async function fetchEventsPage(
  params: GammaQueryParams,
  locale?: GammaLocale,
  signal?: AbortSignal,
): Promise<GammaEventDto[]> {
  const dtos = await gammaClient
    .get("events", {
      searchParams: localizedSearchParams(params, locale),
      timeout: SURFACE_UPSTREAM_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    })
    .json<readonly GammaEventDto[]>();
  return [...dtos];
}

/** `/events/pagination` 响应（行在 `data`，全库匹配总数在 `pagination.totalResults`）。 */
interface EventsPaginationPage {
  readonly data?: readonly GammaEventDto[];
  readonly pagination?: { readonly totalResults?: number };
}

/**
 * 拉 `/events/pagination` 的一页 —— **一发同时拿「这一页的行」与「全库匹配总数」**（`gridTotal` 那条
 * 窄查询用，ADR-0084 D7）。上游形状异常（缺 `pagination.totalResults`）→ 抛：网格 total 静默回 0 与
 * 「真的一条都没有」分不出来（同 `fetchEventsTotal` 的判据）。
 */
async function fetchEventsPageWithTotal(
  params: GammaQueryParams,
  locale?: GammaLocale,
  signal?: AbortSignal,
): Promise<{ rows: GammaEventDto[]; total: number }> {
  const body = await gammaClient
    .get("events/pagination", {
      searchParams: localizedSearchParams(params, locale),
      timeout: SURFACE_UPSTREAM_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    })
    .json<EventsPaginationPage>();
  const total = body.pagination?.totalResults;
  if (typeof total !== "number" || !Number.isFinite(total)) {
    throw new Error("[fetchFacetSurface] gamma /events/pagination missing pagination.totalResults");
  }
  return { rows: [...(body.data ?? [])], total };
}

/**
 * 从原始 market DTO 裁出线格式子集 = `GammaMarketDto` 声明的字段（ADR-0085 D1）。
 *
 * **可证明无损**，不是「大概够用」：客户端复原路径只有 `mapGammaMarket` 一条，它实读的字段集
 * 与这里映射的 9 个**逐字相同**，其余 30+ 字段（`description` 一个就占单 market 4,626 B 的 31%）
 * 没有任何消费者。实测四面 7.5×–9.5×（数字记在 ADR-0085 D1，别在这儿抄一份会腐的副本）。
 *
 * ⚠️ `active` 不是可省的布尔：`mapGammaMarket` 第一行就是 `if (dto.active === false) return null`
 * （negRisk 未激活占位槽的唯一区分信号），砍了它卡片会冒 price 0.5 / vol 0 的假档。
 * ⚠️ `clobTokenIds` 同样不能砍（再省 2×）：卡片的 `yesTokenId` 是订 WS 实时价的 key。
 *
 * 「逐字相同」这条**由下面的 `MarketWireGate` 编译期兜住**——否则 `GammaMarketDto` 将来加字段时这里
 * 静默漏裁，而漏裁的正是「客户端要读、线上没有」那一类：没有红灯，只有卡片少画东西。
 */
function shapeMarketDto(dto: GammaMarketDto) {
  // 三个排序键**只发给赛盘**（PRD B3）：它们只在「同 event 同 `sportsMarketType` ≥2 条候选」时有用，
  // 而那批 market 恒有 `sportsMarketType`；market 条数的大头是 futures 那些 `null` 腿，无条件下发实测
  // +14.4% 字节、条件下发只 +4.0%（findings/g11 §3）。ACL 侧照同一条件读，两边不许各写各的判据。
  const isSportsMarket = dto.sportsMarketType != null;
  return {
    id: dto.id,
    ...(dto.conditionId !== undefined ? { conditionId: dto.conditionId } : {}),
    ...(dto.groupItemTitle !== undefined ? { groupItemTitle: dto.groupItemTitle } : {}),
    ...(dto.outcomes !== undefined ? { outcomes: dto.outcomes } : {}),
    // 🔴 canonical side 必须跨过这条线（SIGLA-564）：壳拿到的是 Gamma 形状、会再跑一次
    // `mapGammaEvent` 复原领域态 ⇒ 漏发它 = 服务端算对了、客户端又退回按本地化 label 判。
    ...(dto.canonicalOutcomes !== undefined ? { canonicalOutcomes: dto.canonicalOutcomes } : {}),
    ...(dto.clobTokenIds !== undefined ? { clobTokenIds: dto.clobTokenIds } : {}),
    ...(dto.outcomePrices !== undefined ? { outcomePrices: dto.outcomePrices } : {}),
    ...(dto.closed !== undefined ? { closed: dto.closed } : {}),
    ...(dto.active !== undefined ? { active: dto.active } : {}),
    ...(dto.sportsMarketType !== undefined ? { sportsMarketType: dto.sportsMarketType } : {}),
    // `line` 无条件下发：上游只在赛盘上给它，条件判断只会多一处与 ACL 打架的判据。
    ...(dto.line !== undefined ? { line: dto.line } : {}),
    ...(isSportsMarket && dto.competitive !== undefined ? { competitive: dto.competitive } : {}),
    ...(isSportsMarket && dto.volumeNum !== undefined ? { volumeNum: dto.volumeNum } : {}),
    ...(isSportsMarket && dto.liquidityNum !== undefined ? { liquidityNum: dto.liquidityNum } : {}),
  } satisfies GammaMarketDto;
}

/**
 * `T` 非空即编译错——把「集合必须为空」写成类型约束。
 * `export` 是给同类漏裁闸复用（`fetchSeriesWindows` 的 `WindowWireGate`），别抄第二份。
 */
export type AssertNever<T extends never> = T;
/**
 * 🔒 **编译期闸：`GammaMarketDto` 声明的字段必须被 `shapeMarketDto` 逐个映射**。
 * 加了字段却忘了裁 → 这一行报 `Type '"<新字段>"' does not satisfy the constraint 'never'`。
 * （反向由 `satisfies GammaMarketDto` 兜住：裁出的形状不许多出声明外的键。）
 *
 * `export` 只为让它有个引用点（纯类型、零运行时；不 export 就是一条 no-unused-vars 噪音）。
 */
export type MarketWireGate = AssertNever<
  Exclude<keyof GammaMarketDto, keyof ReturnType<typeof shapeMarketDto>>
>;

/**
 * 从原始 team DTO 裁出线格式子集 = 卡片实读的 5 个字段（PRD D6 + 行式卡 B3）。上游每队实测 10~12 键
 * （`ordering` / `league` / `id` / `providerId` / `abbreviation` / 时间戳全无消费者）。
 *
 * `record`（战绩）是行式赛事卡加的第 5 项：方卡不印它，行上队名后那一格印。
 *
 * ⚠️ **多裁没有红灯**（只会把 payload 撑大），故这条由 `fetchFacetSurface.wire.test.ts` 的键集断言钉住；
 * 漏裁那半边才由下面的 `TeamWireGate` 编译期兜住（同 `MarketWireGate`）。
 */
function shapeTeamDto(dto: GammaTeamDto) {
  return {
    ...(dto.name !== undefined ? { name: dto.name } : {}),
    ...(dto.alias !== undefined ? { alias: dto.alias } : {}),
    ...(dto.logo !== undefined ? { logo: dto.logo } : {}),
    ...(dto.color !== undefined ? { color: dto.color } : {}),
    ...(dto.record !== undefined ? { record: dto.record } : {}),
  } satisfies GammaTeamDto;
}

/** 🔒 **编译期闸：`GammaTeamDto` 声明的字段必须被 `shapeTeamDto` 逐个映射**（同 `MarketWireGate`）。 */
export type TeamWireGate = AssertNever<
  Exclude<keyof GammaTeamDto, keyof ReturnType<typeof shapeTeamDto>>
>;

/**
 * 只为量 `kind` 的最小 event 外壳——`PredictionEventKind` 只由 `markets` 推出（`PredictionEvent.kind`），
 * id/slug 仅为满足 mapper「可寻址才建实体」的前提，取什么值都不影响结果。
 *
 * 🔴 **走真的 `mapGammaEvent` + `PredictionEvent.kind`、不在这里重写一遍判据**：`kind` 的口径含
 * `active:false` 占位槽丢弃、outcomes/clobTokenIds 索引对齐、`isYesNo` 的 label 判定三层，抄一份
 * 近似实现等于给不变式配一把和被测对象不同的尺子——那样的闸测的是抄得像不像，不是裁得对不对。
 */
function marketsKind(markets: readonly GammaMarketDto[]): PredictionEventKind | null {
  return mapGammaEvent({ id: "kind-probe", slug: "kind-probe", markets })?.kind ?? null;
}

/**
 * 行式赛事卡的 `markets` 白名单裁剪（票 05）——**只留六值白名单**（`GAME_ODDS_MARKET_TYPES`），
 * 且只对「渲得出三档赔率格的那种行」开口。
 *
 * 那种行上用得到的只有三档（MONEYLINE / SPREAD / TOTAL），其余十几条兄弟盘（分局 / 角球 /
 * 首个进球 / `nrfi` …）在浏览面零消费者，却占了 `markets` 段的大头：**同一批上游、同一套字段裁剪，
 * 只差裁不裁 market 条数** —— raw 255,318 → 179,517 B、gzip 83,373 → 61,173 B（**净降 1.42× / 1.36×**，
 * 20 行 sports 网格，2026-08-06 复量；「不裁」那列取自 findings/g8 §3 的变体 C′ 同一发数据）。
 * 对**今天线上**（还没有 `line` 与三个排序键那一版）仍是净降 raw 1.33× / gzip 1.29×。
 *
 * 🔴 **gate 只能是「event 内存在白名单内的 `sportsMarketType`」**，即「我们真要为这一行渲三档」本身。
 * 票面列的另外三个候选**实测全被同一行证伪**（findings/g8 §1）：`ucl-agf-sf-…-total-corners` 这类
 * **兄弟衍生 event 挂着 `games` tag、`teams` 恰 2 队、23 条 market 的 `sportsMarketType` 全非 null，
 * 却 0 条在白名单内** ⇒ 按那三个判据都会把它**整段裁空**（`multi → unsupported(empty)`），卡片静默消失。
 *
 * 🔴 **第二道闸是运行时不变式，两半：裁前 `kind` 必须是 `unsupported`、且裁后仍是**（任一不成立就整段
 * 不裁；宁可多发字节，不可少画卡）。
 *
 * - **裁前那半**是「逐腿渲染的卡一条腿都不许少」：`binary`/`multi` 两条渲染路把**每一条 market 画成一行**
 *   （`multi` 还按存活腿序算 `paletteIndex`）⇒ 在它们身上裁 market = 用户直接看得见的少画。
 *   只有 `unsupported` 的 event 没有逐腿渲染路（要么走 game 卡、要么不出卡），而 game 卡只读白名单三档。
 *   ⚠️ 只比 `kind` 相等**不够**：3 条白名单 Yes/No 腿 + N 条非白名单 Yes/No 腿的 event 裁前裁后都是
 *   `multi`，`kind` 相等却少了 N 行。
 * - **裁后那半**挡 `kind` 翻转：今天 game 行的 `kind` 恒 `unsupported`（moneyline 两侧是队名 ⇒
 *   `isYesNo=false`）、12/12 实测零翻转，这一半**今天恒不触发**；它防的是明天——足球三向盘的 moneyline
 *   是多条 Yes/No 腿（票 04），裁到恰剩 1 条就是 `unsupported → binary`。**「今天量不到风险」不等于闸没用。**
 *
 * 触发时**静默不裁、不 warn**：多发字节不是故障，而 BFF 的 warn 落在 Worker 日志里没人读、
 * 每条 event 一行还会把日志刷爆。
 *
 * ⚠️ **代价记账**：gate 命中的 event 要多跑两趟 `mapGammaEvent`（裁前 + 裁后各一次，含每条 market 三次
 * `JSON.parse`）。拿实体构建换「不变式与被测对象共用同一把尺子」，且只发生在 sports/esports 那几面的
 * game 行上；省下的 22 KB gzip 每发是同一批请求的净收益。
 *
 * ⚠️ 只作用于**浏览面**：`shapeEventDto` 的用户只有 `fetchFacetSurface` + `fetchTrendingSurface`，
 * 详情页 `fetchEventBySlug` 直连 gamma、不经本函数 ⇒ 详情页的分组行照旧拿全量 market。
 * 🔴 **裁掉的档只能是详情页那份的子集，不许是差集**（ADR-0085 Addendum 1 的环闭合命题）：白名单外的档
 * 两面都渲不出来，∴ 少发它们不会让「行卡上点得到的格子在详情页找不到」——闸在
 * `gameOddsRingClosure.integration.test.ts`。哪天这里改成「按位次截」，那条闸会当场红。
 */
function trimGameMarkets(markets: readonly GammaMarketDto[]): readonly GammaMarketDto[] {
  const isWhitelisted = (m: GammaMarketDto) =>
    m.sportsMarketType != null && GAME_ODDS_MARKET_TYPES.has(m.sportsMarketType);
  if (!markets.some(isWhitelisted)) return markets;
  const before = marketsKind(markets);
  if (before !== "unsupported") return markets;
  const trimmed = markets.filter(isWhitelisted);
  if (marketsKind(trimmed) !== before) return markets;
  return trimmed;
}

/**
 * 从原始 DTO 裁出网格线格式子集（避免把 Gamma 80+ 字段全推给客户端）——event 层与 `markets` 段
 * **同等裁剪**（ADR-0085 D1；`markets` 占整个响应的 ~99%，只裁 event 层等于半条决策）。
 * 条件展开缺省字段（守 exactOptionalPropertyTypes：省略键位而非塞 `undefined`），故本 DTO
 * 仍**结构可赋给** `GammaEventDto`——客户端拿它直接过 `mapGammaEvent` 复原。
 *
 * 🔴 **裁字段可以，截行数不行**（ADR-0085 D2）：`PredictionEvent.kind` 是 `markets.every(m => m.isYesNo)`
 * 推出来的，服务端只回 top-N 个 market 会把本该 `unsupported` 的异构赛事**静默变成 `multi`**——
 * 不是慢，是错，且没有任何红灯。要截行数得先把 `kind` 推导从「全量 markets」解耦、壳的 `"+N more"`
 * 与 `paletteIndex` 口径同改 = 领域改造不是性能改造，另开票。
 *
 * ⚠️ **D2 唯一的例外是 game 行的白名单裁剪**（票 05，见 `trimGameMarkets`）：它不是「取 top-N」这种
 * **与内容无关**的截断，而是「白名单外的档一条都渲不出来」这条内容判据，且带 gate + `kind` 不变式两道闸
 * ——D2 拒的那个风险（`kind` 静默翻转）在这里是被**运行时量出来**的，不是被论证掉的。
 *
 * ⚠️ **`GammaEventDto` 声明的字段上线时只少 `BrowseWireDroppedKeys` 那两个**（`tags` 只是把条目窄成
 * `{slug}`——客户端只读 slug）。这条由下面的 `EventWireGate` 编译期兜住，理由同 `MarketWireGate`：
 * 漏裁的方向没有红灯。
 */
export function shapeEventDto(dto: GammaEventDto) {
  // 只留有 slug 的 tag（客户端 facet/卡片派生只认 slug；label 由壳 curated）。
  const tags = (dto.tags ?? [])
    .map((t) => t.slug)
    .filter((s): s is string => typeof s === "string" && s !== "")
    .map((slug) => ({ slug }));
  return {
    id: dto.id,
    slug: dto.slug,
    tags,
    ...(dto.title !== undefined ? { title: dto.title } : {}),
    ...(dto.image !== undefined ? { image: dto.image } : {}),
    ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
    ...(dto.endDate !== undefined ? { endDate: dto.endDate } : {}),
    ...(dto.volume !== undefined ? { volume: dto.volume } : {}),
    ...(dto.volume24hr !== undefined ? { volume24hr: dto.volume24hr } : {}),
    ...(dto.liquidity !== undefined ? { liquidity: dto.liquidity } : {}),
    ...(dto.negRisk !== undefined ? { negRisk: dto.negRisk } : {}),
    ...(dto.closed !== undefined ? { closed: dto.closed } : {}),
    ...(dto.new !== undefined ? { new: dto.new } : {}),
    ...(dto.createdAt !== undefined ? { createdAt: dto.createdAt } : {}),
    ...(dto.seriesSlug !== undefined ? { seriesSlug: dto.seriesSlug } : {}),
    ...(dto.live !== undefined ? { live: dto.live } : {}),
    ...(dto.ended !== undefined ? { ended: dto.ended } : {}),
    ...(dto.startTime !== undefined ? { startTime: dto.startTime } : {}),
    // `!= null`（而非其余字段的 `!== undefined`）：`teams` 要下钻 `.map`，null 只能整个略过键位；
    // 「无 teams」与「teams: null」对客户端同义（`mapGammaEvent` 两者都出空数组）。
    ...(dto.teams != null ? { teams: dto.teams.map(shapeTeamDto) } : {}),
    ...(dto.score !== undefined ? { score: dto.score } : {}),
    ...(dto.period !== undefined ? { period: dto.period } : {}),
    // 渲三档的那种行**先按六值白名单裁 market 条数**再逐条裁字段（`trimGameMarkets` 自带 gate +
    // `kind` 不变式两道闸）；其余行原样全量下发（D2 对它们仍然是「一条都不许少」）。
    ...(dto.markets !== undefined
      ? { markets: trimGameMarkets(dto.markets).map(shapeMarketDto) }
      : {}),
  } satisfies FacetSurfaceEventDto;
}

/**
 * 🔒 **编译期闸：`GammaEventDto` 声明的字段必须被 `shapeEventDto` 逐个映射**（同 `MarketWireGate`）。
 *
 * 装它的直接教训是 ADR-0085 D3：`seriesSlug` 从线格式诞生起就漏在外面，而 `PredictionEvent.asset` 的
 * 三级解析链靠它认 HYPE 的 updown 事件（那类事件**不带任何 coin tag**）⇒ 卡片静默退回长标题。
 * event 层过去只有 `satisfies` 那半边（不许多出），漏裁这半边一直空着。
 *
 * 🔴 **量的必须是 `ReturnType<typeof shapeEventDto>`、不是 `keyof FacetSurfaceEventDto`**：后者只说
 * 「这个类型声明了该字段」，而**闸要拦的恰恰是「类型声明了、函数忘了映射」**——DTO 字段全是可选的，
 * 删掉一行条件展开照样过 tsc。这正是本闸第一版写错的地方（code review 实测：拿掉 `seriesSlug`
 * 那行后 `tsc -b --force` 仍绿），故 `shapeEventDto` **不许写返回类型标注**，只用 `satisfies` 守
 * 「不许多出」那半边——标注一加，推断出的真实形状就被抹平成声明形状，闸当场变空断言。
 */
export type EventWireGate = AssertNever<
  Exclude<keyof GammaEventDto, keyof ReturnType<typeof shapeEventDto> | BrowseWireDroppedKeys>
>;

/**
 * **刻意不上浏览线格式**的 `GammaEventDto` 字段——闸的显式豁免名单（默认仍是「声明了就必须映射」，
 * 未知新字段照样红）。
 *
 * 前两个是评论流的原料（ADR-0088 D2）且**浏览面零消费方**：卡片评论数徽章明确不做（PRD §1），
 * 而详情页的 event 走 `fetchEventBySlug` **直连 Gamma**、根本不经本线格式 ⇒ 上线只是白烧字节。
 * 反向断言在 `fetchTrendingSurface.test.ts`（`commentCount` 不得出现在线上）。
 *
 * ⚠️ 代价写明：浏览面复原出的 `PredictionEvent` 恒 `seriesId=null` / `commentCount=0` ⇒
 * **`commentStreamOf` 只对详情页那条取数路径的 event 成立**。哪天浏览面真要评论数徽章，
 * 是把这两个键从本名单里挪回 `shapeEventDto`，不是在壳里另找数据源。
 *
 * `parentEventId` 是**服务端自用的 join key**（票 06 的跨 event 归组，`siblingGameMarkets.ts`）：归组在
 * 这一层就做完了，壳拿到的是已经合并好的 `markets` ⇒ 它上线也没有第二个消费者。「线格式一个字段都不加」
 * 是这张票的验收项之一。
 */
type BrowseWireDroppedKeys = "series" | "commentCount" | "parentEventId";

/** 窄查询覆盖 `[offset, offset+limit)` 所需的取行数（顶单页 100，见 `NARROW_MIN_ROWS`）。 */
function narrowRowsFor(offset: number, limit: number): number {
  return Math.min(GAMMA_PAGE_SIZE, Math.max(NARROW_MIN_ROWS, offset + limit));
}

/** 一条窄查询取回的页（`total` 只有标了 `gridTotal` 的那条有）。 */
interface NarrowPageFetch {
  readonly query: NarrowQuery;
  readonly page: readonly GammaEventDto[];
  readonly total: number | undefined;
}

/** 取回的工作集：合并后的原始 DTO + 各窄查询的分页（配截断守卫）。 */
interface WorkingSetFetch {
  readonly dtos: readonly GammaEventDto[];
  readonly narrowPages: readonly NarrowPageFetch[];
  /** 标了 `gridTotal` 的那条窄查询回的全库匹配总数（没有这类查询 = undefined，回落本地 matched 数）。 */
  readonly gridTotal: number | undefined;
}

/**
 * 取工作集原始 DTO —— 一组窄查询**并行**，按各自的完整性语义取：`top-n`/`single-page` 只取自己声明的
 * `rows` 行（后者配截断守卫）；`keyset` 走游标翻到底（选了 type 的完整宇宙——它是计数的唯一来源，
 * 不许静默截断）。
 */
async function fetchWorkingSet(
  narrowQueries: readonly NarrowQuery[],
  locale?: GammaLocale,
  signal?: AbortSignal,
): Promise<WorkingSetFetch> {
  const narrowPages: NarrowPageFetch[] = await Promise.all(
    narrowQueries.map(async (query): Promise<NarrowPageFetch> => {
      if (query.completeness === "keyset") {
        return {
          query,
          page: await fetchEventsByKeyset(query.params, query.rows, {
            ...(locale ? { locale } : {}),
            ...(signal ? { signal } : {}),
            timeoutMs: SURFACE_UPSTREAM_TIMEOUT_MS,
          }),
          total: undefined,
        };
      }
      if (query.gridTotal === true) {
        const { rows, total } = await fetchEventsPageWithTotal(
          { ...query.params, limit: query.rows },
          locale,
          signal,
        );
        return { query, page: rows, total };
      }
      return {
        query,
        page: await fetchEventsPage({ ...query.params, limit: query.rows }, locale, signal),
        total: undefined,
      };
    }),
  );
  return {
    dtos: narrowPages.flatMap((p) => p.page),
    narrowPages,
    // 至多一条查询标 `gridTotal`（多标一条 = 两个都自称「当前 facet 全库总数」，取第一条并不能消歧）。
    gridTotal: narrowPages.find((p) => p.query.gridTotal === true)?.total,
  };
}

/**
 * 窄查询的**截断守卫**（findings/01 U4）：只对 `single-page` 的查询开——那类查询的语义是
 * 「目标集合全在前 `rows` 行里」（滚动档 live 窗口），而这份「全」是**当前数据形态的观测、不是 Gamma
 * 的保证**。（`keyset` 那档不需要它——它自己翻到底、自带撞顶报警。）
 *
 * 判据两条**都**要满足：① 上游把 `rows` 行填满了（还有下一页）② **最后一行本身活到了工作集里**——说明
 * 「要的东西」一直延伸到窗口边缘，下一页可能还有某系列**更早的**那个窗口，即「显示未开盘窗口」那个 bug 的
 * 复发形态。只看 ①会天天误报（滚动 tag 动辄上千行，20 行必被填满，但第 20 行是远期预建窗口、早被 collapse 剔掉）。
 *
 * top-N 语义的查询（成交量降序取头部）**不在守卫内**：撞满行数是意图本身，报警只会变成每请求噪音。
 * 服务端 ops 日志走英文（不进 i18n）；`console.warn` 在 no-console 白名单内。
 */
function warnIfNarrowSetTruncated(
  query: NarrowQuery,
  page: readonly GammaEventDto[],
  working: readonly PredictionEvent[],
): void {
  if (query.completeness !== "single-page" || page.length < query.rows) return;
  const lastId = page[page.length - 1]?.id;
  if (lastId === undefined || !working.some((e) => e.id === lastId)) return;
  console.warn(
    `[fetchFacetSurface] narrow query ${JSON.stringify(query.params)} filled all ${query.rows} rows and event "${lastId}" on the last row survived selection; the live window set may be truncated`,
  );
}

/** `loadWorkingSet` 的出口差异（默认值 = 要下发 event 的那几个出口）。 */
interface WorkingSetOptions {
  /**
   * 要不要做足球行的跨 event 归组（票 06）。**计数出口传 `false`**：它的工作集只拿来过一遍 `isLiveGame`
   * 谓词，而归组一条也改不动那个判据 ⇒ 在那里发第二发是纯白烧上游字节（响应实测很肥），何况计数端点
   * 是全站共享的缓存键，最不该多挂一发。
   */
  readonly joinSiblingOdds?: boolean;
  /**
   * 要不要为工作集贴英文基线的 canonical side（SIGLA-564）。**计数出口传 `false`**：理由与
   * `joinSiblingOdds` 逐字相同——那份工作集只拿来过一遍 `isLiveGame` 谓词，而侧别一点都改不动它
   * ⇒ 在那里补基线是纯白烧上游字节，何况计数端点是全站共享的缓存键。
   */
  readonly annotateSides?: boolean;
}

/** 取回并归一后的工作集（三个出口共用的中间态）。 */
interface FacetWorkingSet {
  /** 映射 + 可选 `select` 变换后的领域事件（count/grid 皆源于此）。 */
  readonly working: readonly PredictionEvent[];
  /** 原始 DTO（按 event id），供裁网格线格式。 */
  readonly rawById: ReadonlyMap<string, GammaEventDto>;
  /** 服务端计数左项（注了 `counts` 插件才有）。 */
  readonly serverCounts: Readonly<Record<string, number>> | undefined;
  /** 网格 `total` 的服务端真值（标了 `gridTotal` 的窄查询才有；否则回落本地 matched 数）。 */
  readonly gridTotal: number | undefined;
}

/**
 * 取工作集：取数（窄查询组并行）→ 按 event id 去重 → 映射 → 可选 `select` 变换 → 截断守卫。
 * **三个出口（合并 / events / counts）共用这一段**。
 *
 * `gridRows` = 窄查询里 top-N 那条要取的行数（counts 出口不翻页 ⇒ 传最小口径）。
 */
async function loadWorkingSet(
  // 收 `Omit<…,"project">` 而非整份 config：取工作集这一段本就不认识 facet/投影，
  // 全量出口（`fetchFacetSurfaceFullSet`）因此不必为满足类型硬塞一个用不到的 `project`。
  config: Omit<FacetSurfaceConfig, "project">,
  now: Date,
  gridRows: number,
  locale?: GammaLocale,
  signal?: AbortSignal,
  { joinSiblingOdds = true, annotateSides = true }: WorkingSetOptions = {},
): Promise<FacetWorkingSet> {
  // 计数左项与工作集**同批开火**（它不依赖工作集，串起来等于白赔一个上游往返）。
  const [{ dtos, narrowPages, gridTotal }, serverCounts] = await Promise.all([
    fetchWorkingSet(config.source.queries(now, gridRows), locale, signal),
    config.counts?.fetchServerCounts(now, signal),
  ]);

  // 按 event id 去重（多条窄查询之间同一事件常挂多个 tag）。
  const byId = new Map<string, GammaEventDto>();
  for (const dto of dtos) if (dto.id) byId.set(dto.id, dto);

  // 足球行的 SPREAD/TOTAL 跨 event 归组（票 06）——**在映射之前**：合并改的是 `markets`，`kind` 与卡片
  // 投影都从它推出来，映射完再合就等于拿旧结论配新数据。被吸收的兄弟行在这里就消失了（不重复出行）。
  const joined = joinSiblingOdds
    ? await joinSiblingGameMarkets([...byId.values()], {
        ...(signal ? { signal } : {}),
        timeoutMs: SURFACE_UPSTREAM_TIMEOUT_MS,
      })
    : [...byId.values()];
  // 英文基线 join（SIGLA-564）——**在映射之前**：贴的是 `markets` 上的 canonical 标注，而 `kind` 与
  // 三组侧别判别式都从它推。⚠️ 也必须在 `rawById` 之前：那份是裁线格式的取数源，拿没贴标注的 DTO 去裁
  // = 服务端算对了、线上不带。
  // ⚠️ **归组进来的兄弟腿拿不到基线**：基线按**本 event 的 id** 取，兄弟腿属于另一条上游 event ⇒ 它们的
  // `clobTokenId` 不在基线表里，一律原样落回自己的 label。今天这样是对的——`joinSiblingGameMarkets`
  // **不带 locale**，兄弟腿本就是英文。**哪天把 locale 串进兄弟 join（展示文案要跟着语言走），这里必须
  // 同步把兄弟 event id 也纳入基线批**，否则合并腿的 Over/Under 会静默失侧。
  const annotated = annotateSides
    ? await annotateCanonicalOutcomes(joined, locale, {
        ...(signal ? { signal } : {}),
        timeoutMs: SURFACE_UPSTREAM_TIMEOUT_MS,
      })
    : joined;
  const rawById = new Map(annotated.map((dto) => [dto.id, dto]));

  const mapped = annotated.map(mapGammaEvent).filter((e): e is NonNullable<typeof e> => e !== null);

  // 可选 select（crypto: 剔僵尸 + 滚动 collapse；weather: identity）。count/grid 皆源于此。
  const working = config.select ? config.select(mapped, now) : mapped;

  for (const { query, page } of narrowPages) warnIfNarrowSetTruncated(query, page, working);

  // `rawById` 收的是**合并 + 贴完基线标注之后**那份（裁线格式要从它取 `markets`）——传去重那份等于把
  // 兄弟档在下发前丢掉。
  return { working, rawById, serverCounts, gridTotal };
}

/**
 * 工作集 → 投影（分桶计数 + facet 过滤 + 排序）。**侧栏计数两条来源**：注了 `counts` 插件 → 服务端
 * 左项 + 工作集右项（ADR-0084 D2，crypto 用）；省略 → `project` 的本地分桶（weather：那条查询取的
 * 就是整个并集 ⇒ 工作集本就是全集）。
 */
function projectWorkingSet(
  config: FacetSurfaceConfig,
  set: FacetWorkingSet,
  now: Date,
): FacetSurfaceProjection {
  const { facets: localFacets, matched, total } = config.project(set.working, now);
  if (config.counts === undefined || set.serverCounts === undefined) {
    return { facets: localFacets, matched, total };
  }
  // `combine` 省略 = 服务端左项即全部答案（无谓词档的面）。
  const facets = config.counts.combine?.(set.serverCounts, set.working, now) ?? set.serverCounts;
  return { facets, matched, total };
}

/**
 * 投影 → 按 offset/limit 切页 + 裁线格式（网格端点的返回体）。
 *
 * `total` 两条来源：标了 `gridTotal` 的窄查询回的**全库匹配总数**（ADR-0084 D7；与侧栏计数同源 ⇒ 自洽），
 * 否则 = 本地 matched 数（weather 的并集工作集本就是全集 ⇒ 也是真值；crypto 的 top-N 则是「取回了多少」）。
 */
function pageOf(
  set: FacetWorkingSet,
  projection: FacetSurfaceProjection,
  offset: number,
  limit: number,
): FacetSurfaceEventsResponse {
  const pageEvents = projection.matched.slice(offset, offset + limit);
  const shaped = pageEvents.map((e) => {
    const raw = set.rawById.get(e.id);
    return raw ? shapeEventDto(raw) : shapeEventDto({ id: e.id, slug: e.slug });
  });
  const total = set.gridTotal ?? projection.total;
  // 🔴 `hasMore` 的判据是「我们还发得出下一页吗」，**不是「库里还有没有」**。标了 `gridTotal` 的面上两者
  // 会分家：`total` 是全库真值（mlb 163），而窄查询取数顶 `GAMMA_PAGE_SIZE` 行（`narrowRowsFor` 的硬顶）
  // ⇒ 越过它只能回空页。只看 `offset+n < total` 会让翻页的调用方**一直被告知还有、却永远拿到空页**。
  // （其余面 `total` 本就 = 工作集里的匹配数 ⇒ 这一支行为不变。）
  const servable = set.gridTotal === undefined ? total : Math.min(total, GAMMA_PAGE_SIZE);
  return {
    events: shaped,
    total,
    hasMore: offset + pageEvents.length < servable,
  };
}

/**
 * **网格端点**的聚合（ADR-0084 D4）：只算当前 facet×type 的那一页，**不碰侧栏计数**
 * ——`config.counts` 插件由调用方省略即可（省掉 crypto 那 17 发 `/events/pagination`）。
 */
export async function fetchFacetSurfaceEvents(
  config: FacetSurfaceConfig,
  options: FetchFacetSurfaceOptions = {},
): Promise<FacetSurfaceEventsResponse> {
  const { offset = 0, limit = DEFAULT_GRID_LIMIT, now = new Date(), locale, signal } = options;
  const set = await loadWorkingSet(
    config,
    now,
    narrowRowsFor(offset, limit),
    toGammaLocale(locale),
    signal,
  );
  return pageOf(set, projectWorkingSet(config, set, now), offset, limit);
}

/**
 * **计数端点**的聚合（ADR-0084 D4）：只算侧栏全档计数。
 *
 * **无 `offset`/`limit`**——计数不翻页（这正是它能全站共享缓存的原因）；窄查询的取行数因此走最小口径
 * （`narrowRowsFor(0, 默认页大小)`），调用方的 counts 查询组本就不该带网格那条 top-N。
 */
export async function fetchFacetSurfaceCounts(
  config: FacetSurfaceConfig,
  options: Omit<FetchFacetSurfaceOptions, "offset" | "limit"> = {},
): Promise<FacetSurfaceCountsResponse> {
  const { now = new Date(), locale, signal } = options;
  const set = await loadWorkingSet(
    config,
    now,
    narrowRowsFor(0, DEFAULT_GRID_LIMIT),
    toGammaLocale(locale),
    signal,
    { joinSiblingOdds: false, annotateSides: false },
  );
  return { facets: projectWorkingSet(config, set, now).facets };
}

/**
 * **全量端点**的聚合（票 15）：取工作集 → 裁线格式**原样全回**。无投影、无过滤、无翻页。
 *
 * ∴ 它**不收 `project`**（`Omit<FacetSurfaceConfig,"project">`）：过滤与计数都归调用方本地做，这正是
 * 这个出口存在的意义（切 facet 不再发请求）。适用前提见 `FacetSurfaceFullSetResponse` 的红字。
 *
 * `select` 仍然生效——它是**工作集本身**的归一化（剔僵尸/collapse），不是页面维度的过滤。
 */
export async function fetchFacetSurfaceFullSet(
  config: Omit<FacetSurfaceConfig, "project" | "counts">,
  options: Omit<FetchFacetSurfaceOptions, "offset" | "limit"> = {},
): Promise<FacetSurfaceFullSetResponse> {
  const { now = new Date(), locale, signal } = options;
  // `gridRows` 走最小口径：全量出口的查询组里不该有 top-N 那条（它按定义只取头部，与「全集」矛盾）。
  const set = await loadWorkingSet(
    config,
    now,
    narrowRowsFor(0, DEFAULT_GRID_LIMIT),
    toGammaLocale(locale),
    signal,
  );
  const events = set.working.map((e) => {
    const raw = set.rawById.get(e.id);
    return raw ? shapeEventDto(raw) : shapeEventDto({ id: e.id, slug: e.slug });
  });
  return { events, total: events.length };
}
