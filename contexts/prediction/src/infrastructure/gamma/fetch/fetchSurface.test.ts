/**
 * fetchSurface（**全部 9 个 registry 面**，ADR-0084 D7/D8）—— stub 全局 fetch 黑盒断言 crux：
 * **网格一发直查**（`/events/pagination` 同时拿行与全库 total）+ **`Live` 档独立 `live=true` 候选集 + 本地
 * `isLiveGame`**（仅 sports/esports）+ **侧栏计数走服务端 `totalResults`** + **禁用被静默吞的 `ended` /
 * 过错字段的 `start_date_max`**。
 *
 * 🔴 **两种面形态的 tag 条件差别是本文件最该盯的东西**（票 10）：union 面子档裸 `tag_slug`（AND 恒真
 * no-op）、root-universe 面子档必须 `tag_slug` × `tag_id=<父>` **两路 AND**（污染实测 1.01×–2.80×）。
 * 少了 AND 段不会报错，只会把别的垂类的事件算进来 ⇒ 只能靠断言 URL 形状拦。
 *
 * 三个上游端点形状不同（裸数组 / `{data,pagination}` / `{events,next_cursor}`），故 stub 按 path 分派。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  PREDICTION_SURFACE_REGISTRY,
  surfaceFacetSlugs,
  surfaceRootTags,
  type SurfaceKey,
} from "../../../domain/calculators/browse/predictionSurfaceRegistry";
import type { GammaEventDto } from "../map/gammaDto";
import { surfaceRootTagIds, surfaceTagIdList } from "../tags/surfaceTagIds";
import { fetchSurfaceCounts, fetchSurfaceEvents } from "./fetchSurface";

const NOW = new Date("2026-07-26T06:20:00Z");

/** 造一个 game event DTO（moneyline 两队 + live 三字段）。 */
function gameDto(
  id: string,
  tags: string[],
  volume24hr: number,
  live?: { live: boolean; ended: boolean; startTime: string | null; endDate: string | null },
): GammaEventDto {
  return {
    id,
    slug: `slug-${id}`,
    title: `Game ${id}`,
    volume24hr,
    tags: tags.map((slug) => ({ id: `t-${slug}`, slug, label: slug })),
    markets: [
      {
        id: `${id}-m`,
        conditionId: `${id}-c`,
        groupItemTitle: null,
        outcomes: '["Home", "Away"]',
        clobTokenIds: `["${id}-h", "${id}-a"]`,
        outcomePrices: '["0.5", "0.5"]',
      },
    ],
    ...(live !== undefined
      ? {
          live: live.live,
          ended: live.ended,
          startTime: live.startTime,
          endDate: live.endDate,
        }
      : {}),
  };
}

/** 进行中的比赛（开赛在过去、结束在未来）。 */
const LIVE_GAME = gameDto("live-mlb", ["mlb"], 5_000, {
  live: true,
  ended: false,
  startTime: "2026-07-26T05:10:00Z",
  endDate: "2026-07-26T09:00:00Z",
});
/** 🔴 `live=true` 但 `endDate` 早于 `startTime` 的错标盘（实测两面各有；`isLiveGame` 必须剔掉）。 */
const ZOMBIE_GAME = gameDto("zombie-mlb", ["mlb"], 4_000, {
  live: true,
  ended: false,
  startTime: "2026-08-20T18:10:00Z",
  endDate: "2026-06-18T23:40:00Z",
});
/** 成交量榜首的普通盘（非 live）。 */
const TOP_GAME = gameDto("top-mlb", ["mlb"], 99_000);

interface GammaStub {
  /** 每个上游请求的 URL（按发出顺序）。 */
  readonly urls: string[];
  /** `/events/pagination` 每次回的 `totalResults`（按 tag_slug / union 取；缺省 0）。 */
  readonly totals: Record<string, number>;
}

/**
 * fake gamma：`/events/pagination` 回 `{data, pagination}`（行来自 `rows`，总数来自 `totals`）、
 * `/events/keyset` 回 `{events, next_cursor: null}`（行来自 `liveRows`）、`/events` 回裸数组。
 */
