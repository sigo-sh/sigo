/**
 * fetchCryptoFacetCounts —— 侧栏全档计数的**服务端左项**（票 03 / ADR-0084 D2）。stub 全局 fetch 黑盒断言：
 * ① 17 档各一发 `/events/pagination`、**全并行**（不许串成瀑布）② 每发的查询形状（两路 AND + 排四滚动 +
 * `limit=1`）③ 从 `pagination.totalResults` 取数（不在顶层）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchCryptoFacetCounts } from "./fetchCryptoFacetCounts";

const NOW = new Date("2026-07-25T13:35:21Z");

/** stub fetch：按 `tag_slug` 回 `totalResults`（缺省 0），记录全部请求 URL。 */
function stubPagination(totalsByTag: Record<string, number> = {}): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      urls.push(url);
      const tag = new URL(url).searchParams.get("tag_slug") ?? "";
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: [],
            pagination: { hasMore: true, totalResults: totalsByTag[tag] ?? 0 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    }),
  );
  return urls;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchCryptoFacetCounts — 查询形状", () => {
  /** 某 tag_slug 那一发的 query。 */
  function queryFor(urls: readonly string[], tagSlug: string): URLSearchParams {
    const hit = urls.find((u) => new URL(u).searchParams.get("tag_slug") === tagSlug);
    expect(hit, `no pagination query for tag_slug=${tagSlug}`).toBeDefined();
    return new URL(hit!).searchParams;
  }

  it("17 档各一发 `/events/pagination`（16 个 curated facet + `all` 走 root tag `crypto`）", async () => {
    const urls = stubPagination();
    await fetchCryptoFacetCounts({ now: NOW });
    expect(urls).toHaveLength(17);
    for (const url of urls) expect(new URL(url).pathname).toBe("/events/pagination");
    for (const slug of ["5M", "4h", "daily", "yearly", "bitcoin", "microstrategy", "pre-market"]) {
      expect(queryFor(urls, slug)).toBeDefined();
    }
    // `all` 没有可直查的 tag_slug ⇒ 直查 root tag（左项 = crypto ∩ 非滚动）。
    expect(queryFor(urls, "crypto")).toBeDefined();
  });

  it("每发都是「两路 AND + 排掉四个滚动 tag + limit=1」", async () => {
    const urls = stubPagination();
    await fetchCryptoFacetCounts({ now: NOW });
    const q = queryFor(urls, "daily");
    // 🔴 `tag_id=21` 不可省：`daily`/`weekly`/`monthly` 是跨垂类 tag，裸 totalResults 污染 1.6×~6.0×。
    expect(q.get("tag_id")).toBe("21");
    // 滚动窗口从服务端整个排掉（右项另从工作集白拿）。
    expect(q.getAll("exclude_tag_id")).toEqual(["102892", "102467", "102175", "102531"]);
    expect(q.get("active")).toBe("true");
    expect(q.get("closed")).toBe("false");
    // 🔴 量化到**10s** 网格（ADR-0084 D5 L0）：同一格内是全站同一组 URL，才吃得到上游缓存；
    // 而这条路径没有 `selectLiveMarkets` 兜底，粗到 60s 会在 cadence 轮换点整批多算。
    expect(NOW.toISOString()).toBe("2026-07-25T13:35:21.000Z");
    expect(q.get("end_date_min")).toBe("2026-07-25T13:35:20.000Z");
    // ⚠️ `limit=0` **不是** count-only 模式（实测回 400 KB）；必须 1。
    expect(q.get("limit")).toBe("1");
  });

  it("从 `pagination.totalResults` 取数（不在顶层）", async () => {
    stubPagination({ crypto: 373, daily: 22, bitcoin: 48 });
    const counts = await fetchCryptoFacetCounts({ now: NOW });
    expect(counts["all"]).toBe(373);
    expect(counts["daily"]).toBe(22);
    expect(counts["bitcoin"]).toBe(48);
    expect(counts["dogecoin"]).toBe(0);
  });

  it("并发取数但有上限 —— 一发未回时已在飞 6 发（不是瀑布，也不是 17 发一起挤）", async () => {
    const urls: string[] = [];
    const held: (() => void)[] = [];
    let gated = true;
    const ok = (): Response =>
      new Response(JSON.stringify({ data: [], pagination: { hasMore: false, totalResults: 1 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    vi.stubGlobal(
      "fetch",
      vi.fn((input: Request | string) => {
        urls.push(typeof input === "string" ? input : input.url);
        // 闸开着时把响应扣住（数「同时在飞几发」）；放行后来的请求立即回话。
        if (!gated) return Promise.resolve(ok());
        return new Promise<Response>((resolve) => held.push(() => resolve(ok())));
      }),
    );
    const pending = fetchCryptoFacetCounts({ now: NOW });
    // 让 ky 走完自己的 async 前置（没有任何一发被 resolve）。
    await new Promise((r) => setTimeout(r, 0));
    // 🔴 6 而非 1：并发在跑（瀑布会是 1）；6 而非 17：限并发是实测更快的那个（见 `COUNT_CONCURRENCY`）。
    expect(urls).toHaveLength(6);

    // 放行后剩下的 11 发要自己接上来（工人领下一个 key），最终 17 档齐全。
    gated = false;
    for (const done of held) done();
    const counts = await pending;
    expect(urls).toHaveLength(17);
    expect(Object.keys(counts)).toHaveLength(17);
  });
});
