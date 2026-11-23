/**
 * fetchCryptoSurface —— crypto BFF 读聚合（票 03 + ADR-0084 D1 窄查询 / D2 服务端计数）。stub 全局 fetch
 * （ky 底层）黑盒断言：① 窄查询参数组正确（`tag_slug`×`tag_id` AND / 排序键按 facet 分档 / 取行数 /
 * keyset 翻到底）② 侧栏计数走服务端公式（左项 + 滚动右项）而非工作集本地分桶 ③ 过滤/分页/shape 形状
 * ④ live 窗口口径（剔僵尸 + 滚动 collapse）⑤ 截断守卫报警。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { GammaEventDto } from "../map/gammaDto";
import { fetchCryptoSurfaceCounts, fetchCryptoSurfaceEvents } from "./fetchCryptoSurface";

/** 造一个 crypto event DTO（Yes/No 单 market + tags + volume24hr）。 */
function evDto(id: string, tags: string[], volume24hr: number): GammaEventDto {
  return {
    id,
    slug: `slug-${id}`,
    title: `Event ${id}`,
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

const PAGE0: GammaEventDto[] = [
  evDto("a", ["crypto", "bitcoin", "1H", "up-or-down"], 300),
  evDto("b", ["crypto", "bitcoin", "daily", "up-or-down"], 200),
  evDto("c", ["crypto", "ethereum", "daily", "multi-strikes"], 100),
  evDto("d", ["crypto", "solana", "weekly", "hit-price"], 50),
];

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

/**
 * stub fetch：三条上游路径各按自己的形状回话——
 * `/events` 回裸数组、`/events/keyset` 回 `{events, next_cursor}`、`/events/pagination` 回
 * `{data, pagination:{totalResults}}`（缺省 0）。捕获全部请求 URL。
 */
function stubGamma(opts: {
  /** 网格查询（`/events` + `/events/keyset`）统一回这些行；`rowsByTag` 优先。 */
  rows?: GammaEventDto[];
  /** 按 `tag_slug` 分派网格行（缺省该 tag 回空数组）。 */
  rowsByTag?: Record<string, GammaEventDto[]>;
  /** 计数左项：按 `tag_slug` 给 `totalResults`（缺省 0）。 */
  totals?: Record<string, number>;
}): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const raw = typeof input === "string" ? input : input.url;
      urls.push(raw);
      const url = new URL(raw);
      const tag = url.searchParams.get("tag_slug") ?? "";
      if (url.pathname === "/events/pagination") {
        return Promise.resolve(
          jsonResponse({
            data: [],
            pagination: { hasMore: true, totalResults: opts.totals?.[tag] ?? 0 },
          }),
        );
      }
      const rows = opts.rowsByTag ? (opts.rowsByTag[tag] ?? []) : (opts.rows ?? []);
      if (url.pathname === "/events/keyset") {
        return Promise.resolve(jsonResponse({ events: rows, next_cursor: null }));
      }
      return Promise.resolve(jsonResponse(rows));
    }),
  );
  return urls;
}

/** 网格取数那些请求（`/events` 与 `/events/keyset`）。 */
function gridUrls(urls: readonly string[]): string[] {
  return urls.filter((u) => new URL(u).pathname !== "/events/pagination");
}

/** 侧栏计数那些请求（`/events/pagination`）。 */
function countUrls(urls: readonly string[]): string[] {
  return urls.filter((u) => new URL(u).pathname === "/events/pagination");
}

