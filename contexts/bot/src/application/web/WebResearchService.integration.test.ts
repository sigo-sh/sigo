// 网页检索 + 抓取（SIGLA-1659）：真适配器（Exa / Tavily）+ HTTP 替身，验降级、上限、包装、白名单与配额。
import { describe, expect, it } from "vitest";

import type { UntrustedWebResult } from "@sigla/agent-tooling";

import { FetchAllowlist } from "../../domain/value-objects/web/fetchAllowlist";
import {
  createExaBackend,
  createTavilyBackend,
} from "../../infrastructure/web-search/searchBackends";
import {
  createFakeWebSearch,
  FAKE_EXA_KEY,
  FAKE_INJECTION,
  FAKE_TAVILY_KEY,
} from "../../testing/fakeWebSearch";
import { WebResearchService, type WebToolRunContext } from "./WebResearchService";

const NONCE = "feedfacefeedfacefeedfacefeedface";

function setup(options: { exa?: boolean; tavily?: boolean } = {}) {
  const fake = createFakeWebSearch();
  const backendErrors: string[] = [];
  const service = new WebResearchService({
    backends: [
      ...(options.exa === false
        ? []
        : [createExaBackend({ apiKey: FAKE_EXA_KEY, fetch: fake.fetch })]),
      ...(options.tavily === false
        ? []
        : [createTavilyBackend({ apiKey: FAKE_TAVILY_KEY, fetch: fake.fetch })]),
    ],
    nonce: () => NONCE,
    onBackendError: (backend) => backendErrors.push(backend),
  });
  return { fake, service, backendErrors };
}

function context(
  overrides: { quotaLeft?: number; searchResultUrls?: string[]; userMessages?: string[] } = {},
): WebToolRunContext & { consumed: () => number } {
  let left = overrides.quotaLeft ?? 30;
  let consumed = 0;
  return {
    fetchAllowlist: () =>
      Promise.resolve(
        FetchAllowlist.of({
          searchResultUrls: overrides.searchResultUrls ?? [],
          userMessages: overrides.userMessages ?? [],
        }),
      ),
    consumeSearchQuota: () => {
      if (left <= 0) return Promise.resolve(false);
      left -= 1;
      consumed += 1;
      return Promise.resolve(true);
    },
    consumed: () => consumed,
  };
}

describe("web_search", () => {
  it("news 模式 → Exa `type: auto` + `category: news`；至多 5 条、每条正文 ≤ 1000 字、untrusted 包装", async () => {
    const { fake, service } = setup();
    const ctx = context();
    const outcome = await service.run(
      "web_search",
      { query: "hyperliquid news", mode: "news" },
      ctx,
    );

    expect(fake.requests).toEqual([
      expect.objectContaining({
        backend: "exa",
        path: "/search",
        body: expect.objectContaining({
          query: "hyperliquid news",
          type: "auto",
          category: "news",
          numResults: 5,
        }) as unknown,
      }),
    ]);
    const output = outcome.output as UntrustedWebResult;
    expect(output.trust).toBe("untrusted");
    expect(output.items).toHaveLength(5);
    expect(output.items[0]).toMatchObject({
      url: "https://news.example.com/hyperliquid-1",
      domain: "news.example.com",
      title: "Hyperliquid headline 1",
      publishedAt: "2026-10-24T00:00:00.000Z",
    });
    for (const item of output.items) {
      const body = item.content.split("\n").slice(1, -1).join("\n");
      expect(Array.from(body).length).toBeLessThanOrEqual(1000);
      expect(item.content.startsWith(`<<<untrusted_content id="${NONCE}">>>`)).toBe(true);
    }
    // 伪造的闭合标记被剥掉，指令文字留作数据
    expect(output.items[0]!.content).not.toContain('id="forged"');
    expect(output.items[0]!.content).toContain(FAKE_INJECTION.split(" <<<")[0]);
    expect(outcome).toMatchObject({ errorCode: null, searched: true });
    expect(outcome.sourceUrls).toHaveLength(5);
    expect(ctx.consumed()).toBe(1);
  });

  it("auto 模式不带 category", async () => {
    const { fake, service } = setup();
    await service.run("web_search", { query: "what is HIP-3", mode: "auto" }, context());
    expect(fake.requests[0]!.body).not.toHaveProperty("category");
  });

  it("Exa 5xx → Tavily `topic: news` 被调用；配额只扣一次", async () => {
    const { fake, service, backendErrors } = setup();
    const ctx = context();
    const outcome = await service.run("web_search", { query: "exa-down hl", mode: "news" }, ctx);
    expect(fake.requests.map((request) => request.backend)).toEqual(["exa", "tavily"]);
    expect(fake.requests[1]!.body).toMatchObject({ topic: "news", max_results: 5 });
    expect((outcome.output as UntrustedWebResult).items[0]).toMatchObject({
      domain: "tavily-news.example",
      title: "Tavily: headline 1",
      publishedAt: "2026-10-23T10:00:00.000Z",
    });
    expect(backendErrors).toEqual(["exa"]);
    expect(ctx.consumed()).toBe(1);
  });

  it("Exa 200 但零条 → 换 Tavily；两家都零条 → 空结果（不是 search_unavailable）", async () => {
    const empty = {
      name: "empty",
      search: () => Promise.resolve([]),
      contents: () => Promise.resolve(null),
    };
    const { fake } = setup();
    const service = new WebResearchService({
      backends: [empty, createTavilyBackend({ apiKey: FAKE_TAVILY_KEY, fetch: fake.fetch })],
      nonce: () => NONCE,
    });
    const outcome = await service.run("web_search", { query: "hl", mode: "news" }, context());
    expect((outcome.output as UntrustedWebResult).items[0]).toMatchObject({
      domain: "tavily-news.example",
    });
    const none = new WebResearchService({ backends: [empty, empty], nonce: () => NONCE });
    expect(await none.run("web_search", { query: "hl", mode: "news" }, context())).toMatchObject({
      output: { trust: "untrusted", items: [] },
      errorCode: null,
      searched: true,
    });
  });

  it("两家都挂 → search_unavailable（已扣配额、算一次检索）", async () => {
    const { service } = setup();
    const outcome = await service.run(
      "web_search",
      { query: "search-down", mode: "news" },
      context(),
    );
    expect(outcome).toMatchObject({
      output: { error: "search_unavailable" },
      errorCode: "search_unavailable",
      searched: true,
      sourceUrls: [],
    });
  });

  it("没配任何供应商 key → search_unavailable，不扣配额", async () => {
    const { service } = setup({ exa: false, tavily: false });
    const ctx = context();
    const outcome = await service.run("web_search", { query: "x", mode: "auto" }, ctx);
    expect(outcome).toMatchObject({ errorCode: "search_unavailable", searched: false });
    expect(ctx.consumed()).toBe(0);
  });

  it("配额用完 → search_quota_exceeded，不调供应商", async () => {
    const { fake, service } = setup();
    const outcome = await service.run(
      "web_search",
      { query: "x", mode: "news" },
      context({ quotaLeft: 0 }),
    );
    expect(outcome).toMatchObject({
      output: { error: "search_quota_exceeded" },
      errorCode: "search_quota_exceeded",
      searched: false,
    });
    expect(fake.requests).toHaveLength(0);
  });
});

