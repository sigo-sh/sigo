// @vitest-environment node
/**
 * `/api/prediction/v1/*` 读聚合面 —— 盯守卫 / 缓存头 / 上游参数（聚合投影本身在 contexts/prediction 有单测）。
 *
 * 四条路由三种形态：crypto（bespoke，带 `type` 第二维 + 注入时钟）、weather（bespoke，6-tag 并集）、
 * `<key>`（registry 统一面 + 拆开的 `<key>/events`、`<key>/counts`）。全部经 `app.request()` 打整个 app。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { createServerApp } from "../../app";
import { emptyGammaResponse } from "./gammaStub";

const ORIGIN = "https://sigla.pro";
const NOW = 1_752_800_000_000;

/** 时钟注入的 app（可变 `nowMs`，供限流窗口断言）。 */
function appAt(nowMs: number): {
  app: ReturnType<typeof createServerApp>;
  setNow(ms: number): void;
} {
  let now = nowMs;
  return { app: createServerApp({ now: () => now }), setNow: (ms) => (now = ms) };
}

/** stub gamma fetch 回空事件（各 surface 的上游；形状按端点分派，见 `gammaStub`）。 */
function stubGammaEmpty(): void {
  vi.stubGlobal("fetch", vi.fn(emptyGammaResponse));
}

/** 记录上游被打的 URL（断言参数归一 / tag 并集）。 */
function stubGammaRecording(): string[] {
  const seen: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      seen.push(typeof input === "string" ? input : input.url);
      return emptyGammaResponse(input);
    }),
  );
  return seen;
}

interface SearchStub {
  readonly publicSearch?: readonly Record<string, unknown>[];
  readonly keyset?: readonly Record<string, unknown>[];
}

