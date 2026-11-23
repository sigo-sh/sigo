import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { PREDICTION_API_BASE } from "./base";
import { exampleEvent, exampleEventFloor } from "./examples";
import {
  commentWireSchema,
  eventWireSchema,
  hotTopicWireSchema,
  searchEventWireSchema,
  windowInstanceWireSchema,
} from "./wire";

// Polymarket 公开读聚合面（ADR-0072 / 0075 / 0084）。全部 GET、零身份、边缘共享缓存；缓存头由服务端响应自己声明。
//
// 入参说明：
// - 开放词表（facet / type / cadence / variant / symbol / slug）的白名单在服务端（domain 注册表是唯一真相源），描述符只定 `string`，
//   非法值回 400 `{ error: "unsupported …" }`，上游一次都不会被调。
// - `offset` 是十进制字符串（query 恒为字符串）；服务端把非法 / 越界值夹到合法范围（浏览面）或回 400（评论）。
// - `locale` 只在会随语言变的端点出现；计数端点刻意不收（缓存键不能按语言切碎）。
// - 上游挂了一律回 502 `{ error: "upstream unavailable" }`，且不可缓存。

const locale = z.exactOptional(z.string());
const offset = z.exactOptional(z.string());
const UPSTREAM_ERRORS = ["upstream unavailable"] as const;

const eventsPage = z.object({
  events: z.array(eventWireSchema),
  total: z.number(),
  hasMore: z.boolean(),
});
const countsBody = z.object({ facets: z.record(z.string(), z.number()) });

/** crypto 面网格页（ADR-0084 D4）。 */
export const cryptoSurfaceEventsEndpoint = defineEndpoint({
  method: "GET",
  path: `${PREDICTION_API_BASE}/crypto/events`,
  request: z.strictObject({
    facet: z.exactOptional(z.string()),
    type: z.exactOptional(z.string()),
    offset,
    locale,
  }),
  response: eventsPage,
  errors: UPSTREAM_ERRORS,
  examples: [
    {
      name: "first page of bitcoin 5M",
      request: { facet: "bitcoin", type: "up-or-down", locale: "en" },
      response: { events: [exampleEvent], total: 41, hasMore: true },
    },
    {
      name: "empty page (shape floor)",
      request: {},
      response: { events: [exampleEventFloor], total: 1, hasMore: false },
    },
  ],
});

/** crypto 面侧栏全档计数：只随 `type` 变（ADR-0084 D4），刻意不收 facet / offset / locale。 */
export const cryptoSurfaceCountsEndpoint = defineEndpoint({
  method: "GET",
  path: `${PREDICTION_API_BASE}/crypto/counts`,
  request: z.strictObject({ type: z.exactOptional(z.string()) }),
  response: countsBody,
  errors: UPSTREAM_ERRORS,
  examples: [
    {
      name: "all types",
      request: {},
      response: { facets: { all: 85, bitcoin: 20, ethereum: 18 } },
    },
    {
      name: "narrowed by type",
      request: { type: "up-or-down" },
      response: { facets: { all: 40 } },
    },
  ],
});

/** updown 窗口的起始价（Price to Beat）与生命周期判据（ADR-0065 Addendum 9）。 */
export const cryptoWindowEndpoint = defineEndpoint({
  method: "GET",
  path: `${PREDICTION_API_BASE}/crypto-price`,
  request: z.strictObject({
    symbol: z.string(),
    variant: z.string(),
    eventStartTime: z.string(),
    endDate: z.string(),
  }),
  response: z.object({
    openPrice: z.number().nullable(),
    closePrice: z.number().nullable(),
    completed: z.boolean(),
    incomplete: z.boolean(),
  }),
  errors: [
    "unsupported symbol",
    "unsupported variant",
    "eventStartTime and endDate must be ISO instants",
    ...UPSTREAM_ERRORS,
  ],
  examples: [
    {
      name: "settled window",
      request: {
        symbol: "BTC",
        variant: "fiveminute",
        eventStartTime: "2026-11-19T08:00:00Z",
        endDate: "2026-11-19T08:05:00Z",
      },
      response: { openPrice: 91234.5, closePrice: 91250.1, completed: true, incomplete: false },
    },
    {
      name: "live window (no close price yet)",
      request: {
        symbol: "ETH",
        variant: "hourly",
        eventStartTime: "2026-11-19T09:00:00Z",
        endDate: "2026-11-19T10:00:00Z",
      },
      response: { openPrice: 3120.4, closePrice: null, completed: false, incomplete: true },
    },
  ],
});

/** Instance strip 的兄弟窗清单：服务端自己算 slug 集合，绝不接受调用方传 slug 数组（SSRF 防线）。 */
export const updownWindowsEndpoint = defineEndpoint({
  method: "GET",
  path: `${PREDICTION_API_BASE}/updown/windows`,
  request: z.strictObject({ slug: z.string(), cadence: z.string() }),
  response: z.object({ windows: z.array(windowInstanceWireSchema) }),
  errors: ["unsupported cadence", "invalid slug", ...UPSTREAM_ERRORS],
  examples: [
    {
      name: "5M strip around an anchor",
      request: { slug: "btc-updown-5m-1763539200", cadence: "5M" },
      response: {
        windows: [
          { slug: "btc-updown-5m-1763538900", endMs: 1763539200000, outcome: "up", closed: true },
          { slug: "btc-updown-5m-1763539200", endMs: 1763539500000, outcome: null, closed: false },
        ],
      },
    },
    {
      name: "no sibling found",
      request: { slug: "eth-updown-5m-1763539200", cadence: "5M" },
      response: { windows: [] },
    },
  ],
});

