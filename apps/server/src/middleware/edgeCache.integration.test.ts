/**
 * `edgeCache` × **真 Cache API**（`@cloudflare/vitest-pool-workers`）。
 *
 * 这一层只盖低层唯一测不到的那件事：**workerd 的 `caches.default` 真的把我们的响应存住了**
 * （fake 端口证明不了这个——它是我们自己写的 Map）。命中/未命中语义、什么不准进缓存、
 * `/api/prediction/v1/*` 有没有挂上，全在 `edgeCache.test.ts` 的 node 池（ADR-0051：能低层抓的不上高层）。
 */
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import { edgeCache } from "./edgeCache";

/** 形状同 `surfaceResponse`：可缓存的 200 + `public, max-age=…`。 */
function appCounting(counter: { calls: number }): Hono {
  const hono = new Hono();
  hono.get("*", edgeCache, () => {
    counter.calls += 1;
    return new Response('{"n":1}', {
      status: 200,
      headers: {
        "content-type": "application/json",
        "cache-control": "public, max-age=60, stale-while-revalidate=120",
      },
    });
  });
  return hono;
}

/** 打一发并等 `waitUntil` 落定（`cache.put` 走它，不等就是竞态）。 */
async function send(hono: Hono, url: string): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await hono.request(new Request(url), undefined, undefined, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("edgeCache × 真 caches.default", () => {
  it("第一发存进边缘、第二发由缓存回（handler 只跑一次）", async () => {
    const counter = { calls: 0 };
    const hono = appCounting(counter);
    const url = "https://api.testnet.sigla.pro/api/prediction/v1/tech/counts";

    const first = await send(hono, url);
    const second = await send(hono, url);

    expect(first.headers.get("x-sigla-cache")).toBe("MISS");
    expect(second.headers.get("x-sigla-cache")).toBe("HIT");
    expect(await second.text()).toBe('{"n":1}');
    expect(counter.calls).toBe(1);
  });
});
