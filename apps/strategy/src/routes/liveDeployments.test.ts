import { describe, expect, it, vi } from "vitest";

import { EXAMPLE_DEPLOYMENT } from "@sigla/strategy/contract";

import { createStrategyApp } from "../app";
import type { Env } from "../bindings";

const versionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const runConfigId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
function setup(client: "mobile" | "web" | "desktop") {
  const startLiveDeployment = vi.fn(async () => ({
    ok: false,
    error: "live_disabled",
    reasons: [{ code: "live_disabled", message: "Live trading is not enabled" }],
    warnings: [],
  }));
  const startDeployment = vi.fn(async () => ({
    ok: true,
    // 响应按 `createDeploymentEndpoint` 出口自检（SIG-228）：替身给齐契约形状
    deployment: EXAMPLE_DEPLOYMENT,
  }));
  const getByName = vi.fn(() => ({ startLiveDeployment, startDeployment }));
  const env = {
    SIGLA_ENV: "staging",
    // 出参按 `sessionRpcContract` 解析（ADR-0319）：会话替身给齐契约必填字段。
    SERVER: {
      verifySession: async () => ({
        userId: "owner",
        walletAddress: "0x" + "a".repeat(40),
        sessionId: "session-owner",
        client,
      }),
    },
    STRATEGY_OWNER: { getByName },
  } as unknown as Env;
  const app = createStrategyApp();
  const call = (body: object) =>
    app.request(
      "/v1/deployments",
      {
        method: "POST",
        headers: { Authorization: "Bearer token", "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      env,
    );
  return { call, startLiveDeployment, startDeployment, getByName };
}

describe("实盘路由", () => {
  it.each(["mobile", "web", "desktop"] as const)(
    "只传服务端验证的 %s client，不接受请求体自报",
    async (client) => {
      const h = setup(client);
      const request = { mode: "live", versionId, runConfigId };
      const response = await h.call(request);
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        error: "live_disabled",
        reasons: [{ code: "live_disabled" }],
      });
      expect(h.getByName).toHaveBeenCalledWith("owner");
      expect(h.startLiveDeployment).toHaveBeenCalledWith(request, client);
      expect(h.startDeployment).not.toHaveBeenCalled();
      expect((await h.call({ ...request, client: "mobile" })).status).toBe(400);
    },
  );

  it("默认和显式 paper 仍走原来的模拟启动入口", async () => {
    const h = setup("web");
    expect((await h.call({ versionId, runConfigId })).status).toBe(201);
    expect((await h.call({ mode: "paper", versionId, runConfigId })).status).toBe(201);
    expect(h.startDeployment).toHaveBeenCalledTimes(2);
    expect(h.startLiveDeployment).not.toHaveBeenCalled();
  });
});
