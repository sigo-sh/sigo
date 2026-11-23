/**
 * fetchTrendingSurface — Trending 落地页的**服务端取数**（ADR-0085 D3；此前是浏览器直连 Gamma）。
 *
 * 「Trending」非 Gamma 原生 tag/flag → 由 `order=volume24hr` + `active`/`closed` 过滤得出
 * （findings/01-read-api.md open-question #1）。
 *
 * **端点是 `/events/keyset`**（票 07 迁移，此前是 `/events`）：后者挂着 `deprecation: true` +
 * `sunset: 2026-05-01`（已过期仍在服务），且它的 `limit` 硬顶 100 / `offset` 顶 2000 装不下后面
 * 「滤掉已结束比赛再补足」的翻页。**迁移对用户零可见变化**——同参实测两端点前 100 条**逐位相同**，
 * 事件对象逐字段同形（唯一差别是外面多一层 `{events, next_cursor}` 信封）。
 *
 * ⚠️ **它现在真的做聚合了**（ADR-0087 **部分 supersede** ADR-0085 D3 的「纯搬运、单发不重排」前提）：
 * 滤掉已打完的赛事盘 + 按游标补足 100 条。ADR-0085 D3 把 Trending 收进 BFF 的**两条理由本身没倒**
 * （它们回答的是「凭什么进 BFF」，不是「进来之后做不做聚合」）：① 共享边缘缓存收敛的是**并发用户数**
 * （每浏览器每 30 秒 9.72 MB → 每 colo 每 TTL 一份）；② **线格式收口只有服务端做得到**（在客户端裁
 * 字节等于零收益，那 9.72 MB 已经过完网络了）。别照着它再往 BFF 搬「又一个只读端点」——判据仍是
 * ADR-0072 那条：服务端有没有只有服务端能提供的价值。
 *
 * 与 `fetchFacetSurface` 共用同一个线格式收口点（`shapeEventDto`）⇒ 浏览面十三家一套形状、一处改全受益。
 *
 * **BFF（边缘 Worker）专用**——纯 I/O + 裁形状，零 React。
 */
import type { EventCategoryKey } from "../../../domain/calculators/browse/eventCategory";
import {
  PREDICTION_HOT_TOPIC_CANDIDATES,
  projectHotTopics,
  type HotTopic,
} from "../../../domain/calculators/browse/hotTopics";
import type { PredictionEvent } from "../../../domain/entities/PredictionEvent";
import { gammaClient } from "../client/gammaClient";
import { toGammaLocale, type GammaLocale } from "../client/gammaLocale";
import { toSearchParams, type GammaQueryParams } from "../client/gammaQuery";
import type { EventsKeysetResponse, GammaEventDto } from "../map/gammaDto";
import { mapGammaEvent } from "../map/mapGammaEvent";
import { annotateCanonicalOutcomes } from "./canonicalOutcomes";
import { GAMMA_PAGE_SIZE } from "./fetchEventsByKeyset";
import { shapeEventDto, type AssertNever, type FacetSurfaceEventDto } from "./fetchFacetSurface";

/**
 * Trending 池一次取多少行。**口径一个字不改地从壳搬过来**（旧 `useTrendingEvents` 的 `TRENDING_LIMIT`）：
 * 落地页一次渲 100 张卡、全仓无任何分页 / Load-more UI ⇒ 砍它是改产品不是改性能（ADR-0085 D3）。
 */
const TRENDING_LIMIT = 100;

/**
 * 成交量层最多翻几页（ADR-0087 D5）。**必须有界**：`/events/keyset` 的 `next_cursor` **恒非空**
 * （票 07 实测）⇒「翻到底」不是终止条件，不钉上限就是跟着上游把整个 Gamma 宇宙拉回来。
 *
 * 界值按实测的死盘比例定：30/100 已打完 ⇒ 补满 100 条约需 143 行 = 2 页；给 4 页 = 400 行的余量
 * （容得下 75% 全是死盘）。
 *
 * 🔴 撞顶仍不足 100 时**如实少返、不抛**——与 `fetchFacetSurface` 那条 keyset 撞顶就抛的判例**刻意相反**：
 * 那条查询声称「取全」，残缺集看起来像真值（正是线上侧栏算错数的形态）；本条查询声称的是「量降序的头
 * 100 条」，少几条是用户看得见的降级，不是会被当成真值的错数。
 */
