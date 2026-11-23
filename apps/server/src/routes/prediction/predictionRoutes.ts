/**
 * `/api/prediction/v1/*` —— Polymarket 读聚合面（ADR-0072 / 0075 / 0077）。公开数据、零密钥、只读、边缘缓存。
 *
 * 服务端翻页越 Gamma 100-cap → domain 投影 → 侧栏计数 + 网格页。上游 ACL 全在
 * `@sigla/prediction/server` 门后（**禁吃 `.` 门**：barrel 会把 headless/zustand/react 拖进 Worker
 * bundle，ADR-0083 D4，eslint block 12a 强制）。
 */
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  cryptoSurfaceCountsEndpoint,
  cryptoSurfaceEventsEndpoint,
  cryptoWindowEndpoint,
  PREDICTION_API_BASE,
  predictionCommentsEndpoint,
  predictionSearchEndpoint,
  surfaceCountsEndpoint,
  surfaceEventsEndpoint,
  trendingSurfaceEndpoint,
  updownWindowsEndpoint,
  weatherSurfaceEventsEndpoint,
} from "@sigla/prediction/contract";
import {
  fetchComments,
  fetchCryptoSurfaceCounts,
  fetchCryptoSurfaceEvents,
  fetchCryptoWindow,
  fetchPredictionSearch,
  fetchSeriesWindows,
  fetchSurfaceCounts,
  fetchSurfaceEvents,
  fetchTrendingSurface,
  fetchWeatherSurfaceFullSet,
  isAllowedWindowVariant,
  isCommentAudience,
  isCommentSort,
  isCommentStreamKind,
  isPredictionSearchSort,
  isPredictionSearchStatus,
  isSeriesWindowCadence,
  isSurfaceKey,
  parseWindowSlug,
  rtdsSymbolForTicker,
} from "@sigla/prediction/server";

import type { ServerEnv } from "../../bindings";
import { edgeCache } from "../../middleware/edgeCache";
import { ipRateLimit } from "../../middleware/ipRateLimit";
import { executePredictionPublicRead, predictionUpstreamUnavailable } from "./publicReadExecution";

/**
 * crypto surface 聚合的边缘缓存 TTL。live 窗口口径下 TTL 直接界定「显示已结束窗口」的滞后上限
 * ——5M 窗口每 5 分钟一轮，故收紧到 15s（≤3% 窗口滞后），别让缓存把刚结束的窗口继续当 live 显。
 */
const CRYPTO_SURFACE_CACHE_SECONDS = 15;

/**
 * crypto **侧栏计数**端点的边缘缓存 TTL（ADR-0084 D4 拆端点后可与网格分别定）。
 *
 * 网格那 15s 是被 5M 滚动窗口的**成员身份**逼出来的（缓存久了会把刚结束的窗口继续当 live *显示*）；
 * 计数只是**每档几个**这个数字——窗口轮换时它进一出一、数值稳定不变 ⇒ 不必陪着网格挨 15s。放宽到 60s
 * 让这份「全站共享、不含 facet/offset 维」的缓存条目真正吃满命中率（拆端点的收益就在这里）。
 */
const CRYPTO_COUNTS_CACHE_SECONDS = 60;
/** 网格 offset 上限（crypto/weather 共用）：过滤后 total 很小，挡异常大 offset 打穿分页。 */
const SURFACE_MAX_OFFSET = 500;

/**
 * weather surface 聚合的边缘缓存 TTL。weather 按日轮 cadence（daily-temperature 每日一轮，无 crypto 5M
 * 的僵尸窗口滞后问题）——可比 crypto 的 15s 放宽到 60s（数据变化慢，边缘缓存命中率高、上游压力小）。
 */
const WEATHER_SURFACE_CACHE_SECONDS = 60;

/**
 * 纯浏览 facet 面（tech/culture/politics/finance/economy/geopolitics/iran）聚合的边缘缓存 TTL。这些面偏长周期
 * （政治里程碑 / 财报 / 地缘 / 名人，无 crypto 5M 僵尸窗口滞后问题）——同 weather 放宽到 60s（变化慢、命中率高）。
 */
