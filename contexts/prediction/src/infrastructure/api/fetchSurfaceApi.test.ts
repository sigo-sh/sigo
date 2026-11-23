/**
 * fetchSurfaceApi —— 盯**九个面同一端点形态**这条不变量（ADR-0084 D7/D8；票 10 起 `full-scan` 那条
 * 合并面分支已退役）。stub 全局 fetch 看 URL：网格打 `/<key>/events?facet=`、计数打 `/<key>/counts`
 * （**URL 与 query key 都不带 facet**），两条 query key 不同 ⇒ 切 facet 只重打网格。
 *
 * 🔴 URL 与 query key 是**两处**声明、靠同一条不变量绑在一起（「计数不随 facet 变」必须两处都成立）。
 * 它俩漂开的症状是安静的：key 带了 facet 而 URL 没带 ⇒ 切档白打一发拿回同一份数字（性能退化，没人报错）。
 * 故 key 与 URL 在同一组测试里对照断言。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiConfig } from "@sigla/shared-kernel";

import { PREDICTION_SURFACE_REGISTRY } from "../../domain/calculators/browse/predictionSurfaceRegistry";
import { fetchSurfaceCountsApi, fetchSurfaceEventsApi, surfaceQueryKeys } from "./fetchSurfaceApi";

const EMPTY_SURFACE = { facets: {}, events: [], total: 0, hasMore: false };

/** stub fetch 回空聚合，记录被打的 URL。 */
function stubFetch(): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      urls.push(typeof input === "string" ? input : input.url);
      return Promise.resolve(
        new Response(JSON.stringify(EMPTY_SURFACE), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return urls;
}

// jsdom 里相对 URL 构造 `Request` 直接 `ERR_INVALID_URL`（见 `fetchFacetSurfaceApi.integration.test.ts`
// 文件头）⇒ 注入一个 API origin，让断言看的是**路径与 query**，不是同源解析。
const API_ORIGIN = "https://api.test";

const api = new ApiConfig(API_ORIGIN);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchSurfaceApi —— 端点形态（九个面同一条）", () => {
  it.each(Object.keys(PREDICTION_SURFACE_REGISTRY))(
    "%s：网格打 /events（带 facet）、计数打 /counts（不带任何 query）",
    async (key) => {
      const urls = stubFetch();
      const surfaceKey = key as keyof typeof PREDICTION_SURFACE_REGISTRY;
      await fetchSurfaceEventsApi(api, surfaceKey, { facet: "some-facet" });
      await fetchSurfaceCountsApi(api, surfaceKey);
      expect(urls[0]).toContain(`/api/prediction/v1/${key}/events?facet=some-facet`);
      expect(urls[1]).toContain(`/api/prediction/v1/${key}/counts`);
      expect(urls[1]).not.toContain("?");
    },
  );

  it("🔴 计数连 `facet`/`offset` 都收不进来（类型上就传不进去 ⇒ URL 恒无 query）", async () => {
    const urls = stubFetch();
    // @ts-expect-error -- 计数不随 facet/offset 变，参数上刻意没有它们
    await fetchSurfaceCountsApi(api, "politics", { facet: "trump", offset: 40 });
    expect(urls[0]).not.toContain("facet");
    expect(urls[0]).not.toContain("offset");
  });

  it("网格翻页：offset 进 URL（0 不进 —— 少一组缓存键变体）", async () => {
    const urls = stubFetch();
    await fetchSurfaceEventsApi(api, "politics", { facet: "trump", offset: 20 });
    await fetchSurfaceEventsApi(api, "politics", { facet: "trump", offset: 0 });
    expect(urls[0]).toContain("offset=20");
    expect(urls[1]).not.toContain("offset");
  });
});

describe("surfaceQueryKeys —— 与 URL 形态同步的不变量", () => {
  it.each(Object.keys(PREDICTION_SURFACE_REGISTRY))(
    "%s：两把 key 不同，且 counts 那把无 facet 维",
    (key) => {
      const surfaceKey = key as keyof typeof PREDICTION_SURFACE_REGISTRY;
      const withFacet = surfaceQueryKeys(surfaceKey, "some-facet");
      const withoutFacet = surfaceQueryKeys(surfaceKey, undefined);

      expect(withFacet.events).not.toEqual(withFacet.counts);
      // 切 facet 时计数那把 key 不变 —— 拆端点的收益就是这一条。
      expect(withFacet.counts).toEqual(withoutFacet.counts);
      expect(withFacet.events).not.toEqual(withoutFacet.events);
    },
  );
});
