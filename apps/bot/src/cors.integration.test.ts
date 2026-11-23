import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { sessionCan } from "@sigla/bot/server";

import { installKek } from "../tests/testing/ownerKit";

const BASE = "https://bot.testnet.sigla.pro";
const WEB = { token: "c".repeat(43), origin: "https://testnet.sigla.pro" };
const DESKTOP = { token: "e".repeat(43), origin: "app://sigla" };

function call(
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown; base?: string } = {},
) {
  return exports.default.fetch(
    new Request((init.base ?? BASE) + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...init.headers,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function preflight(origin: string, base?: string) {
  return call("/bots", {
    method: "OPTIONS",
    ...(base ? { base } : {}),
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type,sentry-trace,baggage",
    },
  });
}

beforeAll(installKek);
beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
});
afterEach(async () => {
  await env.BOT_CONFIG.delete("paused");
});

describe("CORS 白名单（SIGLA-1813）", () => {
  it.each(["https://testnet.sigla.pro", "app://sigla", "http://localhost:7001"])(
    "白名单 origin %s 的预检 2xx + 回显 origin + 允许 Authorization / Content-Type / Sentry trace 头，不开 credentials",
    async (origin) => {
      const response = await preflight(origin);
      expect(response.status).toBeLessThan(300);
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
      expect(response.headers.get("Access-Control-Allow-Headers")).toMatch(/authorization/i);
      expect(response.headers.get("Access-Control-Allow-Headers")).toMatch(/content-type/i);
      // web 的 Sentry SDK 给 bot 请求加的 trace 头（ADR-0317 §4）。
      expect(response.headers.get("Access-Control-Allow-Headers")).toMatch(/sentry-trace/i);
      expect(response.headers.get("Access-Control-Allow-Headers")).toMatch(/baggage/i);
      expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    },
  );

  it("非白名单 origin：预检与实际请求都不回 ACAO", async () => {
    const pre = await preflight("https://evil.example");
    expect(pre.headers.get("Access-Control-Allow-Origin")).toBeNull();
    const actual = await call("/me", {
      headers: { Origin: "https://evil.example", Authorization: `Bearer ${WEB.token}` },
    });
    expect(actual.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("localhost 开发 origin：按 SIGLA_ENV 放行任意端口，与 Worker 自身 host 无关（ADR-0222）", async () => {
    for (const base of [BASE, "http://localhost:8788"]) {
      const other = await preflight("http://localhost:9999", base);
      expect(other.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:9999");
    }
    const spoofed = await preflight("http://localhost.evil.example");
    expect(spoofed.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("无 Origin 头（mobile 原生）：不回任何 CORS 头，行为不变", async () => {
    const response = await call("/me", { headers: { Authorization: `Bearer ${"a".repeat(43)}` } });
    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("实际请求带 ACAO；鉴权不读 Origin：白名单 origin 无 token 照样 401", async () => {
    const ok = await call("/me", {
      headers: { Origin: WEB.origin, Authorization: `Bearer ${WEB.token}` },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe(WEB.origin);
    const noToken = await call("/me", { headers: { Origin: WEB.origin } });
    expect(noToken.status).toBe(401);
  });
});

describe("web / desktop 会话走通能力表（SIGLA-1813）", () => {
  it.each([WEB, DESKTOP])(
    "$origin：建 bot → 取 ticket → 浏览器 WS 升级 → 确认提案可达 → 删 bot",
    async ({ token, origin }) => {
      const headers = { Origin: origin, Authorization: `Bearer ${token}` };
      const created = await call("/bots", { method: "POST", headers, body: { name: "Web" } });
      expect(created.status).toBe(201);
      const { bot } = await created.json<{ bot: { botId: string } }>();

      const ticketRes = await call("/ws-ticket", {
        method: "POST",
        headers,
        body: { bot: bot.botId },
      });
      expect(ticketRes.status).toBe(201);
      const { ticket } = await ticketRes.json<{ ticket: string }>();
      // 浏览器 WebSocket 握手只带 Origin、没有自定义头；ticket 在 query。
      const ws = await exports.default.fetch(
        new Request(`${BASE}/v1/ws?bot=${bot.botId}&ticket=${ticket}`, {
          headers: { Upgrade: "websocket", Origin: origin },
        }),
      );
      expect(ws.status).toBe(101);
      ws.webSocket?.accept();
      ws.webSocket?.close();

      // confirmProposal 对 web / desktop 放行：不是 403，而是业务态 409（卡不存在）。
      const answer = await call(`/bots/${bot.botId}/approvals/${crypto.randomUUID()}`, {
        method: "POST",
        headers,
        body: { approved: true },
      });
      expect(answer.status).toBe(409);

      const removed = await call(`/bots/${bot.botId}`, { method: "DELETE", headers });
      expect(removed.status).toBe(200);
    },
  );

  it("手机专属能力在 web / desktop 上被能力表拒绝，mobile 放行", () => {
    for (const client of ["web", "desktop"] as const) {
      expect(sessionCan(client, "manageAgentGrant")).toBe(false);
      expect(sessionCan(client, "requestAgentGrant")).toBe(true);
      expect(sessionCan(client, "raisePolicyLimit")).toBe(false);
      expect(sessionCan(client, "confirmProposal")).toBe(true);
    }
    expect(sessionCan("mobile", "manageAgentGrant")).toBe(true);
  });
});