/** 搜索两条上游形状各自回包，避免把 `/public-search` 当成 keyset 测。 */
function stubGammaSearch(stub: SearchStub = {}): string[] {
  const seen: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      seen.push(url);
      const pathname = new URL(url).pathname;
      if (pathname === "/public-search") {
        const events = stub.publicSearch ?? [];
        return Promise.resolve(
          new Response(
            JSON.stringify({
              events,
              pagination: { hasMore: false, totalResults: events.length },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (pathname === "/events/keyset") {
        return Promise.resolve(
          new Response(JSON.stringify({ events: stub.keyset ?? [], next_cursor: null }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      return emptyGammaResponse(input);
    }),
  );
  return seen;
}

/** keyset 的一页（`next_cursor` 省略 = 到底）。 */
interface KeysetPage {
  readonly events: readonly Record<string, unknown>[];
  readonly next_cursor?: string | null;
}

/** Trending 的两发上游各自回什么（`"error"` = 那一发挂掉，两条降级路径分别测）。 */
interface TrendingStub {
  /** 精选层（`order=featuredOrder`）——单页，无翻页。 */
  readonly featured?: readonly Record<string, unknown>[] | "error";
  /** 成交量层（`order=volume24hr`）——按调用序逐页；页用完后一直回最后一页（= 上游永远还有下一页）。 */
  readonly volume?: readonly KeysetPage[] | "error";
}

/**
 * stub gamma `/events/keyset` —— **按 `order=` 分派两发**（ADR-0087 D1：精选层 + 成交量层）。
 *
 * 🔴 不按 order 分派、两发回同一批事件的话，去重会把成交量层整个吃掉 ⇒ 大批用例变成在测一个
 * 现实中不存在的形态。缺省两层都回空。
 */
function stubGammaTrending(stub: TrendingStub = {}): string[] {
  const seen: string[] = [];
  let volumeCall = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      seen.push(url);
      let page: KeysetPage = { events: [] };
      const isFeatured = new URL(url).searchParams.get("order") === "featuredOrder";
      if (isFeatured) {
        if (stub.featured === "error") return Promise.reject(new Error("upstream down"));
        page = { events: stub.featured ?? [] };
      } else {
        if (stub.volume === "error") return Promise.reject(new Error("upstream down"));
        if (stub.volume !== undefined && stub.volume.length > 0) {
          page = stub.volume[Math.min(volumeCall, stub.volume.length - 1)]!;
          volumeCall += 1;
        }
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({ events: page.events, next_cursor: page.next_cursor ?? null }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    }),
  );
  return seen;
}

/** stub 成交量层回一批事件（精选层回空）。 */
function stubGammaEvents(events: readonly Record<string, unknown>[]): void {
  stubGammaTrending({ volume: [{ events }] });
}

/** stub 成交量层**按调用序逐页回**（滤掉已结束赛事盘后的补足翻页，ADR-0087 D5）。 */
function stubGammaKeysetPages(pages: readonly KeysetPage[]): string[] {
  return stubGammaTrending({ volume: pages });
}

/** 被打的 URL 里属于成交量层 / 精选层的那些（两发并行 ⇒ 到达序不承诺，按 `order=` 分开数）。 */
function volumeCalls(seen: readonly string[]): string[] {
  return seen.filter((u) => new URL(u).searchParams.get("order") === "volume24hr");
}
function featuredCalls(seen: readonly string[]): string[] {
  return seen.filter((u) => new URL(u).searchParams.get("order") === "featuredOrder");
}

/** 一条 Trending 上游事件（只留 Hot topics 派生要读的字段：id/slug/tags/volume24hr）。 */
function trendingEvent(
  id: string,
  tagSlugs: string[],
  volume24hr: number,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    slug: `slug-${id}`,
    title: `Event ${id}`,
    volume24hr,
    tags: tagSlugs.map((slug) => ({ slug })),
    markets: [],
    ...extra,
  };
}

/** n 条同形态事件（补足翻页那几条用例只关心条数与 `ended`）。 */
function trendingEvents(
  prefix: string,
  count: number,
  extra: Record<string, unknown> = {},
): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, i) => trendingEvent(`${prefix}${i}`, [], 1, extra));
}

/** 造 surface 请求（`origin: null` 模拟 RN native fetch / curl 这类不发 Origin 的调用方）。 */
function surfaceReq(
  path: string,
  init?: {
    origin?: string | null;
    method?: string;
    query?: string;
    ip?: string;
  },
): Request {
  const headers = new Headers();
  if (init?.origin !== null) headers.set("Origin", init?.origin ?? ORIGIN);
  headers.set("CF-Connecting-IP", init?.ip ?? "2.3.4.5");
  return new Request(`${ORIGIN}/api/prediction/v1/${path}${init?.query ?? ""}`, {
    method: init?.method ?? "GET",
    headers,
  });
}

function get(request: Request): Promise<Response> {
  return Promise.resolve(appAt(NOW).app.request(request, undefined, {}));
}

interface SurfaceBody {
  facets: Record<string, number>;
  events: unknown[];
  total: number;
  hotTopics?: unknown[];
  hasMore: boolean;
}

/** 空聚合下的返回体形状断言（各端点返回体不同：合并体 / 只有网格 / 只有计数）。 */
function expectEmptySurfaceBody(body: Partial<SurfaceBody>): void {
  expect(body.facets?.["all"]).toBe(0);
  expect(body.events).toEqual([]);
  expect(body.hasMore).toBe(false);
}

/**
 * 各面共享同一套守卫 / 空聚合形状契约（中间件一次声明 ⇒ 断言也一次声明）。
 * `maxAge` 是各面按 cadence 定的边缘缓存 TTL（crypto 网格 15s，计数与其余面 60s）。
 * `assertBody` 让拆开的 `events`/`counts` 两端点复用同一条守卫链断言（它们只是返回体形状不同）。
 */
function itGuardsPublicRead(
  path: string,
  maxAge: number,
  ip: string,
  assertBody: (body: Partial<SurfaceBody>) => void = expectEmptySurfaceBody,
  requestIp = "2.3.4.5",
): void {
  afterEach(() => vi.unstubAllGlobals());

  it("GET → 200 + 聚合形状 + 边缘缓存头", async () => {
    stubGammaEmpty();
    const res = await get(surfaceReq(path, { ip: requestIp }));
    expect(res.status).toBe(200);
    const cacheControl = res.headers.get("cache-control") ?? "";
    expect(cacheControl).toContain(`max-age=${maxAge}`);
    expect(cacheControl).toContain("stale-while-revalidate=");
    // 🔴 `s-maxage` 与 SWR 同行会把 SWR 废掉（ADR-0084 D5）——两个一起写等于 SWR 白写。
    expect(cacheControl).not.toContain("s-maxage");
    assertBody((await res.json()) as Partial<SurfaceBody>);
  });

  // 跨源不再是拒绝理由（ADR-0083 D3）：本面是公开数据聚合，来源限制在 app 层 CORS，见 app.test.ts。
  it("不发 Origin（RN native fetch / curl）→ 200，不被来源判据误杀", async () => {
    stubGammaEmpty();
    const res = await get(surfaceReq(path, { origin: null, ip: requestIp }));
    expect(res.status).toBe(200);
  });

  it("非 GET → 405", async () => {
    const res = await get(surfaceReq(path, { method: "POST", ip: requestIp }));
    expect(res.status).toBe(405);
  });

  it("超窗配额 → 429", async () => {
    stubGammaEmpty();
    const { app, setNow } = appAt(NOW);
    let last = new Response();
    for (let i = 0; i < 62; i += 1) {
      setNow(NOW + i);
      last = await app.request(surfaceReq(path, { ip }), undefined, {});
    }
    expect(last.status).toBe(429);
  });

  it("上游 Gamma 挂 → 502（我们是代理方，不是调用方的错）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("network down"))),
    );
    const res = await get(surfaceReq(path, { ip: requestIp }));
    expect(res.status).toBe(502);
  });
}