const SURFACE_CACHE_SECONDS = 60;

/**
 * Trending 落地页的边缘缓存 TTL（ADR-0085 D3/D4）。同纯浏览面的 60s，且**这个数字是壳侧
 * `useTrendingEvents` 的 `refetchInterval` 的依据**——两边刻意对齐：轮询比 TTL 密，多出来的那些发
 * 必然拿到同一份缓存副本。卡片实时价本就由 WS 覆盖，轮询只管列表成员与成交量漂移。
 */
const TRENDING_CACHE_SECONDS = 60;
/** 搜索结果按 query/sort/status 分键缓存，短于 Trending 以避免输入词的结果过旧。 */
const PREDICTION_SEARCH_CACHE_SECONDS = 30;

/**
 * 评论页的边缘缓存 TTL（ADR-0088 D7）。🔴 **不准小于 `gammaClient` 那层 L1 的 60s**：小了不会更新鲜
 * ——那一发 subrequest 命中的还是 L1 里同一份副本，只多花 Worker CPU。上游自己还有 `max-age=90` 的
 * CF 边缘缓存 ⇒ **新鲜度地板本就不在我们手里**，新评论的时效由 WS（D6）兜、不由缩 TTL 兜。
 */
const COMMENTS_CACHE_SECONDS = 60;
/** 评论 `offset` 上限（PRD §5；挡异常大 offset 打穿分页）。与浏览面那条数值相同但**互不约束**。 */
const COMMENTS_MAX_OFFSET = 500;

/**
 * 评论 `offset` 白名单：缺省 = 0，非法 → `null`（调用方转 400）。
 *
 * 🔴 与浏览面 `normalizeOffset` 的**静默夹紧刻意不同**：评论的 offset 只由我们自家 infinite query 产出，
 * 非法值必然是拼错或有人手改 URL；夹紧会把「翻到第 900 页」静默变成第 500 页的内容再喂给 infinite query
 * （当成新一页**追加** ⇒ 列表里凭空多出一批重复评论）。
 * ⚠️ 形状用正则判、不用 `Number`：`Number("0x10")` = 16、`Number("")` = 0、`Number(" 3 ")` = 3
 * ——「看着像数字」的判据会放行一批别的写法，而每一种都是一个新的缓存键。
 */
function parseCommentOffset(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return 0;
  if (!/^\d{1,4}$/.test(raw)) return null;
  const value = Number(raw);
  return value > COMMENTS_MAX_OFFSET ? null : value;
}

/**
 * 已结算窗口的缓存 TTL：`completed: true` 的响应是**终局事实**（起始价与终局价都不会再变）
 * ⇒ 可长缓存 + `immutable`。
 */
const SETTLED_WINDOW_CACHE_SECONDS = 3600;
/**
 * 直播 / 未开始窗口的缓存 TTL：`openPrice` 会从 null 翻成有值、`completed` 会翻成 true
 * ⇒ 必须短，别让边缘缓存把刚落地的起始价压住（5s ≈ 5m 窗口的 1.7%）。
 */
const LIVE_WINDOW_CACHE_SECONDS = 5;
/**
 * Instance strip 兄弟窗清单的短缓存档（B6）：锚窗还含 live / 未来窗时，成员会随窗口滚动进一出一、
 * 刚结束那格会长出胜负 ⇒ 15s（对齐 crypto 网格那档的口径，也正是壳侧 `useSeriesWindows` 轮询间隔的依据）。
 * 长缓存那档直接复用 `SETTLED_WINDOW_CACHE_SECONDS`——终局事实同一个数，不新造第二个常量。
 *
 * ⚠️ 名字与上面那条 `LIVE_WINDOW_CACHE_SECONDS`（crypto-price 的直播档，5s）**刻意不同形**：
 * 两者量的不是一回事，只差一个字母的两个常量迟早被人改错。
 */
const SIBLING_WINDOWS_CACHE_SECONDS = 15;

/** 把 `facet`/`type` query 归一：空串 / `all` → undefined（= 不过滤，`projectCryptoSurface` 哨兵）。 */
function normalizeFacetParam(raw: string | null | undefined): string | undefined {
  if (raw === null || raw === undefined || raw === "" || raw === "all") return undefined;
  return raw;
}

