import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchPredictionSearch } from "./fetchPredictionSearch";

function searchEvent(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    slug: `slug-${id}`,
    title: `Event ${id}`,
    image: null,
    icon: null,
    endDate: "2026-12-31T00:00:00Z",
    volume: 100,
    volume24hr: 10,
    liquidity: 50,
    closed: false,
    new: false,
    createdAt: "2026-01-01T00:00:00Z",
    commentCount: 7,
    markets: [
      {
        id: `market-${id}`,
        conditionId: `condition-${id}`,
        outcomes: '["Yes", "No"]',
        clobTokenIds: '["yes-token", "no-token"]',
        outcomePrices: '["0.6", "0.4"]',
        closed: false,
      },
    ],
    ...overrides,
  };
}

function stubGamma(body: unknown | ((url: URL) => unknown)): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      urls.push(url.toString());
      const responseBody = typeof body === "function" ? body(url) : body;
      return Promise.resolve(
        new Response(JSON.stringify(responseBody), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return urls;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchPredictionSearch", () => {
  it("q 有值走 public-search，并显式关闭 profiles/tags", async () => {
    const urls = stubGamma({
      events: [searchEvent("bitcoin")],
      pagination: { totalResults: 1, hasMore: false },
    });

    const result = await fetchPredictionSearch({
      query: " bitcoin ",
      sort: "vol",
      status: "active",
      locale: "en-US",
    });

    expect(result.events.map((event) => event.id)).toEqual(["bitcoin"]);
    expect(result.total).toBe(1);
    const request = new URL(urls[0]!);
    expect(request.pathname).toBe("/public-search");
    expect(request.searchParams.get("q")).toBe("bitcoin");
    expect(request.searchParams.get("sort")).toBe("volume");
    expect(request.searchParams.get("events_status")).toBe("active");
    expect(request.searchParams.get("search_profiles")).toBe("false");
    expect(request.searchParams.get("search_tags")).toBe("false");
    expect(request.searchParams.get("locale")).toBe("en");
    expect(result.events[0]?.commentCount).toBe(7);
  });

  it("无 q 的 resolved 浏览走 keyset，并把产品排序映射到 Gamma", async () => {
    const urls = stubGamma({
      events: [searchEvent("resolved", { closed: true, endDate: "2026-08-20T00:00:00Z" })],
      next_cursor: "cursor-1",
    });

    const result = await fetchPredictionSearch({ sort: "end", status: "resolved" });

    expect(result.events.map((event) => event.id)).toEqual(["resolved"]);
    expect(result.hasMore).toBe(true);
    const request = new URL(urls[0]!);
    expect(request.pathname).toBe("/events/keyset");
    expect(request.searchParams.get("order")).toBe("endDate");
    expect(request.searchParams.get("ascending")).toBe("true");
    expect(request.searchParams.get("closed")).toBe("true");
    expect(request.searchParams.get("limit")).toBe("100");
  });

  it("上游返回不匹配状态的事件时，ACL 仍在统一结果线上过滤", async () => {
    stubGamma({
      events: [searchEvent("active"), searchEvent("resolved", { closed: true })],
      pagination: { totalResults: 2, hasMore: false },
    });

    const result = await fetchPredictionSearch({ query: "event", status: "active" });

    expect(result.events.map((event) => event.id)).toEqual(["active"]);
    expect(result.total).toBe(2);
  });

  it("public-search 缺少指标时，按 event ID 批量补齐并在补齐后排序", async () => {
    const urls = stubGamma((url: URL) => {
      if (url.pathname === "/public-search") {
        return {
          events: [
            searchEvent("1001", { volume: null, volume24hr: null, liquidity: null }),
            searchEvent("1002", { volume: null, volume24hr: null, liquidity: null }),
          ],
          pagination: { totalResults: 2, hasMore: false },
        };
      }
      return {
        events: [
          searchEvent("1001", { volume: 100, volume24hr: 10, liquidity: 50 }),
          searchEvent("1002", { volume: 200, volume24hr: 20, liquidity: 80 }),
        ],
        next_cursor: null,
      };
    });

    const result = await fetchPredictionSearch({ query: "event", sort: "trend", status: "active" });

    expect(result.events.map((event) => event.id)).toEqual(["1002", "1001"]);
    expect(result.events[0]?.volume).toBe(200);
    expect(result.events[0]?.volume24hr).toBe(20);
    expect(result.events[0]?.liquidity).toBe(80);

    const hydrationRequest = new URL(urls[1]!);
    expect(hydrationRequest.pathname).toBe("/events/keyset");
    expect(hydrationRequest.searchParams.getAll("id")).toEqual(["1001", "1002"]);
    expect(hydrationRequest.searchParams.get("limit")).toBe("2");
  });

  it("public-search 的 market 摘要缺字段时，按 event ID 批量补齐可交易 Market", async () => {
    const urls = stubGamma((url: URL) => {
      if (url.pathname === "/public-search") {
        return {
          events: [
            searchEvent("2001", {
              markets: [
                {
                  id: null,
                  conditionId: null,
                  outcomes: '["Yes", "No"]',
                  clobTokenIds: null,
                  outcomePrices: null,
                  closed: false,
                  active: true,
                },
              ],
            }),
          ],
          pagination: { totalResults: 1, hasMore: false },
        };
      }
      return {
        events: [searchEvent("2001")],
        next_cursor: null,
      };
    });

    const result = await fetchPredictionSearch({ query: "event", status: "active" });

    expect(result.events[0]?.markets?.[0]?.id).toBe("market-2001");
    expect(result.events[0]?.markets?.[0]?.clobTokenIds).toBe('["yes-token", "no-token"]');
    expect(urls.map((url) => new URL(url).pathname)).toEqual(["/public-search", "/events/keyset"]);
  });

  it("指标补数失败时保留搜索结果，但不把缺失值写成 0", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: Request | string) => {
        const url = new URL(typeof input === "string" ? input : input.url);
        urls.push(url.toString());
        if (url.pathname === "/events/keyset")
          return Promise.reject(new Error("metrics unavailable"));
        return Promise.resolve(
          new Response(
            JSON.stringify({
              events: [searchEvent("1003", { volume: null, volume24hr: null, liquidity: null })],
              pagination: { totalResults: 1, hasMore: false },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }),
    );

    const result = await fetchPredictionSearch({ query: "event" });

    expect(result.events).toHaveLength(1);
    expect(result.events[0]?.volume).toBeNull();
    expect(urls.map((url) => new URL(url).pathname)).toEqual(["/public-search", "/events/keyset"]);
  });
});