describe("GET /api/prediction/v1/crypto/events（拆出的网格端点，ADR-0084 D4）", () => {
  // 守卫链与其余面同一条（`publicRead`）；只有返回体形状不同：网格页，**不含 facets**。
  itGuardsPublicRead("crypto/events", 15, "11.11.11.11", (body) => {
    expect(body.events).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.hasMore).toBe(false);
    // 计数归 /counts：两边都给 = 两个都叫「总数」的数字长期打架。
    expect(body).not.toHaveProperty("facets");
  });

  it("🔴 type=all 网格 5 发，**一发计数请求都不打**（拆端点的收益本身）", async () => {
    const seen = stubGammaRecording();
    expect((await get(surfaceReq("crypto/events"))).status).toBe(200);
    expect(seen.filter((u) => new URL(u).pathname === "/events/pagination")).toEqual([]);
    expect(seen).toHaveLength(5);
  });

  it("facet/type/offset 三参照旧进窄查询（与旧端点同一份聚合）", async () => {
    const seen = stubGammaRecording();
    const res = await get(
      surfaceReq("crypto/events", { query: "?facet=bitcoin&type=up-or-down&offset=20" }),
    );
    expect(res.status).toBe(200);
    const tagSlugs = seen.map((u) => new URL(u).searchParams.get("tag_slug"));
    expect(tagSlugs).toEqual(expect.arrayContaining(["up-or-down", "5M", "15M", "1H", "4h"]));
    for (const url of seen) {
      const q = new URL(url).searchParams;
      expect(q.get("tag_id")).toBe("21");
      // 注入的 `nowMs` 量化到 60s 网格后进 gamma 查询（ADR-0084 D5 L0）——**不是各查询各取整**：
      // 同一次请求发出的全部窄查询必须用同一个时刻，否则计数与网格会按两个分钟算。
      expect(q.get("end_date_min")).toBe("2025-07-18T00:53:00.000Z");
    }
    // 钉住 fixture 本身**不在网格上**：`NOW` 一旦被改成整分钟，上面那条断言就变成空断言（量化与否同值）。
    expect(new Date(NOW).toISOString()).toBe("2025-07-18T00:53:20.000Z");
  });
});

describe("GET /api/prediction/v1/crypto/counts（拆出的计数端点，ADR-0084 D4）", () => {
  // 同一条守卫链；返回体只有 facets，且 TTL 比网格放宽（计数变化慢）。
  itGuardsPublicRead("crypto/counts", 60, "12.12.12.12", (body) => {
    expect(body.facets?.["all"]).toBe(0);
    // 翻页元信息归 /events。
    expect(body).not.toHaveProperty("events");
    expect(body).not.toHaveProperty("total");
    expect(body).not.toHaveProperty("hasMore");
  });

  it("🔴 type=all：17 发计数 + 4 发滚动窗口，**没有网格那条 top-N**（~130 KB 的大发）", async () => {
    const seen = stubGammaRecording();
    expect((await get(surfaceReq("crypto/counts"))).status).toBe(200);
    const counts = seen.filter((u) => new URL(u).pathname === "/events/pagination");
    const grid = seen.filter((u) => new URL(u).pathname !== "/events/pagination");
    expect(counts).toHaveLength(17);
    // 只剩四个滚动权威窗口（计数公式右项）；`crypto` 那条成交量 top-N 不该出现。
    expect(grid.map((u) => new URL(u).searchParams.get("tag_slug")).sort()).toEqual([
      "15M",
      "1H",
      "4h",
      "5M",
    ]);
  });

  it("🔴 `facet` 参不认（多认一维就等于没拆）：带了 `facet`一律 400 VALIDATION_ERROR（契约门严格入参，ADR-0319 §4），上游一次都不被调", async () => {
    const seen = stubGammaRecording();
    const res = await get(surfaceReq("crypto/counts", { query: "?facet=bitcoin" }));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "VALIDATION_ERROR" });
    expect(seen).toEqual([]);
  });

  it("选了 type：计数请求归零（宇宙已被 keyset 拉全，本地分桶即真值）", async () => {
    const seen = stubGammaRecording();
    const res = await get(surfaceReq("crypto/counts", { query: "?type=up-or-down" }));
    expect(res.status).toBe(200);
    expect(seen.filter((u) => new URL(u).pathname === "/events/pagination")).toEqual([]);
    expect(seen.filter((u) => new URL(u).pathname === "/events/keyset")).toHaveLength(1);
  });
});

describe("GET /api/prediction/v1/weather/events（weather 全量端点，票 15）", () => {
  itGuardsPublicRead("weather/events", 60, "12.12.12.12", (body) => {
    expect(body.events).toEqual([]);
    expect(body.total).toBe(0);
  });

  it("上游查询形状与旧端点逐字相同（一发 `tag_id` OR keyset，零 `tag_slug`、零计数请求）", async () => {
    const seen = stubGammaRecording();
    const res = await get(surfaceReq("weather/events", { ip: "12.12.12.13" }));
    expect(res.status).toBe(200);
    expect(seen.map((u) => new URL(u).pathname)).toEqual(["/events/keyset"]);
    const q = new URL(seen[0]!).searchParams;
    expect(q.getAll("tag_id")).toEqual(["84", "570", "102890", "87"]);
    expect(q.getAll("tag_slug")).toEqual([]);
    expect(seen.filter((u) => new URL(u).pathname === "/events/pagination")).toEqual([]);
  });

  it("🔴 反向断言：响应**不含** `facets`/`hasMore`（计数归壳侧本地算，服务端再算一份 = 同一公式两处实现）", async () => {
    stubGammaEmpty();
    const body = (await (
      await get(surfaceReq("weather/events", { ip: "12.12.12.14" }))
    ).json()) as Partial<SurfaceBody>;
    expect(body).not.toHaveProperty("facets");
    expect(body).not.toHaveProperty("hasMore");
    expect(Object.keys(body).sort()).toEqual(["events", "total"]);
  });

  it("🔴 刻意不认 query 参（全站一个缓存键）：带了 `facet`/`offset`一律 400 VALIDATION_ERROR（契约门严格入参，ADR-0319 §4），上游一次都不被调", async () => {
    const seen = stubGammaRecording();
    const res = await get(surfaceReq("weather/events", { query: "?facet=volcanoes&offset=20" }));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "VALIDATION_ERROR" });
    expect(seen).toEqual([]);
  });
});