/** `offset` 归一：非法 / 负 / NaN → 0；夹到 `[0, MAX_OFFSET]`。 */
function normalizeOffset(raw: string | null | undefined): number {
  const n = raw === null || raw === undefined ? 0 : Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, SURFACE_MAX_OFFSET);
}

function normalizeSearchQuery(raw: string | null | undefined): string | undefined {
  const query = raw?.trim() ?? "";
  if (query === "") return undefined;
  // 结果页没有理由接受超长搜索串；同时给边缘缓存键一个稳定上限。
  return query.slice(0, 120);
}

export const predictionRoutes = new Hono<ServerEnv>();

/**
 * 公开读端共用的守卫链（限流 → 边缘缓存），对整个 `/api/prediction/v1/*` 一次声明（本面全是公开 GET）。
 * 方法门与入参校验来自契约门（`mountEndpoint`，ADR-0319 §2），排在这条链之后：非 GET 也先计一次配额，再落 405。
 * 跨源不再是拒绝理由——同源守卫已退役，来源限制归 `middleware/cors`（ADR-0083 D3）。
 *
 * `edgeCache` 排在**限流之后**：命中缓存的请求照样计配额（缓存省的是上游，不是滥用防线）。
 * 它上面还有一层 `corsMiddleware`（app 最外层）⇒ ACAO 每次请求现算现贴、不进缓存副本，
 * 这是「共享缓存不串源」的结构性保证，不只是靠公开读端 ACAO 钉 `*`。
 */
predictionRoutes.use("*", ipRateLimit, edgeCache);

const mount = { base: PREDICTION_API_BASE } as const;

/** 400 带业务码（错误体 `{ error: <code> }`，由 app 的 onError 落成响应）。 */
function badRequest(code: string): HTTPException {
  return new HTTPException(400, { message: code });
}

/**
 * `GET /api/prediction/v1/crypto/events?facet=&type=&offset=` —— crypto 面**网格页**（ADR-0084 D4）。
 *
 * 与下面的 `/crypto/counts` 是同一份聚合拆出来的两半。拆的理由是**缓存键**：计数只随 `type` 变，
 * 合在一个端点里 ⇒ 键 = `facet × type × offset` ≈ 85 格、每格重算同一份计数；拆开后切 facet 只重打本端点。
 * 本端点**不返回 `facets`**，`total`/`hasMore` 归它（= 当前 facet×type 过滤下的翻页元信息）。
 */
mountEndpoint(
  predictionRoutes,
  cryptoSurfaceEventsEndpoint,
  async (input, c) => {
    const facet = normalizeFacetParam(input.facet);
    const type = normalizeFacetParam(input.type);
    const offset = normalizeOffset(input.offset);
    const locale = input.locale;

    return executePredictionPublicRead(
      c,
      () =>
        fetchCryptoSurfaceEvents({
          ...(facet !== undefined ? { facet } : {}),
          ...(type !== undefined ? { type } : {}),
          offset,
          ...(locale !== undefined ? { locale } : {}),
          now: new Date(c.get("nowMs")),
        }),
      { maxAgeSeconds: CRYPTO_SURFACE_CACHE_SECONDS, swrSeconds: 30 },
    );
  },
  mount,
);

/**
 * `GET /api/prediction/v1/crypto/counts?type=` —— crypto 面**侧栏全档计数**（ADR-0084 D4）。
 *
 * 🔴 **刻意不认 `facet`/`offset` 参**：计数是全档真值，不随侧栏选中项或翻页变。多认一个参数
 * = 多一维缓存键 = 拆端点的收益当场归零（且会诱导调用方以为计数会跟着 facet 收窄）。
 * 缓存键含 surface key（路径里的 `crypto`）——同一个 tag 在不同面上的正确计数不同（ADR-0084 后果段：
 * `courts` 在 culture 是 22、在 politics 是 18），按 tag slug 全局共享缓存会串面。
 */