function stubGamma(input: {
  rows?: readonly GammaEventDto[];
  liveRows?: readonly GammaEventDto[];
  totals?: Record<string, number>;
}): GammaStub {
  const stub: GammaStub = { urls: [], totals: input.totals ?? {} };
  vi.stubGlobal(
    "fetch",
    vi.fn((request: Request | string) => {
      const url = typeof request === "string" ? request : request.url;
      stub.urls.push(url);
      const parsed = new URL(url);
      const body = parsed.pathname.endsWith("/events/keyset")
        ? JSON.stringify({ events: input.liveRows ?? [], next_cursor: null })
        : parsed.pathname.endsWith("/events/pagination")
          ? JSON.stringify({
              data: input.rows ?? [],
              pagination: {
                totalResults: stub.totals[parsed.searchParams.get("tag_slug") ?? "all"] ?? 0,
              },
            })
          : JSON.stringify(input.rows ?? []);
      return Promise.resolve(
        new Response(body, { status: 200, headers: { "content-type": "application/json" } }),
      );
    }),
  );
  return stub;
}

/** 某端点被打的 URL（按 path 后缀过滤）。 */
function urlsFor(stub: GammaStub, suffix: string): URL[] {
  return stub.urls.map((u) => new URL(u)).filter((u) => u.pathname.endsWith(suffix));
}

afterEach(() => vi.unstubAllGlobals());

const ALL_SURFACES = Object.keys(PREDICTION_SURFACE_REGISTRY) as readonly SurfaceKey[];

describe("surfaceTagIds —— id 表与 registry 名册对齐", () => {
  it.each(ALL_SURFACES)("%s：tag id 表的 slug 集 === registry 该面 root tag 名册", (key) => {
    expect(new Set(Object.keys(surfaceRootTagIds(key)))).toEqual(new Set(surfaceRootTags(key)));
  });

  it("🔴 九个面一个不少（`full-scan` 退役后没有面能不带 id 表）", () => {
    expect(ALL_SURFACES).toHaveLength(9);
  });
});

describe("fetchSurfaceEvents —— 网格一发直查（crux）", () => {
  it("facet=all：一发 `/events/pagination` + union `tag_id` OR，`total` 取上游全库真值而非取回行数", async () => {
    const stub = stubGamma({ rows: [TOP_GAME], totals: { all: 1094 } });
    const page = await fetchSurfaceEvents("sports", { now: NOW });

    expect(stub.urls).toHaveLength(1);
    const [query] = urlsFor(stub, "/events/pagination");
    expect(query?.searchParams.getAll("tag_id").map(Number)).toEqual(surfaceTagIdList("sports"));
    expect(query?.searchParams.get("closed")).toBe("false");
    expect(query?.searchParams.get("order")).toBe("volume24hr");
    expect(query?.searchParams.get("tag_slug")).toBeNull();
    expect(query?.searchParams.get("live")).toBeNull();
    // 🔴 取回 1 行、全库 1094 —— total 不是「取回了多少」。
    expect(page.events.map((e) => e.id)).toEqual(["top-mlb"]);
    expect(page.total).toBe(1094);
    expect(page.hasMore).toBe(true);
  });

  it("facet=mlb：裸 `tag_slug` 直查（union 面 AND 是恒真 no-op，不带 tag_id）", async () => {
    const stub = stubGamma({ rows: [TOP_GAME], totals: { mlb: 163 } });
    const page = await fetchSurfaceEvents("sports", { facet: "mlb", now: NOW });

    const [query] = urlsFor(stub, "/events/pagination");
    expect(query?.searchParams.get("tag_slug")).toBe("mlb");
    expect(query?.searchParams.getAll("tag_id")).toEqual([]);
    expect(page.total).toBe(163);
  });

  it("facet=live：一发 `live=true` keyset 候选集，本地 `isLiveGame` 剔错标盘（比集合，不比计数）", async () => {
    const stub = stubGamma({ liveRows: [LIVE_GAME, ZOMBIE_GAME] });
    const page = await fetchSurfaceEvents("sports", { facet: "live", now: NOW });

    expect(stub.urls).toHaveLength(1);
    const [query] = urlsFor(stub, "/events/keyset");
    expect(query?.searchParams.get("live")).toBe("true");
    expect(query?.searchParams.getAll("tag_id").map(Number)).toEqual(surfaceTagIdList("sports"));
    // 候选集 2 行 → 真 live 1 行（`endDate` 早于 `startTime` 的那条是脏数据，不是保守冗余）。
    expect(page.events.map((e) => e.id)).toEqual(["live-mlb"]);
    expect(page.total).toBe(1);
    expect(page.hasMore).toBe(false);
  });

  it("🔴 翻过窄查询取数行数 → 空页且 `hasMore: false`（别让调用方永远拿空页却被告知还有）", async () => {
    stubGamma({ rows: [TOP_GAME], totals: { mlb: 163 } });
    const page = await fetchSurfaceEvents("sports", { facet: "mlb", offset: 100, now: NOW });
    expect(page.events).toEqual([]);
    expect(page.total).toBe(163); // 全库真值不变（它说的是「库里有多少」）
    expect(page.hasMore).toBe(false); // 但我们发不出下一页了
  });

  it("esports 走同一台机器（证明按 key 参数化、非 sports 硬编码）", async () => {
    const stub = stubGamma({ rows: [], totals: { all: 629 } });
    const page = await fetchSurfaceEvents("esports", { now: NOW });
    const [query] = urlsFor(stub, "/events/pagination");
    expect(query?.searchParams.getAll("tag_id").map(Number)).toEqual(surfaceTagIdList("esports"));
    expect(page.total).toBe(629);
  });

  it("🔴 全程不发 `ended` / `start_date_max`（前者上游不存在被静默吞、后者过的是 startDate）", async () => {
    const stub = stubGamma({ rows: [], liveRows: [], totals: {} });
    await fetchSurfaceEvents("sports", { facet: "live", now: NOW });
    await fetchSurfaceCounts("sports", { now: NOW });
    for (const url of stub.urls) {
      expect(url).not.toContain("ended=");
      expect(url).not.toContain("start_date_max=");
    }
  });
});