/** 某次请求发出的网格 URL 里，`tag_slug=<slug>` 那一条的 query。 */
function queryFor(urls: readonly string[], tagSlug: string): URLSearchParams {
  const hit = gridUrls(urls).find((u) => new URL(u).searchParams.get("tag_slug") === tagSlug);
  expect(hit, `no grid query for tag_slug=${tagSlug} in ${urls.join(" | ")}`).toBeDefined();
  return new URL(hit!).searchParams;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchCryptoSurface — 窄查询参数（ADR-0084 D1）", () => {
  const now = new Date("2026-07-19T02:00:00Z");

  it("滚动档：四个 cadence 的权威窗口查询 + tag_slug×tag_id AND + endDate 升序 + 20 行", async () => {
    const urls = stubGamma({ rows: PAGE0 });
    await fetchCryptoSurfaceEvents({ facet: "5M", now });
    // 网格只要 5M 那一档，但四个滚动查询恒发——另三档是**计数右项**（服务端 exclude 掉了滚动，
    // 真值只能本地 collapse；票 03 改的口径，票 04 拆 counts 端点后网格不必再背这笔账）。
    expect(gridUrls(urls)).toHaveLength(4);
    const q = queryFor(urls, "5M");
    // `tag_id=21` = crypto 那一路服务端 AND（少它 daily/weekly/monthly 会混进 TSLA/SPX 等非 crypto 事件）。
    expect(q.get("tag_id")).toBe("21");
    expect(q.get("active")).toBe("true");
    expect(q.get("closed")).toBe("false");
    expect(q.get("end_date_min")).toBe(now.toISOString());
    // 滚动档按 endDate 升序：live 窗口全在最前面，collapse 拿到的是**当前**窗口。
    expect(q.get("order")).toBe("endDate");
    expect(q.get("ascending")).toBe("true");
    // 40 行（非网格那条的 20）：L0 量化会把 ≤59s 内刚结束的一整轮窗口带回来占配额（ADR-0084 D5）。
    expect(q.get("limit")).toBe("40");
    expect(q.get("offset")).toBeNull();
  });

  it("🔴 L0：`end_date_min` 量化到 60s 网格——同一分钟内的两个时刻发出逐字节相同的 URL", async () => {
    // 秒/毫秒都不在网格上：真 now = 02:00:37.123 ⇒ 查询用 02:00:00.000。
    const offGrid = new Date("2026-07-19T02:00:37.123Z");
    const urls = stubGamma({ rows: PAGE0 });
    await fetchCryptoSurfaceEvents({ facet: "5M", now: offGrid });
    expect(queryFor(urls, "5M").get("end_date_min")).toBe("2026-07-19T02:00:00.000Z");

    // 同一分钟内的另一时刻 ⇒ URL 集合逐字节相同（这就是「上游缓存能命中」的全部条件）。
    const urls2 = stubGamma({ rows: PAGE0 });
    await fetchCryptoSurfaceEvents({
      facet: "5M",
      now: new Date("2026-07-19T02:00:59.999Z"),
    });
    expect(gridUrls(urls2)).toEqual(gridUrls(urls));

    // 跨到下一分钟 ⇒ 必须换 URL（否则量化就成了「永远不更新」）。
    const urls3 = stubGamma({ rows: PAGE0 });
    await fetchCryptoSurfaceEvents({
      facet: "5M",
      now: new Date("2026-07-19T02:01:00.000Z"),
    });
    expect(queryFor(urls3, "5M").get("end_date_min")).toBe("2026-07-19T02:01:00.000Z");
  });

  it("🔴 L0 的第二道闸：量化带回的「刚结束窗口」由 `selectLiveMarkets` 用**真 now** 剔掉", async () => {
    // 网格里两条 5M 窗口：一条 02:00:30 已结束（量化后的 02:00:00 过滤不掉它），一条 02:05 是当前 live。
    const ended = evDto("ended", ["crypto", "bitcoin", "5M", "up-or-down"], 10);
    const live = evDto("live", ["crypto", "bitcoin", "5M", "up-or-down"], 5);
    stubGamma({
      rowsByTag: {
        "5M": [
          { ...ended, endDate: "2026-07-19T02:00:30Z" },
          { ...live, endDate: "2026-07-19T02:05:00Z" },
        ],
      },
    });
    const surface = await fetchCryptoSurfaceEvents({
      facet: "5M",
      now: new Date("2026-07-19T02:00:37.123Z"),
    });
    // 只剩当前窗口——若 `selectLiveMarkets` 也吃量化时刻，已结束那条会因 endDate 更早而赢下 collapse。
    expect(surface.events.map((e) => e.id)).toEqual(["live"]);
  });

  it("coin 档：成交量 top-N + 四个滚动窗口查询（滚动成员的 collapse 要权威窗口集）", async () => {
    const urls = stubGamma({ rows: PAGE0 });
    await fetchCryptoSurfaceEvents({ facet: "bitcoin", now });
    expect(gridUrls(urls)).toHaveLength(5);
    const base = queryFor(urls, "bitcoin");
    // endDate 序会把 coin 网格变成「最快结束的那批滚动窗口」（实测 collapse 后只剩 3 张卡）。
    expect(base.get("order")).toBe("volume24hr");
    expect(base.get("ascending")).toBe("false");
    // 🔴 top-N 也排掉四个滚动 tag：滚动成员另有权威查询，不排掉的话 20 行配额会被未来预建窗口吃光
    //（实测 dogecoin 侧栏 7 而网格只画 6）。
    expect(base.getAll("exclude_tag_id")).toEqual(["102892", "102467", "102175", "102531"]);
    for (const cadence of ["5M", "15M", "1H", "4h"]) {
      expect(queryFor(urls, cadence).get("order")).toBe("endDate");
    }
  });

  it("静态 cadence / board 档：top-N 一条 + 四个滚动窗口（后者供计数右项，非网格）", async () => {
    const urls = stubGamma({ rows: PAGE0 });
    await fetchCryptoSurfaceEvents({ facet: "daily", now });
    expect(gridUrls(urls)).toHaveLength(5);
    expect(queryFor(urls, "daily").get("order")).toBe("volume24hr");
  });

  it("facet 省略 / `all` 哨兵 → 直查 root tag `crypto`（不静默退回全量翻页）", async () => {
    const urls = stubGamma({ rows: PAGE0 });
    await fetchCryptoSurfaceEvents({ now });
    expect(queryFor(urls, "crypto").get("order")).toBe("volume24hr");
    const urls2 = stubGamma({ rows: PAGE0 });
    await fetchCryptoSurfaceEvents({ facet: "all", now });
    expect(queryFor(urls2, "crypto").get("tag_id")).toBe("21");
  });

  it("选了 type：type 占服务端 AND 那一路 + 排掉四个滚动 tag + 走 keyset 取全宇宙", async () => {
    const urls = stubGamma({ rows: PAGE0 });
    await fetchCryptoSurfaceEvents({ facet: "bitcoin", type: "up-or-down", now });
    // 🔴 若把 type 留在本地过滤，`facet=all&type=up-or-down` 实测会从 20 张卡塌成 2 张。
    const base = queryFor(urls, "up-or-down");
    expect(base.get("tag_id")).toBe("21");
    expect(base.getAll("exclude_tag_id")).toEqual(["102892", "102467", "102175", "102531"]);
    // 🔴「一页装得下」（实测 14~47）是观测不是契约 ⇒ 走游标端点翻到底，不许静默截断。
    const hit = gridUrls(urls).find(
      (u) => new URL(u).searchParams.get("tag_slug") === "up-or-down",
    );
    expect(new URL(hit!).pathname).toBe("/events/keyset");
    expect(base.get("limit")).toBe("100");
    // 滚动成员照旧从权威窗口查询来（type 在本地过滤掉不属该 type 的窗口）。
    expect(queryFor(urls, "5M").get("order")).toBe("endDate");
  });

  it("深页：top-N 取行数提到 offset+limit，顶单页硬顶 100", async () => {
    const urls = stubGamma({ rows: PAGE0 });
    await fetchCryptoSurfaceEvents({ facet: "daily", offset: 10, limit: 20, now });
    expect(queryFor(urls, "daily").get("limit")).toBe("30");
    const urls2 = stubGamma({ rows: PAGE0 });
    await fetchCryptoSurfaceEvents({ facet: "daily", offset: 200, limit: 20, now });
    expect(queryFor(urls2, "daily").get("limit")).toBe("100");
  });

  it("keyset 翻到底：`next_cursor` 非空就带 `after_cursor` 再取一页（不静默截断宇宙）", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: Request | string) => {
        const raw = typeof input === "string" ? input : input.url;
        urls.push(raw);
        const url = new URL(raw);
        if (url.pathname === "/events/pagination") {
          return Promise.resolve(
            jsonResponse({ data: [], pagination: { hasMore: false, totalResults: 0 } }),
          );
        }
        if (url.pathname !== "/events/keyset") return Promise.resolve(jsonResponse([]));
        // 第一页给游标、第二页收敛。
        return Promise.resolve(
          url.searchParams.get("after_cursor") === null
            ? jsonResponse({
                events: [evDto("p1", ["crypto", "up-or-down", "daily"], 300)],
                next_cursor: "CUR",
              })
            : jsonResponse({
                events: [evDto("p2", ["crypto", "up-or-down", "weekly"], 200)],
                next_cursor: null,
              }),
        );
      }),
    );
    const { events } = await fetchCryptoSurfaceEvents({
      type: "up-or-down",
      now: new Date("2026-07-19T02:00:00Z"),
    });
    const keysetUrls = urls.filter((u) => new URL(u).pathname === "/events/keyset");
    expect(keysetUrls).toHaveLength(2);
    expect(new URL(keysetUrls[1]!).searchParams.get("after_cursor")).toBe("CUR");
    // 两页都进网格工作集。
    expect(events.map((e) => e.id)).toEqual(["p1", "p2"]);
  });
});