mountEndpoint(
  predictionRoutes,
  cryptoSurfaceCountsEndpoint,
  async (input, c) => {
    const type = normalizeFacetParam(input.type);

    return executePredictionPublicRead(
      c,
      () =>
        fetchCryptoSurfaceCounts({
          ...(type !== undefined ? { type } : {}),
          now: new Date(c.get("nowMs")),
        }),
      { maxAgeSeconds: CRYPTO_COUNTS_CACHE_SECONDS, swrSeconds: 120 },
    );
  },
  mount,
);

/**
 * `GET /api/prediction/v1/crypto-price?symbol=&variant=&eventStartTime=&endDate=`
 * —— updown 窗口的起始价（= Price to Beat）+ 生命周期判据（ADR-0065 Addendum 9）。
 *
 * 上游是官网**私有 BFF**（文档未收录、**零 CORS 头** ⇒ 浏览器无法直连）。纯读、无密钥、无鉴权，
 * **不扩 server 面 charter**。
 *
 * 🔴 **参数白名单 + 强校验，绝不做开放转发器**——否则就是 SSRF 洞。这条不可商量。
 * 且白名单在这里还有第二重作用：上游对未知 `variant` **返回 200 而非 400**、并给出**另一组数**
 * （`fifteenminute` vs 正确的 `fifteen` 实测差 40+ USD 且形状自相矛盾）⇒ 放行一个没校验的 variant
 * 等于让用户照着一条错的参考线交易。**校验必须发生在放行之前。**
 */
mountEndpoint(
  predictionRoutes,
  cryptoWindowEndpoint,
  async (input, c) => {
    const symbol = input.symbol;
    const variant = input.variant;
    const eventStartTime = input.eventStartTime;
    const endDate = input.endDate;

    // ① symbol：限**已知有行情的标的**枚举（名册来自实测，见 rtdsSymbolForTicker）。
    if (rtdsSymbolForTicker(symbol) === null) throw badRequest("unsupported symbol");
    // ② variant：限枚举（见上，这条同时是金融正确性闸）。
    if (!isAllowedWindowVariant(variant)) throw badRequest("unsupported variant");
    // ③ 时间：限 ISO，且必须能解析成有限时刻（挡任意字符串进上游 query）。
    if (!isIsoInstant(eventStartTime) || !isIsoInstant(endDate)) {
      throw badRequest("eventStartTime and endDate must be ISO instants");
    }

    let dto;
    try {
      dto = await fetchCryptoWindow({
        symbol: symbol.toUpperCase(),
        variant,
        eventStartTime,
        endDate,
      });
    } catch {
      // 壳据此降级显 `—`，图/盘口/下单全部照常。
      throw predictionUpstreamUnavailable();
    }
    // 缓存分档：已完成的窗口是**终局事实**，不会再变 ⇒ 长缓存；
    // 直播 / 未开始态每秒都可能翻转 ⇒ 短缓存，别让边缘缓存把刚落地的 openPrice 压住。
    c.header(
      "cache-control",
      dto.completed
        ? `public, max-age=${SETTLED_WINDOW_CACHE_SECONDS}, s-maxage=${SETTLED_WINDOW_CACHE_SECONDS}, immutable`
        : `public, max-age=${LIVE_WINDOW_CACHE_SECONDS}, s-maxage=${LIVE_WINDOW_CACHE_SECONDS}`,
    );
    return dto;
  },
  mount,
);

/**
 * `GET /api/prediction/v1/updown/windows?slug=<锚slug>&cadence=<枚举>` —— Instance strip 的兄弟窗清单
 * （票 03，PRD B3~B6）。
 *
 * 🔴 **服务端自己算那 25 个 slug，绝不接受调用方传 slug 数组**（传了也不看）——否则就是开放转发器，
 * 与 `crypto-price` 那条「不可商量」同一条。
 *
 * 白名单两道，都发生在放行**之前**：① `cadence` 过枚举**且**必须有窗口长度定义（weekly+ 无窗口语义）；
 * ② `slug` 过长度上限**且必须能被该 cadence 的 codec 解析成功**——「能解析」比正则紧，它同时挡掉
 * 「形状像但 cadence 对不上」（那种输入会算出一串存在但错位的兄弟窗 = 死链），而服务端本来就要
 * 解析它才能算兄弟窗。非法 → 400，**上游一次都没被调**。
 */