describe("fetchSurfaceCounts —— 服务端裸 totalResults + Live 本地算", () => {
  it("每档一发裸 `tag_slug` 计数 + All 一发 union OR + Live 一发候选集（本地过谓词）", async () => {
    const totals: Record<string, number> = { all: 1094, mlb: 163, nfl: 166 };
    const stub = stubGamma({ liveRows: [LIVE_GAME, ZOMBIE_GAME], totals });
    const { facets } = await fetchSurfaceCounts("sports", { now: NOW });

    const counts = urlsFor(stub, "/events/pagination");
    const keyset = urlsFor(stub, "/events/keyset");
    // 14 个联赛档 + All，各一发 `limit=1`；候选集一发。
    expect(counts).toHaveLength(surfaceFacetSlugs("sports").length + 1);
    expect(keyset).toHaveLength(1);
    expect(new Set(counts.map((u) => u.searchParams.get("tag_slug")))).toEqual(
      new Set([null, ...surfaceFacetSlugs("sports")]),
    );
    for (const url of counts) expect(url.searchParams.get("limit")).toBe("1");

    expect(facets["all"]).toBe(1094);
    expect(facets["mlb"]).toBe(163);
    expect(facets["nfl"]).toBe(166);
    // Live 档：候选集 2 行里只有 1 行过 `isLiveGame`。
    expect(facets["live"]).toBe(1);
  });

  it("计数与 facet 无关（这正是拆端点的收益）：任何 URL 都不带 facet 参", async () => {
    const stub = stubGamma({ liveRows: [], totals: { all: 1094 } });
    await fetchSurfaceCounts("sports", { now: NOW });
    for (const url of stub.urls) expect(url).not.toContain("facet=");
  });

  it("任一计数发失败 → 整体 reject（部分成功的计数看起来像真值，更糟）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("network down"))),
    );
    await expect(fetchSurfaceCounts("sports", { now: NOW })).rejects.toThrow();
  });
});

/**
 * union 三面（tech/culture/iran，ADR-0084 **D8** 票 09）——与 sports/esports 共用同一台机器，差别只有一处：
 * **没有 `Live` 谓词档** ⇒ 计数无右项、连那条 `live=true` 候选集都不发。
 */