describe("GET /api/prediction/v1/tech/events（union 面的网格端点，ADR-0084 D8 票 09）", () => {
  itGuardsPublicRead("tech/events", 60, "10.10.10.10", (body) => {
    expect(body.events).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.hasMore).toBe(false);
    expect(body).not.toHaveProperty("facets");
  });

  it("🔴 网格恒一发直查：facet=all → 12-tag union `tag_id` OR 走 `/events/pagination`", async () => {
    const seen = stubGammaRecording();
    expect((await get(surfaceReq("tech/events"))).status).toBe(200);
    expect(seen).toHaveLength(1);
    const query = new URL(seen[0]!);
    expect(query.pathname).toBe("/events/pagination");
    expect(query.searchParams.getAll("tag_id")).toHaveLength(12);
    expect(query.searchParams.get("tag_slug")).toBeNull();
  });

  it("facet=<档> → 裸 `tag_slug` 直查（union 面 AND 是恒真 no-op）", async () => {
    const seen = stubGammaRecording();
    const res = await get(surfaceReq("tech/events", { query: "?facet=ai&offset=20" }));
    expect(res.status).toBe(200);
    const query = new URL(seen[0]!).searchParams;
    expect(query.get("tag_slug")).toBe("ai");
    expect(query.getAll("tag_id")).toEqual([]);
    expect(query.get("live")).toBeNull(); // 该面没有 Live 档
  });
});

describe("GET /api/prediction/v1/culture/counts（union 面的计数端点，ADR-0084 D8 票 09）", () => {
  itGuardsPublicRead("culture/counts", 60, "11.11.11.11", (body) => {
    expect(body.facets?.["all"]).toBe(0);
    expect(body).not.toHaveProperty("events");
    expect(body).not.toHaveProperty("total");
    expect(body).not.toHaveProperty("hasMore");
  });

  it("🔴 15 发裸 `totalResults`（14 档 + All）、**零 keyset**（无 Live 档 ⇒ 无右项、不取工作集）", async () => {
    const seen = stubGammaRecording();
    expect((await get(surfaceReq("culture/counts"))).status).toBe(200);
    const counts = seen.filter((u) => new URL(u).pathname === "/events/pagination");
    expect(counts).toHaveLength(15);
    expect(seen.filter((u) => new URL(u).pathname === "/events/keyset")).toHaveLength(0);
    for (const url of counts) {
      const query = new URL(url).searchParams;
      expect(query.get("limit")).toBe("1");
      expect(query.getAll("exclude_tag_id")).toEqual([]);
      expect(query.get("active")).toBeNull();
      expect(query.get("end_date_min")).toBeNull();
      if (query.get("tag_slug") !== null) expect(query.getAll("tag_id")).toEqual([]);
    }
  });
});

describe("GET /api/prediction/v1/sports/events（窄查询面的网格端点，ADR-0084 D7）", () => {
  itGuardsPublicRead("sports/events", 60, "13.13.13.13", (body) => {
    expect(body.events).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.hasMore).toBe(false);
    // 计数归 /counts（同 crypto 拆端点后的形状）。
    expect(body).not.toHaveProperty("facets");
  });

  it("🔴 网格恒一发直查 + 零计数请求：facet=all → union `tag_id` OR 走 `/events/pagination`", async () => {
    const seen = stubGammaRecording();
    expect((await get(surfaceReq("sports/events"))).status).toBe(200);
    expect(seen).toHaveLength(1);
    const query = new URL(seen[0]!);
    expect(query.pathname).toBe("/events/pagination");
    expect(query.searchParams.getAll("tag_id")).toHaveLength(14);
    expect(query.searchParams.get("tag_slug")).toBeNull();
    expect(query.searchParams.get("live")).toBeNull();
  });

  it("facet=live → 一发 `live=true` 候选集（keyset），**不带** `ended` / `start_date_max`", async () => {
    const seen = stubGammaRecording();
    expect((await get(surfaceReq("sports/events", { query: "?facet=live" }))).status).toBe(200);
    expect(seen).toHaveLength(1);
    const query = new URL(seen[0]!);
    expect(query.pathname).toBe("/events/keyset");
    expect(query.searchParams.get("live")).toBe("true");
    // 🔴 `ended` 上游不存在（被静默吞）、`start_date_max` 过的是 `startDate` 不是 `startTime`。
    expect(query.searchParams.get("ended")).toBeNull();
    expect(query.searchParams.get("start_date_max")).toBeNull();
  });

  it("facet=<联赛> → 裸 `tag_slug` 直查（union 面 AND 是恒真 no-op）", async () => {
    const seen = stubGammaRecording();
    const res = await get(surfaceReq("sports/events", { query: "?facet=mlb&offset=20" }));
    expect(res.status).toBe(200);
    const query = new URL(seen[0]!).searchParams;
    expect(query.get("tag_slug")).toBe("mlb");
    expect(query.getAll("tag_id")).toEqual([]);
  });
});