/** weather 面整份并集工作集（票 15）：刻意不认 facet / offset，全站共享一个缓存键。 */
export const weatherSurfaceEventsEndpoint = defineEndpoint({
  method: "GET",
  path: `${PREDICTION_API_BASE}/weather/events`,
  request: z.strictObject({ locale }),
  response: z.object({ events: z.array(eventWireSchema), total: z.number() }),
  errors: UPSTREAM_ERRORS,
  examples: [
    {
      name: "full set",
      request: { locale: "zh-CN" },
      response: { events: [exampleEvent], total: 1 },
    },
    { name: "empty set", request: {}, response: { events: [], total: 0 } },
  ],
});

/** `/prediction` 落地页热门池：官方精选层 + 成交量层 + Hot topics 榜（ADR-0085（0085-prediction-browse-wire-format-and-trending-into-bff） / 0087）。刻意无查询参（除 locale）。 */
export const trendingSurfaceEndpoint = defineEndpoint({
  method: "GET",
  path: `${PREDICTION_API_BASE}/trending`,
  request: z.strictObject({ locale }),
  response: z.object({
    featured: z.exactOptional(z.array(eventWireSchema)),
    events: z.array(eventWireSchema),
    hotTopics: z.exactOptional(z.array(hotTopicWireSchema)),
  }),
  errors: UPSTREAM_ERRORS,
  examples: [
    {
      name: "two layers + hot topics",
      request: {},
      response: {
        featured: [exampleEvent],
        events: [exampleEventFloor],
        hotTopics: [
          { kind: "category", surface: "crypto", volume24hr: "123456.78", eventCount: 12 },
          { kind: "facet", surface: "sports", facet: "nba", volume24hr: "9876.5", eventCount: 3 },
        ],
      },
    },
    { name: "old Worker (layers absent)", request: {}, response: { events: [exampleEventFloor] } },
  ],
});

/** Prediction 搜索 / 排序浏览。`sort` / `status` 非法值服务端静默忽略（落默认档）。 */
export const predictionSearchEndpoint = defineEndpoint({
  method: "GET",
  path: `${PREDICTION_API_BASE}/search`,
  request: z.strictObject({
    q: z.exactOptional(z.string()),
    sort: z.exactOptional(z.string()),
    status: z.exactOptional(z.string()),
    locale,
  }),
  response: z.object({
    events: z.array(searchEventWireSchema),
    total: z.number(),
    hasMore: z.boolean(),
  }),
  errors: UPSTREAM_ERRORS,
  examples: [
    {
      name: "keyword search",
      request: { q: "bitcoin", sort: "trend", status: "active" },
      response: { events: [{ ...exampleEvent, commentCount: 42 }], total: 1, hasMore: false },
    },
    { name: "browse (no query)", request: {}, response: { events: [], total: 0, hasMore: false } },
  ],
});

/** 详情页评论流（ADR-0088）：`id` 是 Gamma 数字 id（不许前导零），页大小是产品常量不是调用方旋钮。 */
export const predictionCommentsEndpoint = defineEndpoint({
  method: "GET",
  path: `${PREDICTION_API_BASE}/comments`,
  request: z.strictObject({
    stream: z.enum(["event", "series"]),
    id: z.string(),
    sort: z.enum(["newest", "oldest", "most-liked"]),
    audience: z.enum(["all", "holders"]),
    offset,
  }),
  response: z.object({
    comments: z.array(commentWireSchema),
    rootCount: z.number(),
    hasMore: z.boolean(),
  }),
  errors: ["invalid id", "invalid offset", ...UPSTREAM_ERRORS],
  examples: [
    {
      name: "most liked, one root + one reply",
      request: { stream: "event", id: "23656", sort: "most-liked", audience: "all" },
      response: {
        comments: [
          { id: "c1", createdAt: "2026-11-19T08:00:00Z", body: "gm", likeCount: 12 },
          {
            id: "c2",
            parentCommentID: "c1",
            createdAt: "2026-11-19T08:01:00Z",
            body: null,
            likeCount: 0,
          },
        ],
        rootCount: 1,
        hasMore: false,
      },
    },
    {
      name: "holders, second page",
      request: { stream: "series", id: "10158", sort: "newest", audience: "holders", offset: "6" },
      response: { comments: [], rootCount: 0, hasMore: false },
    },
  ],
});

/** 其余 registry 面（sports / tech / …）的网格页（ADR-0084 D7）：`key` 不在注册表 = 404 `not found`。 */
export const surfaceEventsEndpoint = defineEndpoint({
  method: "GET",
  path: `${PREDICTION_API_BASE}/:key/events`,
  request: z.strictObject({ key: z.string(), facet: z.exactOptional(z.string()), offset, locale }),
  response: eventsPage,
  errors: ["not found", ...UPSTREAM_ERRORS],
  examples: [
    {
      name: "sports, nba facet",
      request: { key: "sports", facet: "nba", locale: "en" },
      response: { events: [exampleEvent], total: 120, hasMore: true },
    },
    {
      name: "tech first page",
      request: { key: "tech" },
      response: { events: [], total: 0, hasMore: false },
    },
  ],
});

/** 其余 registry 面的侧栏全档计数：刻意不收 facet / offset / locale。 */
export const surfaceCountsEndpoint = defineEndpoint({
  method: "GET",
  path: `${PREDICTION_API_BASE}/:key/counts`,
  request: z.strictObject({ key: z.string() }),
  response: countsBody,
  errors: ["not found", ...UPSTREAM_ERRORS],
  examples: [
    { name: "sports", request: { key: "sports" }, response: { facets: { all: 300, nba: 40 } } },
    { name: "empty", request: { key: "tech" }, response: { facets: {} } },
  ],
});