describe("fetchSurface —— union 三面（tech/culture/iran，无 Live 档）", () => {
  /** 造一个 tech 面事件（tags + volume24hr）。 */
  const techDto = (id: string, tags: string[], volume24hr: number): GammaEventDto =>
    gameDto(id, tags, volume24hr);

  it("网格 facet=all：一发 `/events/pagination` + 该面 union `tag_id` OR，`total` = 上游全库真值", async () => {
    const stub = stubGamma({ rows: [techDto("gpt6", ["ai"], 300)], totals: { all: 313 } });
    const page = await fetchSurfaceEvents("tech", { now: NOW });

    expect(stub.urls).toHaveLength(1);
    const [query] = urlsFor(stub, "/events/pagination");
    expect(query?.searchParams.getAll("tag_id").map(Number)).toEqual(surfaceTagIdList("tech"));
    expect(query?.searchParams.get("tag_slug")).toBeNull();
    expect(page.events.map((e) => e.id)).toEqual(["gpt6"]);
    expect(page.total).toBe(313);
  });

  it("网格 facet=ai：裸 `tag_slug` 直查，**不带 `tag_id` AND**（union 面 AND 是恒真 no-op）", async () => {
    const stub = stubGamma({ rows: [techDto("gpt6", ["ai"], 300)], totals: { ai: 158 } });
    const page = await fetchSurfaceEvents("tech", { facet: "ai", now: NOW });

    const [query] = urlsFor(stub, "/events/pagination");
    expect(query?.searchParams.get("tag_slug")).toBe("ai");
    expect(query?.searchParams.getAll("tag_id")).toEqual([]);
    expect(page.total).toBe(158);
  });

  it("🔴 计数：每档一发裸 `totalResults` + All 一发 OR，**零 keyset 请求、无 `live` 档键**", async () => {
    const stub = stubGamma({ totals: { all: 313, ai: 158, science: 54 } });
    const { facets } = await fetchSurfaceCounts("tech", { now: NOW });

    const counts = urlsFor(stub, "/events/pagination");
    expect(counts).toHaveLength(surfaceFacetSlugs("tech").length + 1); // 12 档 + All
    expect(urlsFor(stub, "/events/keyset")).toHaveLength(0); // 无 Live 档 ⇒ 不取工作集
    for (const url of counts) expect(url.searchParams.get("limit")).toBe("1");
    expect(facets["all"]).toBe(313);
    expect(facets["ai"]).toBe(158);
    expect(facets["science"]).toBe(54);
    expect(facets["tiktok"]).toBe(0); // 空档诚实回 0（上游 stub 未给 ⇒ 0）
    expect(facets).not.toHaveProperty("live");
  });

  it("🔴 `?facet=live` 在无 Live 档的面上只是普通 slug：仍走 tag 直查，不发 `live=true` 候选集", async () => {
    const stub = stubGamma({ rows: [], liveRows: [LIVE_GAME], totals: {} });
    await fetchSurfaceEvents("tech", { facet: "live", now: NOW });
    expect(urlsFor(stub, "/events/keyset")).toHaveLength(0);
    const [query] = urlsFor(stub, "/events/pagination");
    expect(query?.searchParams.get("tag_slug")).toBe("live");
    expect(query?.searchParams.get("live")).toBeNull();
  });

  it("culture / iran 走同一台机器（证明按 key 参数化，非 tech 硬编码）", async () => {
    for (const key of ["culture", "iran"] as const) {
      const stub = stubGamma({ rows: [], totals: { all: 264 } });
      const page = await fetchSurfaceEvents(key, { now: NOW });
      const [query] = urlsFor(stub, "/events/pagination");
      expect(query?.searchParams.getAll("tag_id").map(Number)).toEqual(surfaceTagIdList(key));
      expect(page.total).toBe(264);
      vi.unstubAllGlobals();
    }
  });

  it("🔴 全程不发 `active` / `end_date_min` / `exclude_tag_id`（口径逐字沿用已退役的 full-scan：裸 closed=false）", async () => {
    const stub = stubGamma({ rows: [], totals: {} });
    await fetchSurfaceEvents("tech", { facet: "ai", now: NOW });
    await fetchSurfaceCounts("tech", { now: NOW });
    expect(stub.urls.length).toBeGreaterThan(0);
    for (const url of stub.urls) {
      expect(url).not.toContain("active=");
      expect(url).not.toContain("end_date_min=");
      expect(url).not.toContain("exclude_tag_id=");
      expect(url).toContain("closed=false");
    }
  });
});

/**
 * root-universe 四面（politics/finance/economics/geopolitics，ADR-0084 **D8** 票 10）——与 union 各面
 * 共用同一台机器，**唯一差别是 tag 条件多一路 `tag_id=<父>` AND**。这一路少了不会报错、只会把别的
 * 垂类的事件算进来（实测 `finance/weekly` 98→35、`politics/china` 42→20）⇒ 断言必须盯 URL 形状本身。
 */
