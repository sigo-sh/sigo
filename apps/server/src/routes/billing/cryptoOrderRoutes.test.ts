// @vitest-environment node
/**
 * 加密预付 HTTP 面的契约接线：样例请求能过严格入参校验并到达 handler（通道未配置时回 503，而不是 400 / 405），
 * 非法入参 / 方法在 handler 之前被契约门拦下。下单 / 到账语义在 `cryptoPrepay.integration.test.ts`（真 D1）。
 */
import { describe, expect, it } from "vitest";

import { getCryptoOrderEndpoint, placeCryptoOrderEndpoint } from "@sigla/billing/contract";

import { createServerApp } from "../../app";

const app = createServerApp({ now: () => 1_763_539_200_000 });

function send(path: string, init: RequestInit = {}): Promise<Response> {
  return Promise.resolve(
    app.request(
      `https://api.sigla.pro${path}`,
      {
        ...init,
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "10.2.0.1",
          ...init.headers,
        },
      },
      // users 路由的全局限流（`USER_LIMIT_120`）缺失会 fail closed 成 503，先放行它才能验到契约门与 handler。
      { USER_LIMIT_120: { limit: async () => ({ success: true }) } },
    ),
  );
}

describe("加密预付端点 · 契约接线", () => {
  it.each(placeCryptoOrderEndpoint.examples)(
    "下单样例 $name：过入参校验，通道未配置回 503",
    async (example) => {
      const res = await send(placeCryptoOrderEndpoint.path, {
        method: "POST",
        body: JSON.stringify(example.request),
      });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "SERVICE_UNAVAILABLE" });
    },
  );

  it.each(getCryptoOrderEndpoint.examples)(
    "查单样例 $name：过入参校验，通道未配置回 503",
    async (example) => {
      const res = await send(`${placeCryptoOrderEndpoint.path}/${example.request.orderId}`);
      expect(res.status).toBe(503);
    },
  );

  it("会话门先于入参校验（SIG-77）：未认证的坏入参拿不到 400 入参形状，这里 USER_DB 未绑 → 503", async () => {
    for (const body of [
      { priceId: "p", operationId: "nope" },
      { ...placeCryptoOrderEndpoint.examples[0].request, extra: 1 },
    ]) {
      const res = await send(placeCryptoOrderEndpoint.path, {
        method: "POST",
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(503);
      expect(await res.json()).not.toEqual({ error: "VALIDATION_ERROR" });
    }
  });

  it("方法不符 → 405", async () => {
    expect((await send(placeCryptoOrderEndpoint.path, { method: "GET" })).status).toBe(405);
    expect(
      (await send(`${placeCryptoOrderEndpoint.path}/x`, { method: "POST", body: "{}" })).status,
    ).toBe(405);
  });
});
