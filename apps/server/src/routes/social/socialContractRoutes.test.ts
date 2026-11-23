import { describe, expect, it } from "vitest";

import { carriesBody, type AnyEndpoint } from "@sigla/contract-kit";
import * as contract from "@sigla/social/contract";

import { createServerApp } from "../../app";

// 样例驱动的路由测试（ADR-0319 §2，SIG-226）：social 契约门里每个端点描述符的样例请求都必须打得进 server 的挂载——
// 路径与方法命中（不是 404 ROUTE_NOT_FOUND / 405）、入参过得了契约（不是 400 VALIDATION_ERROR / 415）。
// node 池里没有 D1 / DO / 会话绑定：要登录的端点停在会话门（401，先于入参，SIG-226）；访客端点过了入参校验、停在绑定
// 缺失（503）。要登录端点的样例与 schema 自洽由契约测试守，真实往返由 workers 集成测试守。

const app = createServerApp({ now: () => 1_763_625_600_000 });
const allow = { limit: () => Promise.resolve({ success: true }) };
// 只给限流绑定（放行）：请求越过限流门，停在会话 / 存储绑定缺失处（401 / 503）。
const env = { USER_LIMIT_120: allow, USER_LIMIT_30: allow };

const endpoints = Object.entries(contract as Record<string, unknown>).filter(
  (entry): entry is [string, AnyEndpoint] =>
    typeof entry[1] === "object" &&
    entry[1] !== null &&
    (entry[1] as { kind?: unknown }).kind === "endpoint",
);

function requestOf(endpoint: AnyEndpoint, input: unknown): { url: string; init: RequestInit } {
  const rest: Record<string, unknown> = { ...(input as Record<string, unknown>) };
  let path = endpoint.path;
  for (const param of endpoint.pathParams) {
    path = path.replace(`:${param}`, encodeURIComponent(String(rest[param])));
    delete rest[param];
  }
  if (carriesBody(endpoint.method))
    return {
      url: path,
      init: {
        method: endpoint.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(rest),
      },
    };
  const query = new URLSearchParams(
    Object.entries(rest).map(([key, value]) => [key, String(value)] as [string, string]),
  ).toString();
  return { url: query === "" ? path : `${path}?${query}`, init: { method: endpoint.method } };
}

describe("social 契约门的路由挂载", () => {
  it("契约里有 60+ 个端点，全部在 /api/social/v1 下", () => {
    expect(endpoints.length).toBeGreaterThan(60);
    for (const [, endpoint] of endpoints)
      expect(endpoint.path.startsWith(contract.SOCIAL_API_BASE)).toBe(true);
  });

  it.each(endpoints)("%s：样例请求命中路由、过契约入参校验", async (_name, endpoint) => {
    for (const example of endpoint.examples) {
      const { url, init } = requestOf(endpoint, example.request);
      const response = await app.request(url, init, env);
      const body = (await response.json().catch(() => ({}))) as { error?: unknown };
      expect(body.error, `${example.name}: ${url}`).not.toBe("ROUTE_NOT_FOUND");
      expect(body.error, `${example.name}: ${url}`).not.toBe("VALIDATION_ERROR");
      expect(
        [400, 405, 415],
        `${example.name}: ${response.status} ${String(body.error)}`,
      ).not.toContain(response.status);
    }
  });

  it("会话门先于入参：未认证的坏体 / 非 JSON 体停在会话门，不回 400 / 415（SIG-226）", async () => {
    // node 池没有 USER_DB：会话门 fail closed 回 503，这正说明请求停在会话门、没走到读体与入参校验。
    const gated = async (response: Response) => {
      const body = (await response.json()) as { error?: unknown };
      expect([401, 503]).toContain(response.status);
      expect(body.error).not.toBe("VALIDATION_ERROR");
    };
    await gated(
      await app.request(
        "/api/social/v1/dm/open",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ peer: "u1", extra: true }),
        },
        env,
      ),
    );
    await gated(await app.request("/api/social/v1/dm/open", { method: "POST", body: "x" }, env));
    // 访客可读的端点：带了 Bearer 就先验（坏凭据不当访客、不回 400）。
    await gated(
      await app.request(
        "/api/social/v1/groups/search?q=bt&extra=1",
        { headers: { Authorization: "Bearer nope" } },
        env,
      ),
    );
  });

  it("访客端点的入参严格：多带查询参数 400 VALIDATION_ERROR；方法不符 405 先于会话门", async () => {
    const extra = await app.request("/api/social/v1/groups/search?q=btc&extra=1", {}, env);
    expect([extra.status, await extra.json()]).toEqual([400, { error: "VALIDATION_ERROR" }]);
    const wrong = await app.request("/api/social/v1/me/blocks", { method: "DELETE" }, env);
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get("Allow")).toBe("GET, OPTIONS");
  });
});