const TRENDING_MAX_PAGES = 4;

/**
 * Hot topics 榜一行的**线格式**（ADR-0086 D6）。两支粒度照域内落点原样判别联合化：分类面一行、某面
 * 下的一个档一行。
 *
 * **金额走 string**（域内 `safeBN` 转回 BigNumber）——金融算术硬规则不因为「反正只是展示」的侧栏破例；
 * 件数是普通计数，number 即可。展示信息（label 文案 / 图标 / 火苗规则 / 名次）**不进线格式**，全在壳
 * （ADR-0049）。
 */
export type HotTopicDto =
  | {
      readonly kind: "category";
      readonly surface: EventCategoryKey;
      readonly volume24hr: string;
      readonly eventCount: number;
    }
  | {
      readonly kind: "facet";
      readonly surface: EventCategoryKey;
      readonly facet: string;
      readonly volume24hr: string;
      readonly eventCount: number;
    };

/**
 * `GET /api/prediction/v1/trending` 一次返回：**两层**热门池 + 从成交量层算出的 Hot topics 榜。
 * 仍**没有** `facets`/`total`/`hasMore`——Trending 无 facet 侧栏、无计数、无翻页（有也是编的）。
 */
export interface TrendingSurfaceResponse {
  /**
   * Polymarket 官方编辑精选层（`order=featuredOrder` 的运营手排），已滤 `ended`。**网格里排在前面。**
   *
   * 🔴 **拆成两个数组、不是一个数组加 `featured: boolean`**（ADR-0087 D6）：那是把**层**降级成**标签**
   * ——两层的产生方式与不变量根本不同（一层人工手排、一层量降序），用一个布尔表达两个不同来源的集合
   * 语义是错的；靠件数分界更糟（任何地方重排一次就静默错位）。
   *
   * ⚠️ **规模由对方决定**（今天 20 条，但官方 `featured=true` 共 50 条里只有 22 条带序值）——
   * 任何「精选层 = 20」的硬编码都是错的。取数失败时是**空数组**（D8 降级），不是缺字段。
   */
  readonly featured: readonly FacetSurfaceEventDto[];
  /**
   * `order=volume24hr` 降序的成交量层，已滤 `ended`、已对 `featured` 去重。**层内顺序即上游顺序**，
   * 服务端不重排。
   */
  readonly events: readonly FacetSurfaceEventDto[];
  /**
   * 至多 6 条 Hot topics（量降序）。**榜空时是空数组**，不是 `null`、不是缺字段——壳据此一次性
   * 决定「整栏不渲、横幅满宽」。
   */
  readonly hotTopics: readonly HotTopicDto[];
}

/**
 * 域内 `HotTopic` → 线格式（唯一的 BigNumber → string 转换点）。
 *
 * **导出它而不是让调用方各拼一份**：e2e 的 `/api/prediction/v1/trending` 替身要产出**逐字同形**的线格式，
 * 自己拼一份 = 下面那道编译期闸管不到它 ⇒ 新增字段时替身静默漏发、而 e2e 照样绿。
 */
export function shapeHotTopicDto(topic: HotTopic) {
  const common = {
    surface: topic.surface,
    volume24hr: topic.volume24hr.toFixed(),
    eventCount: topic.eventCount,
  };
  return (
    topic.kind === "facet"
      ? { kind: topic.kind, facet: topic.facet, ...common }
      : { kind: topic.kind, ...common }
  ) satisfies HotTopicDto;
}

/**
 * 判别联合的**全部**字段名（逐支取 `keyof` 再并起来）。
 *
 * 🔴 裸 `keyof (A | B)` 给的是**两支的公共键**（交集）：`HotTopic` 变判别联合后，`facet` 只在一支上有 ⇒
 * 裸 `keyof` 看不见它，下面那道闸会静默退化成「漏裁 `facet` 也不报」。
 */
type AllKeys<T> = T extends unknown ? keyof T : never;

