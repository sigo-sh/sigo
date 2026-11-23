/**
 * `/api/market/v1/spot-market-caps` × **真 Cache API**（`@cloudflare/vitest-pool-workers`）。
 *
 * 只盖 node 池唯一证不到的那件事：这条路由**真的**被 workerd 的 `caches.default` 存住了
 * ——AC 的「连打两次第二发带 `x-sigla-cache: HIT`」。头形状 / 502 / 405 全在 node 池
 * （ADR-0051：能低层抓的不上高层）。上游只打一次，同时也证明了「缓存省的是上游」。
 */
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createServerApp } from "../../app";

const NOW = 1_784_617_200_000;
const URL_UNDER_TEST = "https://api.testnet.sigla.pro/api/market/v1/spot-market-caps";

async function send(app: ReturnType<typeof createServerApp>, ip: string): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await app.request(
    new Request(URL_UNDER_TEST, { headers: { "CF-Connecting-IP": ip } }),
    undefined,
    {},
    ctx,
  );
  // `cache.put` 走 `waitUntil`，不等就是竞态。
  await waitOnExecutionContext(ctx);
  return res;
}

afterEach(() => vi.unstubAllGlobals());

describe("GET /api/market/v1/spot-market-caps × 真 caches.default", () => {
  it("第一发 MISS 并存进边缘，第二发 HIT 且不再打上游", async () => {
    const upstream = vi.fn(
      () =>
        new Response(JSON.stringify({ bitcoin: { usd_market_cap: 1_558_854_578_413.7 } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", upstream);
    const app = createServerApp({ now: () => NOW });

    // 限流按 IP 计数，两发换 IP 才能确保第二发不是被 429 顶回来的。
    const first = await send(app, "10.1.0.1");
    const second = await send(app, "10.1.0.2");

    expect(first.headers.get("x-sigla-cache")).toBe("MISS");
    expect(second.headers.get("x-sigla-cache")).toBe("HIT");
    await expect(second.json()).resolves.toEqual({
      marketCaps: { BTC: "1558854578413.7" },
    });
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});
