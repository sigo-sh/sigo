/**
 * fetchWeatherSurfaceFullSet —— weather BFF 全量读聚合（票 15）。stub 全局 fetch（ky 底层）
 * 黑盒断言本 feature 的 crux：**一发 `tag_id` OR 并集查询 + keyset 游标翻到底 + 按 event id 去重**
 * （旧形态是 6 个 `tag_slug` 各自 offset 翻页，其中两个 tag 在 Gamma 根本不存在）+ 分桶计数（全档本地算）
 * + 自洽性（侧栏计数 === 该档网格 total）+ 翻页 + 上游失败传播。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { GammaEventDto } from "../map/gammaDto";
import { mapGammaEvent } from "../map/mapGammaEvent";
import { WEATHER_ROOT_TAG_IDS } from "../tags/weatherTagIds";
import { fetchWeatherSurfaceFullSet } from "./fetchWeatherSurface";

/** 造一个 weather event DTO（Yes/No 单 market + tags + volume24hr）。 */
function evDto(
  id: string,
  tags: string[],
  volume24hr: number,
  title = `Event ${id}`,
): GammaEventDto {
  return {
    id,
    slug: `slug-${id}`,
    title,
    image: `https://img/${id}.png`,
    endDate: "2027-01-01T00:00:00Z",
    volume: volume24hr * 4,
    volume24hr,
    liquidity: 100,
    negRisk: false,
    tags: tags.map((slug) => ({ id: `t-${slug}`, slug, label: slug })),
    markets: [
      {
        id: `${id}-m`,
        conditionId: `${id}-c`,
        groupItemTitle: null,
        outcomes: '["Yes", "No"]',
        clobTokenIds: `["${id}-y", "${id}-n"]`,
        outcomePrices: '["0.5", "0.5"]',
      },
    ],
  };
}

const PAGE_1: GammaEventDto[] = [
  evDto("h1", ["weather", "highest-temperature"], 300),
  evDto("l1", ["weather", "lowest-temperature"], 200),
  evDto("p1", ["weather", "precipitation"], 150),
  evDto("g-seaice", ["weather", "sea-ice"], 90),
];
const PAGE_2: GammaEventDto[] = [
  evDto("g-climate", ["climate", "climate-science"], 80),
  evDto("pan1", ["pandemics"], 60),
  // 🔴 跨页撞 id：同一 g-seaice 挂多个 union tag，第二页又回来一次（并集去重须只计一次）。
  evDto("g-seaice", ["climate", "sea-ice", "weather"], 90),
  // 纯标题档（服务端 tag 查询算不出来的那半）：无 volcano tag，只标题命中。
  evDto("v1", ["weather"], 40, "Which volcano erupts in 2026?"),
];

/**
 * fake gamma：`/events/keyset` **游标两页**（第一页回 `next_cursor`，第二页回 null 到底）。
 * 断言用的 URL 记录一并回给调用方。
 */
function stubKeysetGamma(): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      urls.push(url);
      const cursor = new URL(url).searchParams.get("after_cursor");
      const body =
        cursor === null
          ? JSON.stringify({ events: PAGE_1, next_cursor: "cur-2" })
          : JSON.stringify({ events: PAGE_2, next_cursor: null });
      return Promise.resolve(
        new Response(body, { status: 200, headers: { "content-type": "application/json" } }),
      );
    }),
  );
  return urls;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchWeatherSurfaceFullSet —— 全量出口（票 15）", () => {
  it("上游查询形状与旧出口逐字相同（一发 `tag_id` OR + keyset 两页，零 `tag_slug`、零计数请求）", async () => {
    const urls = stubKeysetGamma();
    await fetchWeatherSurfaceFullSet();

    expect(urls).toHaveLength(2);
    expect(new Set(urls.map((u) => new URL(u).pathname))).toEqual(new Set(["/events/keyset"]));
    const q = new URL(urls[0]!).searchParams;
    expect(q.getAll("tag_id")).toEqual(Object.values(WEATHER_ROOT_TAG_IDS).map(String));
    expect(q.getAll("tag_slug")).toEqual([]);
    expect(new URL(urls[1]!).searchParams.get("after_cursor")).toBe("cur-2");
  });

  it("回整份工作集：`events.length === total ===` 并集去重条数（7，不是两页相加的 8）", async () => {
    stubKeysetGamma();
    const { events, total } = await fetchWeatherSurfaceFullSet();
    expect(total).toBe(7);
    expect(events).toHaveLength(7);
    expect(new Set(events.map((e) => e.id))).toEqual(
      new Set(["h1", "l1", "p1", "g-seaice", "g-climate", "pan1", "v1"]),
    );
  });

  it("🔴 反向断言：**不带** `facets`/`hasMore`（计数归调用方本地算；只断言「有 events/total」分不出顺手多带）", async () => {
    stubKeysetGamma();
    const full = await fetchWeatherSurfaceFullSet();
    expect(Object.keys(full).sort()).toEqual(["events", "total"]);
  });

  it("线格式与旧出口同一套（`markets` 段照样过票 11 的裁剪，客户端可直接 `mapGammaEvent` 复原）", async () => {
    stubKeysetGamma();
    const { events } = await fetchWeatherSurfaceFullSet();
    const seaIce = events.find((e) => e.id === "g-seaice")!;
    expect(seaIce.slug).toBe("slug-g-seaice");
    expect(seaIce.markets?.[0]?.clobTokenIds).toBe('["g-seaice-y", "g-seaice-n"]');
    expect(mapGammaEvent(seaIce)).not.toBeNull();
  });
});

describe("fetchWeatherSurfaceFullSet —— 上游失败传播", () => {
  it("并集查询失败 → 整体 reject（不吞成部分结果）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("network down"))),
    );
    await expect(fetchWeatherSurfaceFullSet()).rejects.toThrow();
  });
});