mountEndpoint(
  predictionRoutes,
  updownWindowsEndpoint,
  async (input, c) => {
    const slug = input.slug;
    const cadence = input.cadence;
    const nowMs = c.get("nowMs");

    if (!isSeriesWindowCadence(cadence)) throw badRequest("unsupported cadence");
    // 长度上限与形状/档一致性**都在 codec 里**——白名单的判据就是「能不能解析」，路由不抄第二份阈值。
    const anchor = parseWindowSlug(slug, cadence, nowMs);
    if (anchor === null) throw badRequest("invalid slug");

    /**
     * 缓存分档（B6，照 `SETTLED_WINDOW_CACHE_SECONDS`/`LIVE_WINDOW_CACHE_SECONDS` 判例）：
     * 锚窗**连 `+1` 都已经结束**（`锚endMs + cadence < now`）⇒ 这一段全是终局事实，长缓存；
     * 只要还含 live / 未来窗，成员与胜负每分钟都在翻 ⇒ 短缓存 + SWR。
     * 🔴 判据取**锚 slug 解出来的 endMs**，不取响应内容：响应可能连锚都没返（缺格），
     * 那时更不该长缓存。
     */
    const settled = anchor.endMs + (anchor.endMs - anchor.startMs) < nowMs;
    return executePredictionPublicRead(
      c,
      () => fetchSeriesWindows({ anchorSlug: slug, cadence, nowMs }),
      {
        maxAgeSeconds: settled ? SETTLED_WINDOW_CACHE_SECONDS : SIBLING_WINDOWS_CACHE_SECONDS,
        swrSeconds: settled ? 120 : 30,
      },
    );
  },
  mount,
);

/**
 * `GET /api/prediction/v1/weather/events` —— weather 面**整份并集工作集**（票 15）。
 *
 * 🔴 **刻意不认任何 query 参**（无 `facet`、无 `offset`）：facet 过滤与侧栏 10 档计数全部由壳侧本地
 * `projectWeatherSurface` 一次算出。∴ **全站共享同一个缓存键**，且切档在浏览器里是零请求。
 *
 * 与其余十面的 `/…/events` 同名不同义——那些是「当前 facet 的一页」，这条是「全集」。差别的根源是
 * weather 有 5 档服务端根本算不对（`volcanoes` 纯标题谓词、`global` 余项取反，Gamma 无此能力）⇒ 并集
 * 无论如何得整份拉，回全量的服务端边际成本为 0；而实测瓶颈是 RTT（暖命中也 1.0s）不是字节。
 * 详见 `fetchWeatherSurfaceFullSet` 的 docblock。
 *
 * 注册在 `/:key/events` **之前**：Hono 按注册序匹配，落到那条会被 `isSurfaceKey("weather")` 判成 404。
 */
mountEndpoint(
  predictionRoutes,
  weatherSurfaceEventsEndpoint,
  async (input, c) => {
    const locale = input.locale;
    return executePredictionPublicRead(
      c,
      () =>
        fetchWeatherSurfaceFullSet({
          ...(locale !== undefined ? { locale } : {}),
          now: new Date(c.get("nowMs")),
        }),
      { maxAgeSeconds: WEATHER_SURFACE_CACHE_SECONDS, swrSeconds: 120 },
    );
  },
  mount,
);

/**
 * `GET /api/prediction/v1/trending` —— `/prediction` 落地页的热门池（ADR-0085（0085-prediction-browse-wire-format-and-trending-into-bff） D3 + ADR-0087）。
 *
 * ⚠️ **它现在做聚合了**（ADR-0087 部分 supersede ADR-0085 D3 的「不聚合」前提）：滤掉已打完的赛事盘
 * + 按游标补足 100 条。但它**仍不占 ADR-0072 那三条痛点**（单发 / 无交集 / 无侧栏计数），在这里的理由
 * 依旧只有那两条：共享边缘缓存收敛**并发用户数**（此前每浏览器每 30 秒各自直打上游 9.72 MB）+ 线格式
 * 收口只有服务端做得到。**别拿它当「又一个只读聚合端点」的先例**。
 *
 * **刻意不认任何 query 参**：`tagSlug` 那条壳侧分支今天已是死路（十一个 category key 全是 bespoke
 * surface ⇒ `enabled` 恒 false），认它 = 多一维缓存键换一条没有调用方的能力；`limit` 同理钉死 100
 * （落地页一次渲 100 张卡、全仓无分页 UI，砍它是改产品）。∴ **全站共享同一个缓存键**。
 *
 * 注册在 `/:key` **之前**：Hono 按注册序匹配，落到那条会被 `isSurfaceKey("trending")` 判成 404。
 */