/**
 * 🔒 **编译期闸：`HotTopic` 的每个字段都必须被 `shapeHotTopicDto` 逐个映射**（同 `EventWireGate`，
 * 理由也同：漏裁的方向没有红灯）。⚠️ 量的必须是 `ReturnType<...>`——给 `shapeHotTopicDto` 加返回类型
 * 标注会把推断形状抹平成声明形状，闸当场变空断言。
 */
export type HotTopicWireGate = AssertNever<
  Exclude<AllKeys<HotTopic>, AllKeys<ReturnType<typeof shapeHotTopicDto>>>
>;

/**
 * 已经**打完**的赛事盘（ADR-0087 D2）。判据只有 `ended === true` 一条——上游给的**事实性状态**。
 *
 * 🔴 **刻意不引入价格阈值**（`≥99¢` / `≤1¢`）：价格是概率不是状态，一个当前 100% 的停火盘明天可能崩到
 * 30%，那恰恰是最值得看的行情。实测 `ended` 与已定价的赛事盘**双向一一对应**（9 ⟺ 9），零误伤。
 *
 * ⚠️ `ended` **只在赛事盘上有值**（实测 100 条里 82 条为空）⇒ 这条规则只对赛事盘生效，非赛事的极端价盘
 * 一律保留。**这是刻意的，不是漏网。**
 */
function isEndedGame(dto: GammaEventDto): boolean {
  return dto.ended === true;
}

/** 拆完信封的一页（行**非可选**，游标归一成 `string | null`）。 */
interface TrendingPage {
  readonly rows: readonly GammaEventDto[];
  readonly cursor: string | null;
}

/**
 * 一页 keyset：拆信封 + 校验形状。
 *
 * 🔴 缺 `events` 数组就**抛**（而非 `?? []`）：信封改形状会静默变成「200 + 空池 + 空 Hot topics」，
 * 而壳把空榜读成「整栏不渲、横幅满宽」⇒ 一张看着挺正常的空 Trending，还被 60s 边缘缓存扇给所有人。
 * 抛了路由转 502，人看得见。
 *
 * ∴ 回的是**收窄后的 `TrendingPage`**、不是原始信封：`EventsKeysetResponse.events` 是可选字段，
 * 回信封会逼每个调用点再写一遍 `?? []`——那正是这里明令不许复活的静默空池模式，写在校验之后
 * 更坏（读起来像它还活着）。
 */
async function fetchTrendingPage(
  params: GammaQueryParams,
  locale?: GammaLocale,
): Promise<TrendingPage> {
  const searchParams = toSearchParams(params);
  if (locale !== undefined) searchParams.set("locale", locale);
  const body = await gammaClient
    .get("events/keyset", { searchParams })
    .json<EventsKeysetResponse>();
  if (!Array.isArray(body.events)) {
    throw new Error("[fetchTrendingSurface] gamma /events/keyset response has no `events` array");
  }
  return { rows: body.events, cursor: body.next_cursor ?? null };
}

/** 成交量层取回的两个池（展示池已滤，热度池没滤——两者的差别正是 ADR-0087 D9 那条）。 */
interface VolumeLayer {
  /** 滤掉已打完赛事盘后的展示池，至多 `TRENDING_LIMIT` 条（不够就跟游标补足）。 */
  readonly live: readonly GammaEventDto[];
  /**
   * Hot topics 的量口径 = **第一页的滤前 100 条**（含已打完的那批）。
   *
   * 🔴 **刻意只取第一页、不含补足页**：补足页的存在理由只是「把网格填回 100 张」，让它们进榜会让榜上的
   * 数字随当天死盘比例在 100~400 行之间浮动——而 ADR-0086 D6 说的「同一批事件」、ADR-0087 D9 说的
   * 「滤前的全量池」，指的都是**这一页**（滤掉展示层过滤的扭曲，不是把池子扩大）。这个错**没有红灯**
   * ——榜照样渲得出来，只是数字大了一截。
   */
  readonly pool: readonly GammaEventDto[];
}