describe("fetchCryptoSurface — 侧栏计数走服务端公式（ADR-0084 D2）", () => {
  const now = new Date("2026-07-19T02:00:00Z");

  /** 造一条 5M 权威 live 窗口 DTO。 */
  function window5m(id: string, coin: string): GammaEventDto {
    return {
      ...evDto(id, ["crypto", "up-or-down", coin, "5M"], 5),
      endDate: "2026-07-19T02:05:00Z",
      seriesSlug: `${coin}-5m`,
    };
  }

  it("type=all：计数 = 17 发 pagination 的左项 + 工作集里的滚动右项（不是工作集本地分桶）", async () => {
    const urls = stubGamma({
      rowsByTag: { "5M": [window5m("btc-5m", "bitcoin"), window5m("eth-5m", "ethereum")] },
      totals: { crypto: 373, daily: 22, bitcoin: 48, "pre-market": 161 },
    });
    const { facets } = await fetchCryptoSurfaceCounts({ now });
    expect(countUrls(urls)).toHaveLength(17);
    // 🔴 旧路径（2000 行本地分桶）在同一时刻实测把 all 算成 259、真值 403 —— 这一条钉的是那个错值。
    expect(facets["all"]).toBe(373 + 2);
    expect(facets["daily"]).toBe(22);
    expect(facets["pre-market"]).toBe(161);
    // 右项按滚动窗口携带的每个 facet tag 各加一次。
    expect(facets["5M"]).toBe(2);
    expect(facets["bitcoin"]).toBe(48 + 1);
    expect(facets["ethereum"]).toBe(1);
    expect(facets["dogecoin"]).toBe(0);
  });

  it("选了 type：一发计数请求都不发（宇宙已被 keyset 拉全，本地分桶即真值）", async () => {
    const urls = stubGamma({ rows: PAGE0 });
    const { facets } = await fetchCryptoSurfaceCounts({ type: "up-or-down", now });
    expect(countUrls(urls)).toEqual([]);
    // type 联动收窄：PAGE0 里带 up-or-down 的两条（a=bitcoin/1H、b=bitcoin/daily）。
    expect(facets["all"]).toBe(2);
    expect(facets["bitcoin"]).toBe(2);
    expect(facets["ethereum"]).toBe(0);
  });
});