mountEndpoint(
  predictionRoutes,
  trendingSurfaceEndpoint,
  async (input, c) => {
    const locale = input.locale;
    return executePredictionPublicRead(c, () => fetchTrendingSurface(locale), {
      maxAgeSeconds: TRENDING_CACHE_SECONDS,
      swrSeconds: 120,
    });
  },
  mount,
);

/**
 * `GET /api/prediction/v1/search?q=&sort=&status=` —— Prediction 搜索与结果浏览。
 *
 * `q` 有值时由 Gamma `public-search` 提供 events；无值时由 Gamma keyset events 提供排序浏览。
 * Profiles / tags 明确不下发，当前票只实现 events/markets。
 */
mountEndpoint(
  predictionRoutes,
  predictionSearchEndpoint,
  async (input, c) => {
    const query = normalizeSearchQuery(input.q);
    const rawSort = input.sort;
    const rawStatus = input.status;
    const sort = isPredictionSearchSort(rawSort) ? rawSort : undefined;
    const status = isPredictionSearchStatus(rawStatus) ? rawStatus : undefined;
    const locale = input.locale;

    return executePredictionPublicRead(
      c,
      () =>
        fetchPredictionSearch({
          ...(query !== undefined ? { query } : {}),
          ...(sort !== undefined ? { sort } : {}),
          ...(status !== undefined ? { status } : {}),
          ...(locale !== undefined ? { locale } : {}),
        }),
      { maxAgeSeconds: PREDICTION_SEARCH_CACHE_SECONDS, swrSeconds: 60 },
    );
  },
  mount,
);

/**
 * `GET /api/prediction/v1/comments?stream=event|series&id=&sort=&audience=&offset=` —— 详情页评论流
 * （ADR-0088 D3 · PRD R-B1~R-B10）。
 *
 * 进 BFF 的理由**是体积不是 CORS**：上游把 `reactions[]` 全量内联且关不掉（updown `Most liked` 首屏
 * 145,980 B gzip 换 6 条），BFF 去重成 `likeCount` 后整个丢掉——在客户端裁等于零收益。
 *
 * 🔴 **五道白名单全在放行之前**，任一不过 → 400 且**上游一次都没被调**。这不是形式主义：上游对
 * `limit=-1` / `offset=-5` / `ascending=maybe` 一律**静默回落 + 200**、对**任意真实字段名**的 `order`
 * 也返 200 ⇒ 参数拼错**没有任何红灯**，而透传 `order`/`ascending` 等于开放转发器 + 缓存键爆炸。
 * ⇒ 端点只认我们自己那两个封闭枚举，映射到上游参数在 `fetchComments` 里做。
 *
 * **不认 `limit`**（`COMMENTS_PAGE_LIMIT = 6` 是产品常量不是调用方旋钮，ADR-0088 D7）——传了也不看。
 * ⚠️ 别把这说成「少一维缓存键」：`edgeCache` 的键是**完整 URL**（含 query），外人硬塞 `&limit=100`
 * 照样分叉出一条自己的条目。真正的收益是**我们自家调用方只发这四个参** ⇒ 共享的那份缓存不被页大小切碎。
 *
 * 注册在 `/:key` **之前**：Hono 按注册序匹配，落到那条会被 `isSurfaceKey("comments")` 判成 404
 * （同 `/trending`、`/weather/events` 的坑）。
 */