/**
 * 成交量层：`order=volume24hr` 降序取回 → 滤掉已打完的赛事盘 → 不足 100 条就跟游标补足（上限见
 * `TRENDING_MAX_PAGES`）。
 *
 * ⚠️ **`active=` 已删**（ADR-0087 D10）：实测它是彻底的 no-op——`true` / `false` / 完全不传三者返回逐字
 * 相同的结果（Gamma 对未知参数无条件静默吞掉）。
 */
async function fetchVolumeLayer(locale?: GammaLocale): Promise<VolumeLayer> {
  let pool: readonly GammaEventDto[] = [];
  const live: GammaEventDto[] = [];
  let cursor: string | null = null;
  for (
    let pageIndex = 0;
    pageIndex < TRENDING_MAX_PAGES && live.length < TRENDING_LIMIT;
    pageIndex += 1
  ) {
    const page = await fetchTrendingPage(
      {
        order: "volume24hr",
        ascending: false,
        closed: false,
        limit: TRENDING_LIMIT,
        ...(cursor !== null ? { after_cursor: cursor } : {}),
      },
      locale,
    );
    const { rows } = page;
    // 榜的输入只认第一页（见 `VolumeLayer.pool`）；补足页只喂网格。
    if (pageIndex === 0) pool = rows;
    live.push(...rows.filter((dto) => !isEndedGame(dto)));
    cursor = page.cursor;
    // 上游到底了（`next_cursor` 恒非空是常态，但空页仍要停）——不足 100 条就如实少返。
    if (cursor === null || cursor === "" || rows.length === 0) break;
  }
  return { live: live.slice(0, TRENDING_LIMIT), pool };
}

/**
 * 官方编辑精选层（ADR-0087 D1）：`order=featuredOrder` 的**运营手排**，一发单页、不翻页。
 *
 * 选它的理由是实测的：那批**死盘 0/20**（对照我们成交量层前 20 的 10/20）——首屏观感差距的全部来源。
 * `featuredOrder` 字段值就是 1,2,3,… 的连续整数 ⇒ **纯人工手排，没有算式可抄**，我们借对方的编辑台。
 *
 * ⚠️ **同样滤 `ended`**（D4）：规则按**语义**施加、不按**来源**。今天精选层死盘 0/20 只是快照，且实测
 * 它自己也不干净（有条 `endDate` 已过 215 天的仍挂在推荐位）——只滤一层的话，官方哪天把一场打完的
 * 比赛留在精选里，我们会把它**捧到首屏**，比现状更糟。
 */
async function fetchFeaturedLayer(locale?: GammaLocale): Promise<readonly GammaEventDto[]> {
  const { rows } = await fetchTrendingPage(
    {
      order: "featuredOrder",
      featured_order: true,
      ascending: true,
      closed: false,
      // 单页顶格取（gamma 单页硬顶 100）。**不是** `TRENDING_LIMIT` 那个「首屏渲多少张」的口径——
      // 精选层的规模由对方决定（官方 `featured=true` 50 条里只有 22 条带序值），我们只是把这一页取回来。
      limit: GAMMA_PAGE_SIZE,
    },
    locale,
  );
  // 🔴 **整页取满 = 上游过滤被静默吞掉的签名**，当契约失败处理（`featured_order` 是个没有文档的参数，
  // 而 Gamma 对未知参数一律静默吞、照样 200——本 map 的 findings/02 就是这么发现 `active=` 是死参数的）。
  // 人工编辑台实测 20 条、上限 22，绝不会正好填满上游单页；真填满时**每一条都可疑**，而信它的代价是
  // 「首屏 100 格全被一份没被过滤的排序占掉、成交量层预算归零」——比降级严重得多。∴ 与那一发挂掉同路。
  if (rows.length >= GAMMA_PAGE_SIZE) {
    throw new Error(
      `[fetchTrendingSurface] featured layer came back with a full page (${rows.length} rows); refusing to trust an order that looks unfiltered`,
    );
  }
  return rows.filter((dto) => !isEndedGame(dto));
}

