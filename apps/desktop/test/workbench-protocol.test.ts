import { describe, expect, test } from "vitest";

import type { OwnerSession } from "../src/companion-client.ts";
import { devContentSecurityPolicy } from "../src/dev-workbench.ts";
import { workbenchHeaders } from "../src/workbench-headers.ts";
import { serveWorkbenchApi } from "../src/workbench-protocol.ts";

// 桌面协议只把字面的 `/api/…` 原样转给本机 Companion（ADR-0014）：页面与本机浏览器一样走同源 `/api`，协议不认
// 电脑段、不改写路径；账号下其他电脑由渲染进程经 Web 的中继客户端打开，主进程不开中继连接。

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
  test("`/api/…` 原样转给 Companion，带查询串，不改写电脑段", async () => {
    const { forwarded, window: current } = window();
    expect((await serveWorkbenchApi(post("/api/terminals?x=1"), current)).status).toBe(200);
    expect(
      (await serveWorkbenchApi(post(`/api/computers/${OTHER}/terminals`), current)).status,
    ).toBe(200);
    expect(forwarded).toEqual(["/api/terminals?x=1", `/api/computers/${OTHER}/terminals`]);
  });

  test("本机认证端点不对渲染进程开放", async () => {
    const { forwarded, window: current } = window();
    expect((await serveWorkbenchApi(post("/api/local/session"), current)).status).toBe(404);
    expect(forwarded).toEqual([]);
  });
});

// SIGO-183（ADR-0017）：桌面的终端画面与输入只走 Rust Host 的端口，主进程不再转发终端字节。
describe("serveWorkbenchApi 不转发终端输出与输入", () => {
  const reference = { environmentId: OTHER, coreId: "core-a", address: "t7" };
  const json = (path: string, body: unknown) =>
    new Request(`sigo-local://workbench${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  test("HTTP 输入接口不转发：按键与尺寸经 Host 端口直达 core", async () => {
    const { forwarded, window: current } = window();
    const reply = await serveWorkbenchApi(
      json("/api/terminal/input", { reference, kind: "data", data: "YQ==" }),
      current,
    );
    expect(reply.status).toBe(404);
    expect(forwarded).toEqual([]);
  });

  test("远程 Host 通道（屏幕差分流与上行）不转发：桌面窗口的画面只走本机 Host 的端口", async () => {
    const { forwarded, window: current } = window();
    const channel = "5d3c2b1a-0f9e-4d8c-b7a6-123456789abc";
    const statuses = [];
    for (const request of [
      json("/api/terminal/screen", { channel }),
      json("/api/terminal/screen/update", {
        channel,
        messages: [{ kind: "release", id: channel }],
      }),
      json("/api/terminal/screen/anything", {}),
    ])
      statuses.push((await serveWorkbenchApi(request, current)).status);
    expect(statuses).toEqual([404, 404, 404]);
    expect(forwarded).toEqual([]);
  });

  test("查看流只转发不带输出的（`output: false`，只有尺寸与控制事件）", async () => {
    const { forwarded, window: current } = window();
    const withOutput = await serveWorkbenchApi(json("/api/observe", { reference }), current);
    const explicit = await serveWorkbenchApi(
      json("/api/observe", { reference, output: true }),
      current,
    );
    const controlOnly = await serveWorkbenchApi(
      json("/api/observe", { reference, background: true, output: false }),
      current,
    );
    expect([withOutput.status, explicit.status, controlOnly.status]).toEqual([404, 404, 200]);
    expect(forwarded).toEqual(["/api/observe"]);
  });

  test("复用通道里打开终端同样要 `output: false`；通道本身与其余更新照常转发", async () => {
    const { forwarded, window: current } = window();
    const open = { kind: "open", channel: "c", subscription: "s", reference };
    const statuses = [
      await serveWorkbenchApi(json("/api/observe/channel", {}), current),
      await serveWorkbenchApi(json("/api/observe/channel/update", open), current),
      await serveWorkbenchApi(
        json("/api/observe/channel/update", { ...open, output: false }),
        current,
      ),
      await serveWorkbenchApi(
        json("/api/observe/channel/update", { kind: "close", channel: "c", subscription: "s" }),
        current,
      ),
    ].map(({ status }) => status);
    expect(statuses).toEqual([200, 404, 200, 200]);
    expect(forwarded).toEqual([
      "/api/observe/channel",
      "/api/observe/channel/update",
      "/api/observe/channel/update",
    ]);
  });

  test("请求体不是 JSON 的查看请求不转发", async () => {
    const { forwarded, window: current } = window();
    const reply = await serveWorkbenchApi(
      new Request("sigo-local://workbench/api/observe", { method: "POST", body: "not json" }),
      current,
    );
    expect(reply.status).toBe(404);
    expect(forwarded).toEqual([]);
  });
});

describe("workbenchHeaders", () => {
  const csp = (service: URL | undefined) =>
    workbenchHeaders(service)["Content-Security-Policy"] ?? "";

  test("配了账号服务：connect-src 在数据通道的回环 WebSocket 外只多放行这个服务的中继 WebSocket 来源", () => {
    expect(csp(new URL("https://sigo.example.com"))).toContain(
      "connect-src 'self' ws://127.0.0.1:* wss://sigo.example.com;",
    );
    expect(csp(new URL("http://127.0.0.1:8787"))).toContain(
      "connect-src 'self' ws://127.0.0.1:* ws://127.0.0.1:8787;",
    );
  });

  test("没有账号服务：只放行数据通道的回环 WebSocket（SIGO-289），不放行任何外部连接", () => {
    expect(csp(undefined)).toContain("connect-src 'self' ws://127.0.0.1:*;");
    expect(csp(undefined)).not.toContain("http");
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
    expect(policy).toContain(
      "connect-src 'self' ws://127.0.0.1:* ws://127.0.0.1:5173 wss://sigo.example.com;",
    );
    expect(policy).not.toContain("https://sigo.example.com");
  });

  test("没有账号服务：只放行数据通道的回环 WebSocket 与 Vite HMR", () => {
    expect(devContentSecurityPolicy(VITE, undefined)).toContain(
      "connect-src 'self' ws://127.0.0.1:* ws://127.0.0.1:5173;",
    );
  });
});