describe("fetchCryptoSurface — 窄查询组的合并（选了 type 时的网格成员）", () => {
  const now = new Date("2026-07-19T02:00:00Z");

  it("非滚动 type 宇宙 + 滚动权威窗口合并进同一网格（不是「先取 top-N 再筛 type」的残缺集）", async () => {
    const rolling = {
      ...evDto("btc-5m-cur", ["crypto", "up-or-down", "bitcoin", "5M"], 5),
      endDate: "2026-07-19T02:05:00Z",
      seriesSlug: "btc-5m",
    };
    stubGamma({
      rowsByTag: {
        // 服务端 AND：非滚动 `up-or-down ∩ crypto` 全宇宙（这里 2 条，都带 bitcoin）。
        "up-or-down": [
          evDto("d1", ["crypto", "up-or-down", "bitcoin", "daily"], 300),
          evDto("d2", ["crypto", "up-or-down", "bitcoin", "weekly"], 200),
        ],
        // 权威滚动窗口（另外三个 cadence 这次为空）。
        "5M": [rolling],
      },
    });
    const { events } = await fetchCryptoSurfaceEvents({
      facet: "bitcoin",
      type: "up-or-down",
      now,
    });
    expect(events.map((e) => e.id)).toEqual(["d1", "d2", "btc-5m-cur"]);
  });

  it("滚动成员的 collapse 用权威窗口集：top-N 里露头的**较晚**窗口不会顶掉当前窗口", async () => {
    const cur = {
      ...evDto("cur", ["crypto", "up-or-down", "bitcoin", "5M"], 1),
      endDate: "2026-07-19T02:05:00Z",
      seriesSlug: "btc-5m",
    };
    // 成交量 top-N 那条查询只看得见**较晚**的那个窗口（成交量高、当前窗口刚开盘量小）。
    const later = {
      ...evDto("later", ["crypto", "up-or-down", "bitcoin", "5M"], 999),
      endDate: "2026-07-19T02:10:00Z",
      seriesSlug: "btc-5m",
    };
    stubGamma({ rowsByTag: { bitcoin: [later], "5M": [cur] } });
    const { events } = await fetchCryptoSurfaceEvents({ facet: "bitcoin", now });
    // 合并去重后 collapse ⇒ 留当前窗口，那条较晚的被剔（旧路径正是在这里显示了未开盘窗口）。
    expect(events.map((e) => e.id)).toEqual(["cur"]);
  });
});

