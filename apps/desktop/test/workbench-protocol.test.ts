import { describe, expect, test } from "vitest";

import type { OwnerSession } from "../src/companion-client.ts";
import { devContentSecurityPolicy } from "../src/dev-workbench.ts";
import { workbenchHeaders } from "../src/workbench-headers.ts";
import { serveWorkbenchApi } from "../src/workbench-protocol.ts";

// 桌面协议只转本机（SIGO-167）：账号下其他电脑由渲染进程经 Web 的中继客户端打开，协议里指向别的电脑的
// `/api/computers/<id>/…` 一律按未知接口拒绝，不转给 Companion，也不在主进程里开中继连接。

const LOCAL = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";
const OTHER = "1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d";

function window() {
  const forwarded: string[] = [];
  const companion = {
    fetch: async ({ path }: { path: string }) => {
      forwarded.push(path);
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    },
  } as unknown as OwnerSession;
  return { forwarded, window: { lifetime: new AbortController(), companion } };
}

function post(path: string) {
  return new Request(`sigo-local://workbench${path}`, { method: "POST", body: "{}" });
}

describe("serveWorkbenchApi", () => {
  test("本机：`/api/…` 与 `/api/computers/<本机>/…` 转给 Companion", async () => {
    const { forwarded, window: current } = window();
    expect(
      (await serveWorkbenchApi(post("/api/terminals"), current, { environmentId: LOCAL })).status,
    ).toBe(200);
    expect(
      (
        await serveWorkbenchApi(post(`/api/computers/${LOCAL}/terminals`), current, {
          environmentId: LOCAL,
        })
      ).status,
    ).toBe(200);
    expect(forwarded).toEqual(["/api/terminals", "/api/terminals"]);
  });

  test("别的电脑：404，不转发", async () => {
    const { forwarded, window: current } = window();
    const reply = await serveWorkbenchApi(post(`/api/computers/${OTHER}/terminals`), current, {
      environmentId: LOCAL,
    });
    expect(reply.status).toBe(404);
    expect(forwarded).toEqual([]);
  });
});

describe("workbenchHeaders", () => {
  const csp = (service: URL | undefined) =>
    workbenchHeaders(service)["Content-Security-Policy"] ?? "";

  test("配了账号服务：connect-src 只多放行这个服务的中继 WebSocket 来源", () => {
    expect(csp(new URL("https://sigo.example.com"))).toContain(
      "connect-src 'self' wss://sigo.example.com;",
    );
    expect(csp(new URL("http://127.0.0.1:8787"))).toContain(
      "connect-src 'self' ws://127.0.0.1:8787;",
    );
  });

  test("没有账号服务：不放行任何外部连接", () => {
    expect(csp(undefined)).not.toContain("connect-src");
    expect(csp(undefined)).toContain("default-src 'self'");
  });

  test("其余指令不变：不放行 https 抓取、内联脚本或外部框架", () => {
    const policy = csp(new URL("https://sigo.example.com"));
    expect(policy).not.toContain("https://sigo.example.com");
    expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(policy).toContain("frame-ancestors 'none'");
  });
});

describe("开发模式 CSP（SIGO-168 × SIGO-167）", () => {
  const VITE = "http://127.0.0.1:5173";

  test("配了账号服务：connect-src 同时放行 Vite HMR 与这个服务的中继 WebSocket，不多别的", () => {
    const policy = devContentSecurityPolicy(VITE, new URL("https://sigo.example.com"));
    expect(policy).toContain("connect-src 'self' ws://127.0.0.1:5173 wss://sigo.example.com;");
    expect(policy).not.toContain("https://sigo.example.com");
  });

  test("没有账号服务：只放行 Vite HMR", () => {
    expect(devContentSecurityPolicy(VITE, undefined)).toContain(
      "connect-src 'self' ws://127.0.0.1:5173;",
    );
  });
});