mountEndpoint(
  predictionRoutes,
  predictionCommentsEndpoint,
  async (input, c) => {
    const { stream, id, sort, audience } = input;

    // ①②③ 三个枚举旋钮由契约门的 z.enum 把关（非法 = 400 VALIDATION_ERROR，上游一次都没被调）。
    // ④ id：Gamma 数字 id（上游不认 slug）。**不许前导零**——`007` 与 `7` 是同一个实体，放行两种写法
    //    只会把同一份数据拆成两个缓存条目。位数上限挡任意长串进上游 query。
    if (!/^[1-9]\d{0,11}$/.test(id)) throw badRequest("invalid id");
    // ⑤ offset：非负整数且 ≤ 上限。
    const offsetValue = parseCommentOffset(input.offset);
    if (offsetValue === null) throw badRequest("invalid offset");

    // 🔴 上游 5xx / 超时 / 非数组信封一律 502，**禁 `?? []`**：空与错必须可辨（壳把空数组渲成
    // 「还没有评论」那个完全正常的空态，而错的那份还会被边缘缓存扇给所有人）。
    // ⚠️ 上游 4xx 也落这里：五道白名单过完之后，上游还嫌参数非法只可能是契约漂移，同样该人看得见。
    return executePredictionPublicRead(
      c,
      () => fetchComments({ stream, id, sort, audience, offset: offsetValue }),
      { maxAgeSeconds: COMMENTS_CACHE_SECONDS, swrSeconds: 120 },
    );
  },
  mount,
);

/**
 * `GET /api/prediction/v1/<key>/events?facet=&offset=` —— **全部 9 个 registry 面**的网格页
 * （ADR-0084 D7/D8）。服务端按当前 facet 一发直查（`Live` 档 = 一发 `live=true` 候选集 + 本地
 * `isLiveGame`，仅 sports/esports 有）⇒ **一发上游**取代旧 `full-scan` 路径的 70/60/50/15 发翻页。
 */
mountEndpoint(
  predictionRoutes,
  surfaceEventsEndpoint,
  async (input, c) => {
    const key = input.key;
    if (!isSurfaceKey(key)) throw new HTTPException(404, { message: "not found" });

    const facet = normalizeFacetParam(input.facet);
    const offset = normalizeOffset(input.offset);
    const locale = input.locale;

    return executePredictionPublicRead(
      c,
      () =>
        fetchSurfaceEvents(key, {
          ...(facet !== undefined ? { facet } : {}),
          offset,
          ...(locale !== undefined ? { locale } : {}),
          // `Live` 档的时间窗判定用注入的同一时钟（`isLiveGame` 唯一时间源）。
          now: new Date(c.get("nowMs")),
        }),
      { maxAgeSeconds: SURFACE_CACHE_SECONDS, swrSeconds: 120 },
    );
  },
  mount,
);

/**
 * `GET /api/prediction/v1/<key>/counts` —— **全部 9 个 registry 面**的侧栏全档计数（ADR-0084 D7/D8）。
 *
 * 🔴 **刻意不认 `facet`/`offset` 参**：计数是全档真值，不随侧栏选中项或翻页变。多认一个参数 = 多一维
 * 缓存键 = 拆端点的收益当场归零。缓存键含 surface key（路径里的 `sports`/`tech`/…）——同一个 tag 在不同
 * 面上的正确计数**本就该不同**（`courts` 在 culture 是 union 裸查、在 politics 还要 AND 上父 `tag_id=2`；
 * `oil` 在 iran 与 geopolitics 同理），按 tag slug 全局共享缓存会串面。
 */
mountEndpoint(
  predictionRoutes,
  surfaceCountsEndpoint,
  async (input, c) => {
    const key = input.key;
    if (!isSurfaceKey(key)) throw new HTTPException(404, { message: "not found" });

    return executePredictionPublicRead(
      c,
      () => fetchSurfaceCounts(key, { now: new Date(c.get("nowMs")) }),
      { maxAgeSeconds: SURFACE_CACHE_SECONDS, swrSeconds: 120 },
    );
  },
  mount,
);

/** ISO 8601 瞬时时刻（`2026-07-21T07:00:00Z` 形态）且可解析。 */
function isIsoInstant(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
  return Number.isFinite(Date.parse(value));
}