describe("fetchCryptoSurface — 截断守卫（findings/01 U4）", () => {
  const now = new Date("2026-07-19T02:00:00Z");

  /** 造一条 5M 滚动窗口 DTO（自带 seriesSlug + 未来 endDate）。 */
  function windowDto(id: string, series: string, endDate: string): GammaEventDto {
    return { ...evDto(id, ["crypto", "up-or-down", "5M"], 10), endDate, seriesSlug: series };
  }

  it("声称完整的查询撞满取行数、且最后一行仍存活 → 报警（live 窗口可能被截断）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // 40 个（= 滚动档取行数）**不同系列**的未来窗口 ⇒ 一条都不被 collapse 掉，最后一行照样活着
    // = 窗口边缘还在出 live。
    stubGamma({
      rowsByTag: {
        "5M": Array.from({ length: 40 }, (_, i) =>
          windowDto(`w${i}`, `series-${i}`, "2026-07-19T02:05:00Z"),
        ),
      },
    });
    await fetchCryptoSurfaceEvents({ facet: "5M", now });
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toContain("may be truncated");
    warn.mockRestore();
  });

  it("撞满取行数但最后一行被 collapse 剔掉 → 不报警（滚动 tag 动辄上千行，这是常态）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // 同一个系列的 40 个（= 取行数，撞满）连续窗口：collapse 只留最早那条 ⇒ 最后一行必被剔。
    stubGamma({
      rowsByTag: {
        "5M": Array.from({ length: 40 }, (_, i) =>
          windowDto(`w${i}`, "btc-5m", `2026-07-19T02:${String(5 + i).padStart(2, "0")}:00Z`),
        ),
      },
    });
    await fetchCryptoSurfaceEvents({ facet: "5M", now });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("top-N 语义的查询撞满行数 → 不报警（截断是意图本身，别变成每请求噪音）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // coin/all/静态档的成交量 top-N：20 行必被填满（宇宙上百行），但那正是 top-N 要的。
    stubGamma({
      rowsByTag: {
        daily: Array.from({ length: 20 }, (_, i) => evDto(`e${i}`, ["crypto", "daily"], 100 - i)),
      },
    });
    await fetchCryptoSurfaceEvents({ facet: "daily", now });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("fetchCryptoSurface — 聚合形状", () => {
  it("facet×type 交集 + 网格 shape（只含线格式子集 + slug-only tags）", async () => {
    stubGamma({ rows: PAGE0 });
    const { events, total, hasMore } = await fetchCryptoSurfaceEvents({ facet: "bitcoin" });
    expect(total).toBe(2);
    expect(hasMore).toBe(false);
    expect(events.map((e) => e.id)).toEqual(["a", "b"]); // volume 降序
    const first = events[0]!;
    expect(first.slug).toBe("slug-a");
    expect(first.tags).toEqual([
      { slug: "crypto" },
      { slug: "bitcoin" },
      { slug: "1H" },
      { slug: "up-or-down" },
    ]);
    expect(first.markets?.[0]?.clobTokenIds).toBe('["a-y", "a-n"]');
  });

  it("分页：offset/limit 切片 + hasMore 判定", async () => {
    stubGamma({ rows: PAGE0 });
    const page = await fetchCryptoSurfaceEvents({ offset: 0, limit: 2 });
    expect(page.events.map((e) => e.id)).toEqual(["a", "b"]);
    expect(page.total).toBe(4);
    expect(page.hasMore).toBe(true);
    stubGamma({ rows: PAGE0 });
    const page2 = await fetchCryptoSurfaceEvents({ offset: 2, limit: 2 });
    expect(page2.events.map((e) => e.id)).toEqual(["c", "d"]);
    expect(page2.hasMore).toBe(false);
  });
});

describe("fetchCryptoSurface — live 窗口口径（票 10：剔僵尸 + 滚动 collapse）", () => {
  const NOW = new Date("2026-07-19T02:00:00Z");

  /** 造带 endDate + seriesSlug 的 crypto event DTO（live 过滤用）。 */
  function liveDto(
    id: string,
    tags: string[],
    endDate: string,
    seriesSlug: string,
    volume24hr: number,
  ): GammaEventDto {
    return {
      ...evDto(id, tags, volume24hr),
      endDate,
      seriesSlug,
    };
  }

  const LIVE_PAGE: GammaEventDto[] = [
    // BTC 5M 滚动系列 3 未来窗口 → collapse 到最早（btc-cur）
    liveDto(
      "btc-cur",
      ["crypto", "up-or-down", "bitcoin", "5M"],
      "2026-07-19T02:02:00Z",
      "btc-5m",
      300,
    ),
    liveDto(
      "btc-next",
      ["crypto", "up-or-down", "bitcoin", "5M"],
      "2026-07-19T02:07:00Z",
      "btc-5m",
      200,
    ),
    liveDto(
      "btc-next2",
      ["crypto", "up-or-down", "bitcoin", "5M"],
      "2026-07-19T02:12:00Z",
      "btc-5m",
      100,
    ),
    // ETH 5M 滚动系列 2 未来窗口 → collapse 到最早（eth-cur）
    liveDto(
      "eth-cur",
      ["crypto", "up-or-down", "ethereum", "5M"],
      "2026-07-19T02:03:00Z",
      "eth-5m",
      150,
    ),
    liveDto(
      "eth-next",
      ["crypto", "up-or-down", "ethereum", "5M"],
      "2026-07-19T02:08:00Z",
      "eth-5m",
      80,
    ),
    // daily 粗 cadence：不 collapse
    liveDto(
      "daily1",
      ["crypto", "daily", "bitcoin", "up-or-down"],
      "2026-07-19T04:00:00Z",
      "btc-daily",
      50,
    ),
    // 僵尸窗口（endDate 早已过）：即便 gamma 漏返，selectLiveMarkets 也剔掉
    liveDto(
      "zombie",
      ["crypto", "up-or-down", "solana", "5M"],
      "2025-12-01T00:00:00Z",
      "sol-5m",
      999,
    ),
  ];

  it("5M facet count = 每滚动系列当前 live 实例数（collapse 后，非全部窗口）", async () => {
    stubGamma({ rows: LIVE_PAGE });
    const { facets } = await fetchCryptoSurfaceCounts({ now: NOW });
    // 计数右项：btc-cur + eth-cur = 2（3+2 窗口 collapse 到 2）；僵尸 sol 被剔（不计）。
    expect(facets["5M"]).toBe(2);
  });

  it("All = 服务端非滚动左项 + 滚动右项；grid 与右项同源自洽", async () => {
    // 左项 1 = 那条 daily（服务端 exclude 掉滚动后就剩它）。
    stubGamma({ rows: LIVE_PAGE, totals: { crypto: 1, daily: 1 } });
    const { facets } = await fetchCryptoSurfaceCounts({ now: NOW });
    expect(facets["all"]).toBe(3); // 1 + btc-cur + eth-cur
    stubGamma({ rows: LIVE_PAGE, totals: { crypto: 1, daily: 1 } });
    const { events, total } = await fetchCryptoSurfaceEvents({ now: NOW });
    // grid 与滚动右项同源（同一份 collapse 后的工作集）：按 volume 降序
    expect(total).toBe(3);
    expect(events.map((e) => e.id)).toEqual(["btc-cur", "eth-cur", "daily1"]);
  });

  it("facet=5M grid = 各系列当前 live 实例（僵尸/非当前窗口不在）", async () => {
    stubGamma({ rows: LIVE_PAGE });
    const { events } = await fetchCryptoSurfaceEvents({ facet: "5M", now: NOW });
    expect(events.map((e) => e.id)).toEqual(["btc-cur", "eth-cur"]);
  });
});

describe("拆开的两个端点（ADR-0084 D4）—— 各取所需", () => {
  const now = new Date("2026-07-19T02:00:00Z");

  /** 造一条 5M 权威 live 窗口 DTO（带 seriesSlug + 未来 endDate）。 */
  function window5m(id: string, coin: string): GammaEventDto {
    return {
      ...evDto(id, ["crypto", "up-or-down", coin, "5M"], 5),
      endDate: "2026-07-19T02:05:00Z",
      seriesSlug: `${coin}-5m`,
    };
  }

  const ROLLING = { "5M": [window5m("btc-5m", "bitcoin"), window5m("eth-5m", "ethereum")] };
  const TOTALS = { crypto: 373, daily: 22, bitcoin: 48 };

  it("🔴 events：type=all 时**一发计数请求都不打**（省掉 17 发 pagination）", async () => {
    const urls = stubGamma({ rowsByTag: { ...ROLLING, crypto: PAGE0 }, totals: TOTALS });
    const page = await fetchCryptoSurfaceEvents({ now });
    expect(countUrls(urls)).toEqual([]);
    expect(gridUrls(urls)).toHaveLength(5);
    expect(page.events.length).toBeGreaterThan(0);
  });

  it("🔴 counts：只发 17 计数 + 4 滚动窗口，**没有网格那条成交量 top-N**", async () => {
    const urls = stubGamma({ rowsByTag: { ...ROLLING, crypto: PAGE0 }, totals: TOTALS });
    const { facets } = await fetchCryptoSurfaceCounts({ now });
    expect(countUrls(urls)).toHaveLength(17);
    expect(
      gridUrls(urls)
        .map((u) => new URL(u).searchParams.get("tag_slug"))
        .sort(),
    ).toEqual(["15M", "1H", "4h", "5M"]);
    // 与合并版同值：左项 + 已 collapse 的滚动右项。
    expect(facets["all"]).toBe(373 + 2);
    expect(facets["bitcoin"]).toBe(48 + 1);
    expect(facets["5M"]).toBe(2);
  });

  it("🔴 counts 不认 facet：任意 facet 下计数都是全档真值（缓存能全站共享的前提）", async () => {
    stubGamma({ rowsByTag: { ...ROLLING, crypto: PAGE0, daily: PAGE0 }, totals: TOTALS });
    const all = await fetchCryptoSurfaceCounts({ now });
    // 端点签名里根本没有 facet 参 ⇒ 侧栏选中哪档，返回的都是同一份（这条钉的是签名，不是行为分支）。
    expect(Object.keys(all.facets)).toContain("daily");
    expect(all.facets["daily"]).toBe(22);
  });

  it("counts 选了 type：keyset 拉全宇宙、零计数请求", async () => {
    const urls = stubGamma({ rows: PAGE0 });
    const { facets } = await fetchCryptoSurfaceCounts({ type: "up-or-down", now });
    expect(countUrls(urls)).toEqual([]);
    expect(gridUrls(urls).filter((u) => new URL(u).pathname === "/events/keyset")).toHaveLength(1);
    expect(facets["all"]).toBe(2);
  });

  it("events 的网格随 facet 变、counts 不随（两条 query 的键维差异就来自这里）", async () => {
    stubGamma({ rowsByTag: { ...ROLLING, bitcoin: PAGE0.slice(0, 2) }, totals: TOTALS });
    const btc = await fetchCryptoSurfaceEvents({ facet: "bitcoin", now });
    expect(btc.events.map((e) => e.id)).toEqual(["a", "b", "btc-5m"]);
  });
});
