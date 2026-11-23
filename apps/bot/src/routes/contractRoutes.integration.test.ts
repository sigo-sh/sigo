import { describe, expect, it } from "vitest";

import * as contract from "@sigla/bot/contract";
import * as connectorsContract from "@sigla/connectors/contract";
import { carriesBody, type AnyEndpoint } from "@sigla/contract-kit";
import * as executionTargetContract from "@sigla/execution-target/contract";
import * as modelAccessContract from "@sigla/model-access/contract";
import * as routinesContract from "@sigla/routines/contract";
import * as skillsContract from "@sigla/skills/contract";

import { createBotApp } from "../app";

// 样例驱动的路由测试（ADR-0319 §2，SIG-228）：bot 契约门里每个端点描述符的样例请求都必须打得进挂载——路径与方法命中（不是 404 /
// 405）、停在会话门（先于读体与入参校验）。这里不给绑定（空 env）：会话门 fail closed 回 503，正说明请求停在会话门；不走会话的
// 桌面认领 / 换票过了入参校验、停在缺失的密钥绑定。样例与 schema 自洽由契约测试守，真实往返由 workers 集成测试守。

const app = createBotApp();
const env = { SIGLA_ENV: "local" };

// apps/bot 挂的全部契约：核心 + 各能力 context（SIG-51 拆分后各住各的 `/contract`）
const MOUNTED = {
  ...contract,
  ...connectorsContract,
  ...executionTargetContract,
  ...modelAccessContract,
  ...routinesContract,
  ...skillsContract,
};

const endpoints = Object.entries(MOUNTED as Record<string, unknown>).filter(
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
        headers: { "Content-Type": "application/json", Authorization: "Bearer token" },
        body: JSON.stringify(rest),
      },
    };
  const query = new URLSearchParams(
    Object.entries(rest).map(([key, value]) => [key, String(value)] as [string, string]),
  ).toString();
  return {
    url: query === "" ? path : `${path}?${query}`,
    init: { method: endpoint.method, headers: { Authorization: "Bearer token" } },
  };
}

describe("bot Worker 契约门的路由挂载", () => {
  it("契约里 95+ 个端点，全部在 /v1 下", () => {
    // ADR-0370 删掉 skill 引用 / 重钉 / 受影响 Routine 等端点，总数由 100+ 降到 99。
    expect(endpoints.length).toBeGreaterThan(95);
    for (const [, endpoint] of endpoints)
      expect(endpoint.path.startsWith(`${contract.BOT_API_BASE}/`)).toBe(true);
  });

  it.each(endpoints)("%s：样例请求命中路由、过不了会话门之前不读体", async (_name, endpoint) => {
    for (const example of endpoint.examples) {
      const { url, init } = requestOf(endpoint, example.request);
      const response = await app.request(url, init, env);
      const body = (await response.json().catch(() => ({}))) as { error?: unknown };
      const where = `${example.name}: ${endpoint.method} ${url} → ${response.status} ${String(body.error)}`;
      expect([404, 405, 400, 415], where).not.toContain(response.status);
      expect(body.error, where).not.toBe("VALIDATION_ERROR");
    }
  });

  it("会话门先于入参：未认证的坏体 / 非 JSON 体不回 400 / 415；方法不符 405 先于会话门", async () => {
    const bad = await app.request("/v1/bots", { method: "POST", body: "x" }, env);
    expect(bad.status).toBe(401);
    const wrong = await app.request("/v1/quota", { method: "DELETE" }, env);
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get("Allow")).toBe("GET, OPTIONS");
  });
});