describe("fetchSurface —— root-universe 四面（子档两路 AND）", () => {
  /** politics 父宇宙里的一条（挂父 + 子档 tag）。 */
  const polDto = (id: string, tags: string[], volume24hr: number): GammaEventDto =>
    gameDto(id, tags, volume24hr);

  it("网格 facet=all：一发 `/events/pagination` + `tag_id=<父 id>`，**不带 `tag_slug=<父>`**（D8 判据 3）", async () => {
    const stub = stubGamma({
      rows: [polDto("t1", ["politics", "trump"], 900)],
      totals: { all: 1498 },
    });
    const page = await fetchSurfaceEvents("politics", { now: NOW });

    expect(stub.urls).toHaveLength(1);
    const [query] = urlsFor(stub, "/events/pagination");
    expect(query?.searchParams.getAll("tag_id").map(Number)).toEqual(surfaceTagIdList("politics"));
    expect(query?.searchParams.get("tag_slug")).toBeNull();
    expect(query?.searchParams.get("order")).toBe("volume24hr");
    expect(page.events.map((e) => e.id)).toEqual(["t1"]);
    expect(page.total).toBe(1498);
  });

  it("🔴 网格 facet=china：`tag_slug=china` **AND** `tag_id=<父 id>`（AND 段不可省 —— 裸查会串入别的垂类）", async () => {
    const stub = stubGamma({ rows: [], totals: { china: 20 } });
    const page = await fetchSurfaceEvents("politics", { facet: "china", now: NOW });

    const [query] = urlsFor(stub, "/events/pagination");
    expect(query?.searchParams.get("tag_slug")).toBe("china");
    expect(query?.searchParams.getAll("tag_id").map(Number)).toEqual(surfaceTagIdList("politics"));
    expect(page.total).toBe(20);
  });

  it("🔴 economics 用的是父 gamma tag `economy` 的 id，不是 registry key（key ≠ parent 那个老坑）", () => {
    expect(Object.keys(surfaceRootTagIds("economics"))).toEqual(["economy"]);
    expect(surfaceTagIdList("economics")).toEqual([100328]);
  });

  it("🔴 计数：每个子档都带 `tag_id=<父>` AND，`All` 只带 `tag_id`；零 keyset、无 `live` 档键", async () => {
    const stub = stubGamma({ totals: { all: 379, oil: 33, ukraine: 41 } });
    const { facets } = await fetchSurfaceCounts("geopolitics", { now: NOW });

    const counts = urlsFor(stub, "/events/pagination");
    expect(counts).toHaveLength(surfaceFacetSlugs("geopolitics").length + 1); // 16 档 + All
    expect(urlsFor(stub, "/events/keyset")).toHaveLength(0); // 无 Live 档 ⇒ 不取工作集
    for (const url of counts) {
      expect(url.searchParams.get("limit")).toBe("1");
      // 🔴 每一发都带父 id —— 少一发就是那一档被跨垂类污染。
      expect(url.searchParams.getAll("tag_id").map(Number)).toEqual(
        surfaceTagIdList("geopolitics"),
      );
    }
    expect(new Set(counts.map((u) => u.searchParams.get("tag_slug")))).toEqual(
      new Set([null, ...surfaceFacetSlugs("geopolitics")]),
    );
    expect(facets["all"]).toBe(379);
    expect(facets["oil"]).toBe(33);
    expect(facets["ukraine"]).toBe(41);
    expect(facets).not.toHaveProperty("live");
    expect(facets).not.toHaveProperty("geopolitics"); // 父 tag 不是子档键
  });

  it("🔴 全程不碰已退役的 `/events` offset 翻页（`full-scan` 的 15 发父宇宙拉取正是 503 的成因）", async () => {
    const stub = stubGamma({ rows: [], totals: {} });
    await fetchSurfaceEvents("finance", { now: NOW });
    await fetchSurfaceCounts("finance", { now: NOW });
    expect(stub.urls.length).toBeGreaterThan(0);
    for (const url of stub.urls) {
      expect(new URL(url).pathname).not.toMatch(/\/events$/);
      expect(url).not.toContain("offset=");
    }
  });

  it("🔴 同一 tag 在两个面上的查询形状本就不同（`oil`：iran 裸查 / geopolitics 带父 AND）", async () => {
    const stubIran = stubGamma({ rows: [], totals: { oil: 62 } });
    await fetchSurfaceEvents("iran", { facet: "oil", now: NOW });
    expect(urlsFor(stubIran, "/events/pagination")[0]?.searchParams.getAll("tag_id")).toEqual([]);
    vi.unstubAllGlobals();

    const stubGeo = stubGamma({ rows: [], totals: { oil: 33 } });
    await fetchSurfaceEvents("geopolitics", { facet: "oil", now: NOW });
    expect(
      urlsFor(stubGeo, "/events/pagination")[0]?.searchParams.getAll("tag_id").map(Number),
    ).toEqual(surfaceTagIdList("geopolitics"));
  });
});