describe("GET /api/prediction/v1/sports/counts（窄查询面的计数端点，ADR-0084 D7）", () => {
  itGuardsPublicRead("sports/counts", 60, "14.14.14.14", (body) => {
    expect(body.facets?.["all"]).toBe(0);
    expect(body).not.toHaveProperty("events");
    expect(body).not.toHaveProperty("total");
    expect(body).not.toHaveProperty("hasMore");
  });

  it("15 发裸 `totalResults`（14 档 + All）+ 一发 `Live` 候选集，**没有网格那条 top-N**", async () => {
    const seen = stubGammaRecording();
    expect((await get(surfaceReq("sports/counts"))).status).toBe(200);
    const counts = seen.filter((u) => new URL(u).pathname === "/events/pagination");
    const keyset = seen.filter((u) => new URL(u).pathname === "/events/keyset");
    expect(counts).toHaveLength(15);
    expect(keyset).toHaveLength(1);
    // 裸计数：只有 `tag_slug`（All 那发用 union `tag_id`），不带 crypto 那套 AND / exclude 段。
    for (const url of counts) {
      const query = new URL(url).searchParams;
      expect(query.get("limit")).toBe("1");
      expect(query.getAll("exclude_tag_id")).toEqual([]);
      if (query.get("tag_slug") !== null) expect(query.getAll("tag_id")).toEqual([]);
    }
  });

  it("🔴 `facet` 参不认（多认一维就等于没拆）：带了 `facet`一律 400 VALIDATION_ERROR（契约门严格入参，ADR-0319 §4），上游一次都不被调", async () => {
    const seen = stubGammaRecording();
    const res = await get(surfaceReq("sports/counts", { query: "?facet=mlb" }));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "VALIDATION_ERROR" });
    expect(seen).toEqual([]);
  });
});

describe("GET /api/prediction/v1/trending（Trending 落地页，ADR-0085（0085-prediction-browse-wire-format-and-trending-into-bff） D3）", () => {
  // 守卫链与其余公开读端同一条；返回体只有 `events`（无 facets/total/hasMore——Trending 没有侧栏、
  // 没有翻页，给了也是编的）。TTL 60s = 壳侧 `refetchInterval` 的依据（D4）。
  itGuardsPublicRead("trending", 60, "12.12.12.12", (body) => {
    expect(body.events).toEqual([]);
    // 精选层同样是**空数组**、不是缺字段（ADR-0087 D6）：壳按「两层」渲网格，缺字段会让它退化成
    // undefined 分支。
    expect((body as { featured?: unknown[] }).featured).toEqual([]);
    // 上游空 ⇒ `hotTopics` 是**空数组**，不是 `null`、不是缺字段（ADR-0086 D6）：壳据此一次性决定
    // 「整栏不渲、横幅满宽」，缺字段会让那个判断退化成 `undefined` 分支。
    expect(body.hotTopics).toEqual([]);
    expect(body).not.toHaveProperty("facets");
    expect(body).not.toHaveProperty("total");
    expect(body).not.toHaveProperty("hasMore");
  });
  // 上游挂 → 502 由上面这条守卫链一并盖住（Hot topics 寄生在同一份响应上，没有独立的失败模式）。

  it("`hotTopics` 段随同一份响应下发：金额是 **string**、件数是 number（ADR-0086 D6）", async () => {
    stubGammaEvents([
      // crypto：$300 / 2 件；geopolitics：$100 / 1 件 ⇒ 量降序 crypto 在前。
      trendingEvent("e1", ["crypto"], 200),
      trendingEvent("e2", ["crypto"], 100),
      trendingEvent("e3", ["geopolitics"], 100),
      // 裸 `sports` tag **不是** `/prediction/sports` 面的成员（面规则 = 联赛 tag 并集，D3）⇒ 不上榜。
      trendingEvent("e4", ["sports"], 900),
    ]);
    const body = (await (await get(surfaceReq("trending"))).json()) as {
      hotTopics: { kind: string; surface: string; volume24hr: unknown; eventCount: unknown }[];
    };

    expect(body.hotTopics).toEqual([
      { kind: "category", surface: "crypto", volume24hr: "300", eventCount: 2 },
      { kind: "category", surface: "geopolitics", volume24hr: "100", eventCount: 1 },
    ]);
    expect(typeof body.hotTopics[0]?.volume24hr).toBe("string");
    expect(typeof body.hotTopics[0]?.eventCount).toBe("number");
  });

  it("facet 档行多带一个 `facet` 段（ADR-0086 D2 的第二种粒度；category 行不带它）", async () => {
    // 一个 `league-of-legends` 事件同时喂出 esports 面与它自己那个档两行（父子同现，D2）。
    stubGammaEvents([trendingEvent("e1", ["league-of-legends"], 100)]);
    const body = (await (await get(surfaceReq("trending"))).json()) as {
      hotTopics: Record<string, unknown>[];
    };

    expect(body.hotTopics).toEqual([
      { kind: "category", surface: "esports", volume24hr: "100", eventCount: 1 },
      {
        kind: "facet",
        surface: "esports",
        facet: "league-of-legends",
        volume24hr: "100",
        eventCount: 1,
      },
    ]);
    // category 行**不带** `facet` 键（不是 `facet: null`）——壳按 `kind` 分派两种 typed `<Link>`。
    expect(body.hotTopics[0]).not.toHaveProperty("facet");
  });

  it("成交量层的口径（keyset + 量降序 + 只取未关闭）", async () => {
    const seen = stubGammaRecording();
    expect((await get(surfaceReq("trending"))).status).toBe(200);

    // 两发上游里的成交量那发（精选层那发的参数断言在下面的 describe）。
    const q = new URL(volumeCalls(seen)[0]!).searchParams;
    // 票 07：端点从已过 sunset 的 `/events` 换成 `/events/keyset`，过滤/排序参一个字不动。
    expect(new URL(seen[0]!).pathname).toBe("/events/keyset");
    expect(q.get("order")).toBe("volume24hr");
    expect(q.get("ascending")).toBe("false");
    expect(q.get("closed")).toBe("false");
    expect(q.get("limit")).toBe("100");
    // 🔴 `active=` 是彻底的 no-op（三个取值返回逐字相同的结果，ADR-0087 D10）⇒ 已删。
    expect(q.has("active")).toBe(false);
  });

  it("🔴 刻意不认任何 query 参（全站共享一个缓存键）：带了 `tagSlug` / `limit`一律 400 VALIDATION_ERROR（契约门严格入参，ADR-0319 §4），上游一次都不被调", async () => {
    const seen = stubGammaRecording();
    const res = await get(
      surfaceReq("trending", { query: "?tagSlug=crypto&tag_slug=crypto&limit=5" }),
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "VALIDATION_ERROR" });
    expect(seen).toEqual([]);
  });
});

