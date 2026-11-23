import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { EXECUTION_API_BASE } from "@sigla/trade-execution/contract";

import { createExecutionApp } from "./app";

// 最低客户端版本闸在 execution 的挂载（ADR-0319 §6）：闸本身的规则由 `@sigla/client-version` 测，这里只证「挂对了」。
// 集成项目在 vitest 配置里把闸关成 `off`，本文件按请求把它开回 testnet。
const ON = { ...env, CLIENT_VERSION_NETWORK: "testnet" };
const SELF = "https://execution.testnet.sigla.pro";

function send(path: string, init: RequestInit = {}): Promise<Response> {
  return Promise.resolve(createExecutionApp().request(`${SELF}${path}`, init, ON));
}

describe("execution 的最低客户端版本闸", () => {
  it("不带版本头 → 426，先于会话门；带合格版本头 → 放过闸到会话门（401）", async () => {
    const blocked = await send(`${EXECUTION_API_BASE}/trading-policy`);
    expect(blocked.status).toBe(426);
    expect(await blocked.json()).toMatchObject({ error: "CLIENT_VERSION_UNSUPPORTED" });
    const passed = await send(`${EXECUTION_API_BASE}/trading-policy`, {
      headers: { "X-Sigla-App-Version": "ios/1.0.0" },
    });
    expect(passed.status).toBe(401);
  });

  it("低于 testnet 线的版本 → 426 并报出线", async () => {
    const blocked = await send(`${EXECUTION_API_BASE}/trading-policy`, {
      headers: { "X-Sigla-App-Version": "ios/0.0.1" },
    });
    expect(blocked.status).toBe(426);
    expect(await blocked.json()).toMatchObject({ platform: "ios" });
  });

  it("豁免：/version；CORS 预检放行版本头", async () => {
    expect((await send("/version")).status).toBe(200);
    const preflight = await send(`${EXECUTION_API_BASE}/trading-policy`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://testnet.sigla.pro",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "x-sigla-app-version",
      },
    });
    expect(preflight.headers.get("Access-Control-Allow-Headers") ?? "").toMatch(
      /X-Sigla-App-Version/i,
    );
  });
});