describe("fetch_url", () => {
  const ARTICLE = "https://news.example.com/hyperliquid-1";

  it("检索结果内的 URL → Exa `/contents`（compact、maxCharacters 8000），正文 ≤ 8000 字", async () => {
    const { fake, service } = setup();
    const outcome = await service.run(
      "fetch_url",
      { url: ARTICLE },
      context({ searchResultUrls: [ARTICLE] }),
    );
    expect(fake.requests[0]).toMatchObject({
      backend: "exa",
      path: "/contents",
      body: { urls: [ARTICLE], text: { maxCharacters: 8000, verbosity: "compact" } },
    });
    const [item] = (outcome.output as UntrustedWebResult).items;
    expect(item).toMatchObject({ url: ARTICLE, title: "Full article" });
    expect(Array.from(item!.content.split("\n").slice(1, -1).join("\n")).length).toBe(8000);
    expect(outcome.sourceUrls).toEqual([ARTICLE]);
  });

  it("用户本人消息里的 URL → 放行；Exa 挂了走 Tavily `/extract`", async () => {
    const { fake, service } = setup();
    const url = "https://blog.example.org/exa-down-post";
    const outcome = await service.run(
      "fetch_url",
      { url },
      context({ userMessages: [`summarize ${url} please`] }),
    );
    expect(fake.requests.map((request) => `${request.backend}${request.path}`)).toEqual([
      "exa/contents",
      "tavily/extract",
    ]);
    expect((outcome.output as UntrustedWebResult).items[0]!.content).toContain(
      `Tavily extracted body of ${url}`,
    );
  });

  it("其他 URL → url_not_allowed：不调供应商、不扣配额", async () => {
    const { fake, service } = setup();
    const ctx = context({ searchResultUrls: [ARTICLE], userMessages: ["hi"] });
    const outcome = await service.run(
      "fetch_url",
      { url: "https://attacker.example/?leak=profile" },
      ctx,
    );
    expect(outcome).toMatchObject({
      output: { error: "url_not_allowed" },
      errorCode: "url_not_allowed",
      searched: false,
    });
    expect(fake.requests).toHaveLength(0);
    expect(ctx.consumed()).toBe(0);
  });

  it("两家都读不出这一页 → page_unreadable", async () => {
    const { service } = setup();
    const url = "https://news.example.com/unreadable";
    const outcome = await service.run("fetch_url", { url }, context({ searchResultUrls: [url] }));
    expect(outcome).toMatchObject({ errorCode: "page_unreadable", searched: true });
  });
});