describe("GET /api/prediction/v1/search（Prediction 搜索，SIGLA-26）", () => {
  itGuardsPublicRead(
    "search",
    30,
    "26.26.26.26",
    (body) => {
      expect(body.events).toEqual([]);
      expect(body.total).toBe(0);
      expect(body.hasMore).toBe(false);
      expect(body).not.toHaveProperty("profiles");
    },
    "29.29.29.29",
  );

  it("q 只代理 events，并保留 sort/status/limit 的上游契约", async () => {
    const seen = stubGammaSearch({
      publicSearch: [
        trendingEvent("bitcoin", ["crypto"], 900, {
          title: "Will Bitcoin hit $100k?",
          markets: [],
        }),
      ],
    });
    const res = await get(
      surfaceReq("search", {
        query: "?q=bitcoin&sort=vol&status=active",
        ip: "27.27.27.27",
      }),
    );

    expect(res.status).toBe(200);
    expect((await res.json()) as { total: number }).toMatchObject({ total: 1 });
    const request = new URL(seen[0]!);
    expect(request.pathname).toBe("/public-search");
    expect(request.searchParams.get("q")).toBe("bitcoin");
    expect(request.searchParams.get("sort")).toBe("volume");
    expect(request.searchParams.get("events_status")).toBe("active");
    expect(request.searchParams.get("limit_per_type")).toBe("50");
    expect(request.searchParams.get("search_profiles")).toBe("false");
    expect(request.searchParams.get("search_tags")).toBe("false");
  });

  it("无 q 的排序浏览走 keyset，resolved 映射为 closed=true", async () => {
    const seen = stubGammaSearch({
      keyset: [
        trendingEvent("resolved", [], 100, { closed: true, endDate: "2026-08-20T00:00:00Z" }),
      ],
    });
    const res = await get(
      surfaceReq("search", {
        query: "?sort=end&status=resolved",
        ip: "28.28.28.28",
      }),
    );

    expect(res.status).toBe(200);
    expect(
      ((await res.json()) as { events: { id: string }[] }).events.map((event) => event.id),
    ).toEqual(["resolved"]);
    const request = new URL(seen[0]!);
    expect(request.pathname).toBe("/events/keyset");
    expect(request.searchParams.get("order")).toBe("endDate");
    expect(request.searchParams.get("ascending")).toBe("true");
    expect(request.searchParams.get("closed")).toBe("true");
  });
});

