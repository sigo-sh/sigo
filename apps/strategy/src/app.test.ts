import { describe, expect, it } from "vitest";

import { carriesBody, type AnyEndpoint } from "@sigla/contract-kit";
import * as contract from "@sigla/strategy/contract";
import { STRATEGY_API_BASE } from "@sigla/strategy/contract";

import { createStrategyApp } from "./app";

describe("apps/strategy 路由表（ADR-0319 §3）", () => {
  it("除 /version 外每条路由都带 /v1", () => {
    const paths = [
      ...new Set(
        createStrategyApp()
          .routes.map((route) => route.path)
          .filter((path) => path !== "/*"),
      ),
    ];
    expect(paths.length).toBeGreaterThan(20);
    expect(
      paths.filter((path) => path !== "/version" && !path.startsWith(`${STRATEGY_API_BASE}/`)),
    ).toEqual([]);
    expect(paths).toEqual(expect.arrayContaining(["/version", `${STRATEGY_API_BASE}/scripts`]));
  });
});

// 样例驱动的路由测试（ADR-0319 §2，SIG-228）：契约门里每个端点描述符的样例请求都必须打得进挂载——路径与方法命中（不是 404 /
// 405）、停在会话门（401，先于读体与入参校验）。样例与 schema 自洽由契约测试守，真实往返由 workers 集成测试守。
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

describe("strategy 契约门的路由挂载", () => {
  const app = createStrategyApp();

  it("34 个端点全部在 /v1 下", () => {
    expect(endpoints).toHaveLength(34);
    for (const [, endpoint] of endpoints)
      expect(endpoint.path.startsWith(`${STRATEGY_API_BASE}/`)).toBe(true);
  });

  it.each(endpoints)("%s：样例请求命中路由、停在会话门", async (_name, endpoint) => {
    for (const example of endpoint.examples) {
      const { url, init } = requestOf(endpoint, example.request);
      const response = await app.request(url, init, {});
      expect([response.status, await response.json()], `${example.name}: ${url}`).toEqual([
        401,
        { error: "SESSION_INVALID" },
      ]);
    }
  });

  it("会话门先于入参：未认证的坏体不回 400 / 415；方法不符 405 先于会话门", async () => {
    const bad = await app.request("/v1/scripts", { method: "POST", body: "x" }, {});
    expect(bad.status).toBe(401);
    const wrong = await app.request("/v1/quota", { method: "DELETE" }, {});
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get("Allow")).toBe("GET, OPTIONS");
  });

  it.each(["PATCH", "DELETE"])("浏览器可预检 %s 策略", async (method) => {
    const origin = "https://testnet.sigla.pro";
    const response = await app.request(
      "/v1/scripts/one",
      { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": method } },
      { SIGLA_ENV: "staging" },
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(response.headers.get("Access-Control-Allow-Methods")?.split(",")).toContain(method);
  });
});

// 最低客户端版本闸的挂载（ADR-0319 §6，SIG-81）：闸本身的规则由 `@sigla/client-version` 测，这里只证「挂对了」。
describe("apps/strategy 最低客户端版本闸", () => {
  const ON = { SIGLA_ENV: "staging", CLIENT_VERSION_NETWORK: "testnet" };
  const send = (path: string, headers: Record<string, string> = {}) =>
    Promise.resolve(createStrategyApp().request(path, { headers }, ON));

  it("不带版本头 → 426，先于会话门；带合格版本头 → 到会话门（401）；/version 豁免", async () => {
    const blocked = await send(`${STRATEGY_API_BASE}/scripts`);
    expect(blocked.status).toBe(426);
    expect(await blocked.json()).toMatchObject({ error: "CLIENT_VERSION_UNSUPPORTED" });
    expect(
      (await send(`${STRATEGY_API_BASE}/scripts`, { "X-Sigla-App-Version": "web/dev" })).status,
    ).toBe(401);
    expect((await send("/version")).status).toBe(200);
  });
});