/**
 * 精选层的**降级包装**（ADR-0087 D8）：这一发挂了不算整页失败，回空数组 ⇒ 首页退成今天的样子
 * （只有成交量层），而不是整页 502。
 *
 * 🔴 **降级落在取数层、不落壳侧**：这是可用性关切；壳不该知道「服务端打了两发上游」——那是 BFF 内部
 * 拓扑，泄漏到壳等于把它变成公开契约。成交量层则相反：它挂了整页无从渲染 ⇒ 照旧抛、路由转 502。
 */
async function fetchFeaturedLayerOrEmpty(locale?: GammaLocale): Promise<readonly GammaEventDto[]> {
  try {
    return await fetchFeaturedLayer(locale);
  } catch (error) {
    // 服务端 ops 日志走英文（不进 i18n）；`console.warn` 在 no-console 白名单内。
    console.warn(
      "[fetchTrendingSurface] featured layer unavailable, serving volume layer only",
      error,
    );
    return [];
  }
}

/** 把合并取回的一串按首层长度切回两层（两层共用一发基线 join，见 `fetchTrendingSurface`）。 */
function splitAt<T>(rows: readonly T[], index: number): [readonly T[], readonly T[]] {
  return [rows.slice(0, index), rows.slice(index)];
}

/**
 * 拉 Trending 两层池 → 裁浏览线格式 + 顺手算 Hot topics 榜。成交量层挂 → 抛（调用方路由转 502）。
 *
 * **Hot topics 在这里算是刻意的**（ADR-0086 D6）：这批事件本来就已经在服务端手上 ⇒ 零新请求、零新
 * 上游发数、直接吃现成的 60s 边缘缓存，且热度口径只有一处。**别为它加端点 / 加缓存层 / 加上游查询。**
 *
 * 🔴 **榜的输入是滤前的全量池**（ADR-0087 D9）：热度是真实成交额，不该被展示层的过滤扭曲。滤完的数组
 * 就在手边，顺手喂进去就错了，而且**没有任何红灯**——榜照样渲得出来，只是数字小了一截。
 *
 * **无参数**：口径整条钉死（见 `TRENDING_LIMIT`），且不收 `signal`——facet 面那些 fetcher 收它是因为
 * 脊柱要把一次请求的多发窄查询一起取消，本函数的调用方（路由）不传。等真有调用方再加。
 */
export async function fetchTrendingSurface(locale?: string): Promise<TrendingSurfaceResponse> {
  const gammaLocale = toGammaLocale(locale);
  // 两发并行：精选层的成败不影响成交量层怎么取（∴ 成交量层照旧自己补足到 100 条，精选层挂掉时
  // 首屏就是今天那 100 张）。
  const [featured, { live, pool }] = await Promise.all([
    fetchFeaturedLayerOrEmpty(gammaLocale),
    fetchVolumeLayer(gammaLocale),
  ]);

  // 去重**精选层优先**（实测两层重叠 12/20）：同一事件两层都有时保留精选那条。
  const featuredIds = new Set(featured.map((dto) => dto.id));
  // 两层合计仍是 100（D5 的池大小没变，只是现在由两层分）——精选层占多少，成交量层就让出多少。
  const budget = Math.max(0, TRENDING_LIMIT - featured.length);
  const events = live.filter((dto) => !featuredIds.has(dto.id)).slice(0, budget);

  // 缺 id/slug 的 dto 复原不出领域态（`mapGammaEvent` 返 null）——那种行既不该进榜的量也不该进件数。
  const poolEvents = pool.map(mapGammaEvent).filter((e): e is PredictionEvent => e !== null);
  const hotTopics = projectHotTopics(poolEvents, PREDICTION_HOT_TOPIC_CANDIDATES);
  // 英文基线 join（SIGLA-564）**只贴要下发的那两层**、一发合并取：`pool` 只喂 Hot topics（量与件数按
  // tag 分桶，与侧别无关），为它多打一发上游是纯白烧。裁线格式前贴完 ⇒ canonical side 跟着上线。
  const [annotatedFeatured, annotatedEvents] = splitAt(
    await annotateCanonicalOutcomes([...featured, ...events], gammaLocale),
    featured.length,
  );
  return {
    featured: annotatedFeatured.map(shapeEventDto),
    events: annotatedEvents.map(shapeEventDto),
    hotTopics: hotTopics.map(shapeHotTopicDto),
  };
}