describe("GET /api/prediction/v1/trending —— 滤已打完的赛事盘 + 补足翻页（ADR-0087 D2/D5）", () => {
  afterEach(() => vi.unstubAllGlobals());

  // 本 describe 用独占 IP：与其余 describe 共用一个就会互相吃掉限流配额（60/窗）。
  const IP = "15.15.15.15";

  /** 响应体的成交量层 id 列表。 */
  async function trendingEventIds(): Promise<string[]> {
    const body = (await (await get(surfaceReq("trending", { ip: IP }))).json()) as {
      events: { id: string }[];
    };
    return body.events.map((e) => e.id);
  }

  it("`ended: true` 的赛事盘不下发", async () => {
    stubGammaEvents([
      trendingEvent("alive", [], 100),
      trendingEvent("finished", [], 900, { ended: true }),
    ]);
    expect(await trendingEventIds()).toEqual(["alive"]);
  });

  it("🔴 极端价但 `ended` 缺省的盘**照样下发**（判据是上游状态，不是价格）", async () => {
    // 主价 100¢ 的非赛事盘：今天首屏那批「已定价死盘」的一半正是这种形态，但它仍在交易。
    stubGammaEvents([
      trendingEvent("priced-out", [], 100, {
        markets: [
          {
            id: "m",
            conditionId: "0xm",
            outcomes: '["Yes", "No"]',
            clobTokenIds: '["y", "n"]',
            outcomePrices: '["1", "0"]',
            active: true,
            closed: false,
          },
        ],
      }),
    ]);
    expect(await trendingEventIds()).toEqual(["priced-out"]);
  });

  it("滤掉一批后按游标补足，仍返回满 100 条", async () => {
    const seen = stubGammaKeysetPages([
      {
        events: [...trendingEvents("dead", 40, { ended: true }), ...trendingEvents("a", 60)],
        next_cursor: "cursor-1",
      },
      { events: trendingEvents("b", 100) },
    ]);
    const ids = await trendingEventIds();

    expect(ids).toHaveLength(100);
    expect(ids.filter((id) => id.startsWith("dead"))).toEqual([]);
    // 两页：第一页只剩 60 条活的 ⇒ 跟游标再取一页补足。
    const volume = volumeCalls(seen);
    expect(volume).toHaveLength(2);
    expect(new URL(volume[1]!).searchParams.get("after_cursor")).toBe("cursor-1");
  });

  it("凑够 100 条就不再翻页（游标恒非空也不跟下去）", async () => {
    const seen = stubGammaKeysetPages([
      { events: trendingEvents("a", 100), next_cursor: "cursor-1" },
    ]);
    expect(await trendingEventIds()).toHaveLength(100);
    expect(volumeCalls(seen)).toHaveLength(1);
  });

  it("撞翻页上限仍不足 100 → **如实少返**、不抛（200）", async () => {
    // 每页 100 条全是打完的比赛、游标恒非空（keyset 的 `next_cursor` 本就恒非空）。
    const seen = stubGammaKeysetPages([
      { events: trendingEvents("dead", 100, { ended: true }), next_cursor: "cursor-n" },
    ]);
    const res = await get(surfaceReq("trending", { ip: IP }));

    expect(res.status).toBe(200);
    expect(((await res.json()) as { events: unknown[] }).events).toEqual([]);
    // 有界：不许跟着恒非空的游标无限翻。
    expect(volumeCalls(seen)).toHaveLength(4);
  });

  it("🔴 Hot topics 的量**只认第一页**，补足页只喂网格（补足页进榜会让榜随死盘比例浮动）", async () => {
    stubGammaTrending({
      volume: [
        { events: [trendingEvent("v1", ["crypto"], 100)], next_cursor: "cursor-1" },
        { events: [trendingEvent("v2", ["crypto"], 500)] },
      ],
    });
    const body = (await (await get(surfaceReq("trending", { ip: IP }))).json()) as {
      events: { id: string }[];
      hotTopics: { volume24hr: string; eventCount: number }[];
    };

    // 补足页那条**进网格**……
    expect(body.events.map((e) => e.id)).toEqual(["v1", "v2"]);
    // ……但**不进榜**：榜的输入是第一页的滤前 100 条（$100 / 1 件，不是 $600 / 2 件）。
    expect(body.hotTopics).toEqual([
      { kind: "category", surface: "crypto", volume24hr: "100", eventCount: 1 },
    ]);
  });

  it("🔴 Hot topics 的量用**滤前**的全量池算（被滤掉那条的成交额仍在榜上）", async () => {
    stubGammaEvents([
      trendingEvent("alive", ["crypto"], 100),
      trendingEvent("finished", ["crypto"], 200, { ended: true }),
    ]);
    const body = (await (await get(surfaceReq("trending", { ip: IP }))).json()) as {
      events: { id: string }[];
      hotTopics: Record<string, unknown>[];
    };

    expect(body.events.map((e) => e.id)).toEqual(["alive"]);
    // 300 = 100 + 200：滤掉的那条**也算热度**（展示过滤不该扭曲成交额，ADR-0087 D9）。
    expect(body.hotTopics).toEqual([
      { kind: "category", surface: "crypto", volume24hr: "300", eventCount: 2 },
    ]);
  });
});

