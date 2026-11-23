// @vitest-environment node
/**
 * `edgeCache` —— 盯「命中/未命中语义 + 什么不准进缓存」。
 *
 * Cache API 在 node 池里不存在 ⇒ 用 fake Cache 端口顶（ADR-0051：能低层抓的 bug 不上高层）。
 * 「workerd 里 `caches.default` 真的存得住」那一件低层测不到的事，归 `edgeCache.integration.test.ts`。
 */
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createServerApp } from "../app";
import { emptyGammaResponse } from "../routes/prediction/gammaStub";
import { edgeCache } from "./edgeCache";

/** 最小 Cache 端口：按 URL 串存。真 Cache API 的键也是请求 URL（GET）。 */
function fakeCache(): { cache: Cache; store: Map<string, Response> } {
  const store = new Map<string, Response>();
  const cache = {
    match: (req: RequestInfo | URL) => {
      const key = typeof req === "string" ? req : req instanceof Request ? req.url : String(req);
      const hit = store.get(key);
      return Promise.resolve(hit === undefined ? undefined : hit.clone());
    },
    put: (req: RequestInfo | URL, res: Response) => {
      const key = typeof req === "string" ? req : req instanceof Request ? req.url : String(req);
      store.set(key, res);
      return Promise.resolve();
    },
  } as unknown as Cache;
  return { cache, store };
}

/** 装上 fake `caches.default`，返回它的 store 供断言「存进去的是什么」。 */
function stubCaches(): { store: Map<string, Response> } {
  const { cache, store } = fakeCache();
  vi.stubGlobal("caches", { default: cache });
  return { store };
}

const CACHEABLE = "public, max-age=60, stale-while-revalidate=120";

/** `cache.put` 经 `waitUntil` 落定 ⇒ 显式喂一个（node 池里没有 Worker 宿主）。fake 的 put 同步完成。 */
const EXECUTION_CTX = {
  waitUntil: (promise: Promise<unknown>) => void promise,
} as unknown as Parameters<Hono["request"]>[3];

/** 一个挂了 `edgeCache` 的最小 app + 打点计数的 handler。 */
function appWithHandler(handler: () => Response): {
  send: (url: string) => Promise<Response>;
  calls: () => number;
} {
  let calls = 0;
  const app = new Hono();
  app.get("*", edgeCache, () => {
    calls += 1;
    return handler();
  });
  return {
    send: (url) =>
      Promise.resolve(app.request(new Request(url), undefined, undefined, EXECUTION_CTX)),
    calls: () => calls,
  };
}

/** 可缓存的 200（形状同 `surfaceResponse`）。 */
function cacheableBody(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/json", "cache-control": CACHEABLE },
  });
}

const URL_A = "https://api.sigla.pro/api/prediction/v1/tech/counts";

describe("edgeCache", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("第二发同 URL 不再进 handler，回缓存副本并标 HIT", async () => {
    stubCaches();
    const { send, calls } = appWithHandler(() => cacheableBody('{"n":1}'));

    const first = await send(URL_A);
    const second = await send(URL_A);

    expect(first.headers.get("x-sigla-cache")).toBe("MISS");
    expect(second.headers.get("x-sigla-cache")).toBe("HIT");
    expect(await second.text()).toBe('{"n":1}');
    expect(second.headers.get("cache-control")).toBe(CACHEABLE);
    expect(calls()).toBe(1);
  });

  it("🔴 存进缓存的副本不带命中标记（否则第一个人的 MISS 会被扇给所有后来者）", async () => {
    const { store } = stubCaches();
    const { send } = appWithHandler(() => cacheableBody('{"n":1}'));

    await send(URL_A);

    expect(store.get(URL_A)?.headers.get("x-sigla-cache")).toBeNull();
  });

  it("query 参进缓存键（量化 URL 分桶的前提）", async () => {
    stubCaches();
    const { send, calls } = appWithHandler(() => cacheableBody('{"n":1}'));

    await send(`${URL_A}?type=hourly`);
    await send(`${URL_A}?type=daily`);

    expect(calls()).toBe(2);
  });

  it("非 200 不进缓存（上游 502 抖动别被钉在边缘上扇给所有人）", async () => {
    const { store } = stubCaches();
    const { send, calls } = appWithHandler(
      () => new Response('{"error":"upstream unavailable"}', { status: 502 }),
    );

    await send(URL_A);
    await send(URL_A);

    expect(store.size).toBe(0);
    expect(calls()).toBe(2);
  });

  it("无 `public` 的响应不进缓存（进缓存是显式 opt-in，不是默认）", async () => {
    const { store } = stubCaches();
    const { send } = appWithHandler(() => new Response('{"n":1}', { status: 200 }));

    await send(URL_A);

    expect(store.size).toBe(0);
  });

  it("🔴 带 `Vary` 的响应不进缓存（CF 边缘只认 `Vary: Accept-Encoding`，缓存它就是串源）", async () => {
    const { store } = stubCaches();
    const { send } = appWithHandler(
      () =>
        new Response('{"n":1}', {
          status: 200,
          headers: { "cache-control": CACHEABLE, vary: "Origin" },
        }),
    );

    await send(URL_A);

    expect(store.size).toBe(0);
  });

  it("非 GET 直接放行（写路径永不进共享缓存）", async () => {
    const { store } = stubCaches();
    const app = new Hono();
    app.all("*", edgeCache, () => cacheableBody('{"n":1}'));

    const res = await app.request(new Request(URL_A, { method: "POST" }));

    expect(res.status).toBe(200);
    expect(store.size).toBe(0);
  });

  it("🔴 `/api/prediction/v1/*` 真的挂上了：第二发一发上游都不打（拆端点收益的直接证据）", async () => {
    stubCaches();
    const upstream: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: Request | string) => {
        upstream.push(typeof input === "string" ? input : input.url);
        return emptyGammaResponse(input);
      }),
    );
    const app = createServerApp({ now: () => Date.parse("2026-07-27T10:00:00.000Z") });
    const send = (): Promise<Response> =>
      Promise.resolve(
        app.request(
          new Request("https://api.sigla.pro/api/prediction/v1/tech/counts", {
            headers: { "CF-Connecting-IP": "5.6.7.8" },
          }),
          undefined,
          undefined,
          EXECUTION_CTX,
        ),
      );

    const first = await send();
    const upstreamAfterFirst = upstream.length;
    const second = await send();

    expect(first.headers.get("x-sigla-cache")).toBe("MISS");
    expect(second.headers.get("x-sigla-cache")).toBe("HIT");
    // `/counts` 每发要打 11~24 发 `limit=1` 上游 —— 第二发一发都不打，收敛的就是这些。
    expect(upstreamAfterFirst).toBeGreaterThan(0);
    expect(upstream.length).toBe(upstreamAfterFirst);
  });

  it("运行时没有 Cache API 时透明放行（`*.workers.dev` / node 池）", async () => {
    vi.stubGlobal("caches", undefined);
    const { send, calls } = appWithHandler(() => cacheableBody('{"n":1}'));

    const res = await send(URL_A);

    expect(res.status).toBe(200);
    expect(res.headers.get("x-sigla-cache")).toBeNull();
    expect(calls()).toBe(1);
  });
});
