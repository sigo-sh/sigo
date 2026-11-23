import { afterEach, describe, expect, it, vi } from "vitest";

import { FetchAllowlist } from "@sigla/bot/server";
import { FAKE_EXA_KEY, handleFakeWebSearchRequest } from "@sigla/bot/testing";

import type { Env } from "../bindings";
import { BotMetrics, type MetricsSink } from "./metrics";
import { createWebResearchService } from "./webSearch";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createWebResearchService × search_call 指标（SIGLA-1665）", () => {
  it("每次供应商调用记一条 search_call（供应商 + tool + 成败）", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      return (
        (await handleFakeWebSearchRequest(request)) ?? new Response("unknown", { status: 599 })
      );
    });
    const points: Parameters<MetricsSink["writeDataPoint"]>[0][] = [];
    const metrics = new BotMetrics(
      { writeDataPoint: (point) => points.push(point) },
      () => "user-1",
      () => "HKG",
    );
    const service = createWebResearchService(
      { EXA_API_KEY: FAKE_EXA_KEY } as unknown as Env,
      metrics,
    );
    const outcome = await service.run(
      "web_search",
      { query: "hyperliquid news", mode: "news" },
      {
        fetchAllowlist: async () => FetchAllowlist.of({ searchResultUrls: [], userMessages: [] }),
        consumeSearchQuota: async () => true,
      },
    );
    expect(outcome.searched).toBe(true);
    expect(points.map((point) => point.blobs)).toEqual([["search_call", "exa", "web_search"]]);
    expect(points[0]?.doubles).toEqual([1]);
  });
});