describe("GET /api/prediction/v1/trending —— 官方精选层置顶（ADR-0087 D1/D4/D6/D8）", () => {
  afterEach(() => vi.unstubAllGlobals());

  const IP = "16.16.16.16";

  /** 两层 + 榜的响应体。 */
  async function trendingBody(): Promise<{
    featured: { id: string }[];
    events: { id: string }[];
    hotTopics: unknown[];
  }> {
    const res = await get(surfaceReq("trending", { ip: IP }));
    expect(res.status).toBe(200);
    return (await res.json()) as {
      featured: { id: string }[];
      events: { id: string }[];
      hotTopics: unknown[];
    };
  }

  it("两发上游，各自带对的排序 / 过滤参", async () => {
    const seen = stubGammaTrending();
    await trendingBody();

    expect(featuredCalls(seen)).toHaveLength(1);
    expect(volumeCalls(seen)).toHaveLength(1);
    const featured = new URL(featuredCalls(seen)[0]!);
    expect(featured.pathname).toBe("/events/keyset");
    // 官方运营手排：`featuredOrder` 升序（字段值就是 1..N 连续整数）。
    expect(featured.searchParams.get("featured_order")).toBe("true");
    expect(featured.searchParams.get("ascending")).toBe("true");
    expect(featured.searchParams.get("closed")).toBe("false");
    expect(featured.searchParams.has("active")).toBe(false);
    // 成交量层那发一个字没变（量降序）。
    expect(new URL(volumeCalls(seen)[0]!).searchParams.get("ascending")).toBe("false");
  });

  it("响应体 = `{featured, events, hotTopics}` 两个数组 + 榜（层不是标签，D6）", async () => {
    stubGammaTrending({
      featured: [trendingEvent("f1", [], 10)],
      volume: [{ events: [trendingEvent("v1", [], 20)] }],
    });
    const body = await trendingBody();

    expect(Object.keys(body).sort()).toEqual(["events", "featured", "hotTopics"]);
    expect(body.featured.map((e) => e.id)).toEqual(["f1"]);
    expect(body.events.map((e) => e.id)).toEqual(["v1"]);
  });

  it("🔴 精选层里 `ended: true` 的也被滤（规则按**语义**施加、不按来源）", async () => {
    stubGammaTrending({
      featured: [
        trendingEvent("f-finished", [], 10, { ended: true }),
        trendingEvent("f-alive", [], 5),
      ],
    });
    expect((await trendingBody()).featured.map((e) => e.id)).toEqual(["f-alive"]);
  });

  it("两层出现同一事件 ⇒ 只留精选那条，成交量层剔掉（D6 去重）", async () => {
    stubGammaTrending({
      featured: [trendingEvent("both", [], 10)],
      volume: [{ events: [trendingEvent("both", [], 10), trendingEvent("only-volume", [], 5)] }],
    });
    const body = await trendingBody();

    expect(body.featured.map((e) => e.id)).toEqual(["both"]);
    expect(body.events.map((e) => e.id)).toEqual(["only-volume"]);
  });

  it("池子总数仍是 100（两层合计、去重后）", async () => {
    stubGammaTrending({
      featured: trendingEvents("f", 20),
      volume: [{ events: trendingEvents("v", 100) }],
    });
    const body = await trendingBody();

    expect(body.featured).toHaveLength(20);
    expect(body.events).toHaveLength(80);
  });

  it("🔴 精选层取数失败 → **200**、`featured` 空数组、`events` 照常有内容（降级不整页挂）", async () => {
    stubGammaTrending({ featured: "error", volume: [{ events: [trendingEvent("v1", [], 20)] }] });
    const body = await trendingBody();

    expect(body.featured).toEqual([]);
    expect(body.events.map((e) => e.id)).toEqual(["v1"]);
  });

  it("🔴 精选层整页取满 ⇒ 当契约失败（`featured_order` 被静默吞的签名）⇒ 走降级、不占满首屏", async () => {
    // Gamma 对未知参数一律静默吞（本 map 就是这么发现 `active=` 是死参数的）：真被吞掉时
    // `order=featuredOrder` 会回满满一页，budget 归零 ⇒ 成交量层整个消失。信它比降级糟得多。
    stubGammaTrending({
      featured: trendingEvents("f", 100),
      volume: [{ events: [trendingEvent("v1", [], 20)] }],
    });
    const body = await trendingBody();

    expect(body.featured).toEqual([]);
    expect(body.events.map((e) => e.id)).toEqual(["v1"]);
  });

  it("🔴 成交量层取数失败 → 502（整页无从渲染，与上面那条**方向相反**）", async () => {
    stubGammaTrending({ featured: [trendingEvent("f1", [], 10)], volume: "error" });
    expect((await get(surfaceReq("trending", { ip: IP }))).status).toBe(502);
  });
});

describe("GET /api/prediction/v1/politics/{events,counts}（root-universe 面拆端点，ADR-0084 D8 票 10）", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("🔴 网格恒一发直查：facet=<子档> → `tag_slug` **AND** `tag_id=<父 id>`（AND 段不可省）", async () => {
    const seen = stubGammaRecording();
    const res = await get(surfaceReq("politics/events", { query: "?facet=china&offset=20" }));
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    const query = new URL(seen[0]!);
    expect(query.pathname).toBe("/events/pagination");
    expect(query.searchParams.get("tag_slug")).toBe("china");
    expect(query.searchParams.getAll("tag_id")).toEqual(["2"]);
  });

  it("网格 facet=all → 只带 `tag_id=<父 id>`，不带 `tag_slug=<父>`（D8 判据 3）", async () => {
    const seen = stubGammaRecording();
    expect((await get(surfaceReq("politics/events"))).status).toBe(200);
    const query = new URL(seen[0]!).searchParams;
    expect(query.getAll("tag_id")).toEqual(["2"]);
    expect(query.get("tag_slug")).toBeNull();
  });

  it("🔴 计数 24 发（23 档 + All）**每发都带父 id**、零 keyset", async () => {
    const seen = stubGammaRecording();
    const res = await get(surfaceReq("politics/counts"));
    expect(res.status).toBe(200);
    const counts = seen.filter((u) => new URL(u).pathname === "/events/pagination");
    expect(counts).toHaveLength(24);
    expect(seen.filter((u) => new URL(u).pathname === "/events/keyset")).toEqual([]);
    for (const url of counts) {
      expect(new URL(url).searchParams.getAll("tag_id")).toEqual(["2"]);
      expect(new URL(url).searchParams.get("limit")).toBe("1");
    }
  });

  // ⚠️ `weather/events` **不落到这条 `/:key/events`**（weather 不在 registry）——它有自己的 bespoke
  // 全量端点、注册在前（票 15），断言见上面 weather 那个 describe。
});

describe("GET /api/prediction/v1/<非 registry key>", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("→ 404（不在注册表，非静默 200）", async () => {
    const res = await get(surfaceReq("bogus", { ip: "1.1.1.1" }));
    expect(res.status).toBe(404);
  });

  it("registry 校验在守卫**之前**：非 GET 的未知 key 同样是 404（端点不存在与方法无关，不是 405）", async () => {
    expect((await get(surfaceReq("bogus", { method: "POST" }))).status).toBe(404);
  });
});
