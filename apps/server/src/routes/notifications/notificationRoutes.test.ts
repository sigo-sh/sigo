import { describe, expect, it } from "vitest";

import {
  notificationCapabilitiesEndpoint,
  openSubscriptionEndpoint,
  revokeSubscriptionEndpoint,
  rotateSubscriptionCredentialEndpoint,
  subscriptionStatusEndpoint,
  updateSubscriptionDeviceEndpoint,
} from "@sigla/notifications/contract";

import { createServerApp } from "../../app";

const app = createServerApp({ now: () => 1000 });
describe("notifications API boundary", () => {
  it("无配置默认关闭，状态不可被共享缓存", async () => {
    const response = await app.request("/api/notifications/v1/capabilities", {}, {});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      enabled: false,
      kinds: { fills: false, bot: false },
      maxFillsAccounts: 5,
      maxAccountsPerDevice: 10,
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("路径命中但方法不符返回 405；关闭时不开通订阅", async () => {
    expect((await app.request("/api/notifications/v1/subscriptions", {}, {})).status).toBe(405);
    expect(
      (
        await app.request(
          "/api/notifications/v1/subscriptions",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(openSubscriptionEndpoint.examples[0].request),
          },
          {},
        )
      ).status,
    ).toBe(503);
    expect(
      (
        await app.request(
          `/api/notifications/v1/subscriptions/${crypto.randomUUID()}`,
          { method: "PUT" },
          {},
        )
      ).status,
    ).toBe(405);
  });

  it("契约门：非 JSON 体 415、多带字段 400 VALIDATION_ERROR、管理端点凭据门先于路径 id 校验", async () => {
    const text = await app.request(
      "/api/notifications/v1/subscriptions",
      { method: "POST", body: "x" },
      {},
    );
    expect(text.status).toBe(415);
    const extra = await app.request(
      "/api/notifications/v1/subscriptions",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...openSubscriptionEndpoint.examples[0].request, extra: 1 }),
      },
      {},
    );
    expect(extra.status).toBe(400);
    expect(await extra.json()).toEqual({ error: "VALIDATION_ERROR" });
    // 管理端点的凭据门（`before`）先于路径 id 校验：未认证 / 未绑库的请求拿不到入参形状（SIG-77）。
    expect(
      (await app.request("/api/notifications/v1/subscriptions/not-a-uuid", {}, {})).status,
    ).toBe(503);
  });

  it("每个描述符的样例请求都打得进路由（过入参校验，到达鉴权门而不是 400/405）", async () => {
    const endpoints = [
      notificationCapabilitiesEndpoint,
      openSubscriptionEndpoint,
      subscriptionStatusEndpoint,
      revokeSubscriptionEndpoint,
      updateSubscriptionDeviceEndpoint,
      rotateSubscriptionCredentialEndpoint,
    ];
    for (const endpoint of endpoints) {
      for (const example of endpoint.examples) {
        const request = example.request as Record<string, unknown>;
        const path = endpoint.path.replace(/:(\w+)/g, (_, name: string) => String(request[name]));
        const rest = Object.fromEntries(
          Object.entries(request).filter(([name]) => !endpoint.pathParams.includes(name)),
        );
        const carriesBody = endpoint.method === "POST";
        const response = await app.request(
          path,
          {
            method: endpoint.method,
            ...(carriesBody
              ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(rest) }
              : {}),
          },
          {},
        );
        expect([400, 405, 415], `${endpoint.method} ${endpoint.path}`).not.toContain(
          response.status,
        );
      }
    }
  });
});
