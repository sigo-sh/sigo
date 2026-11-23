/**
 * fetchTrendingApi —— Trending 改打自家 BFF（ADR-0085 D3）。
 *
 * 盯两条：① 打的是 `/api/prediction/v1/trending`、**不带任何 query 参**（口径整条在服务端，且这正是
 * 「全站共享同一个缓存键」的前提——多一个参就多一维）；② 线格式经 `mapGammaEvent` 复原成领域态、
 * **保序**（`order=volume24hr` 的序就是网格的序）。
 */
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiConfig } from "@sigla/shared-kernel";

import { fetchTrendingApi } from "./fetchTrendingApi";

// jsdom 里相对 URL 构造 `Request` 直接 `ERR_INVALID_URL` ⇒ 注入 API origin，断言看路径与 query。
const API_ORIGIN = "https://api.test";

/** stub fetch 回给定响应体，记录被打的 URL。 */
function stubFetch(body: unknown): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      urls.push(typeof input === "string" ? input : input.url);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return urls;
}

/** 浏览线格式的一条 event（只带 mapper 实读字段）。 */
function wireEvent(id: string, volume24hr: number): Record<string, unknown> {
  return {
    id,
    slug: `slug-${id}`,
    title: `Event ${id}`,
    volume24hr,
    tags: [{ slug: "politics" }],
    markets: [
      {
        id: `${id}-m`,
        conditionId: `${id}-cond`,
        outcomes: '["Yes", "No"]',
        clobTokenIds: `["${id}-y", "${id}-n"]`,
        outcomePrices: '["0.61", "0.39"]',
        closed: false,
        active: true,
      },
    ],
  };
}

const api = new ApiConfig(API_ORIGIN);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchTrendingApi", () => {
  it("打 /api/prediction/v1/trending，且不带任何 query 参（一个参 = 一维缓存键）", async () => {
    const urls = stubFetch({ events: [] });
    await fetchTrendingApi(api);

    expect(urls).toHaveLength(1);
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe("/api/prediction/v1/trending");
    expect(url.search).toBe("");
  });

  it("线格式复原成领域 PredictionEvent 且保序", async () => {
    stubFetch({ events: [wireEvent("a", 900), wireEvent("b", 800)], hotTopics: [] });
    const { events } = await fetchTrendingApi(api);

    expect(events.map((e) => e.id)).toEqual(["a", "b"]);
    expect(events[0]!.kind).toBe("binary");
    expect(events[0]!.markets[0]!.tokens.map((t) => t.label)).toEqual(["Yes", "No"]);
  });

  it("`hotTopics` 的金额一进域立刻是 BigNumber（线上是 string，金融算术硬规则）", async () => {
    stubFetch({
      events: [],
      hotTopics: [{ kind: "category", surface: "politics", volume24hr: "12500000", eventCount: 3 }],
    });
    const { hotTopics } = await fetchTrendingApi(api);

    expect(hotTopics).toHaveLength(1);
    expect(hotTopics[0]!.surface).toBe("politics");
    expect(hotTopics[0]!.volume24hr.toFixed()).toBe("12500000");
    expect(BigNumber.isBigNumber(hotTopics[0]!.volume24hr)).toBe(true);
    expect(hotTopics[0]!.eventCount).toBe(3);
  });

  it("旧 Worker 不下发 `hotTopics`（分别部署的偏斜窗口）⇒ 空数组，不炸", async () => {
    stubFetch({ events: [] });
    await expect(fetchTrendingApi(api)).resolves.toMatchObject({ hotTopics: [] });
  });

  it("`featured` 层复原成领域态且保序（官方运营手排的序就是网格前段的序）", async () => {
    stubFetch({
      featured: [wireEvent("f1", 10), wireEvent("f2", 5)],
      events: [wireEvent("v1", 900)],
      hotTopics: [],
    });
    const { featured, events } = await fetchTrendingApi(api);

    expect(featured.map((e) => e.id)).toEqual(["f1", "f2"]);
    expect(events.map((e) => e.id)).toEqual(["v1"]);
  });

  it("旧 Worker 不下发 `featured`（同一个偏斜窗口，ADR-0087 D8/后果段）⇒ 空数组，不炸", async () => {
    stubFetch({ events: [wireEvent("v1", 900)] });
    const surface = await fetchTrendingApi(api);

    expect(surface.featured).toEqual([]);
    // 成交量层照常复原 ⇒ 头条从它里面挑 = 今天的行为（降级但不崩）。
    expect(surface.events.map((e) => e.id)).toEqual(["v1"]);
  });
});
