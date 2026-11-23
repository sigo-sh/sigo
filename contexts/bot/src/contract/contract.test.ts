import { describe, expect, it } from "vitest";

import { contractProblems } from "@sigla/contract-kit";

import * as contract from "./index";

describe("bot 契约（ADR-0319 §1）", () => {
  it("每个描述符都有样例，且样例合自己的 schema（端点 / WS / RPC）", () => {
    const descriptors = Object.fromEntries(
      Object.entries(contract).filter(
        ([, value]) =>
          typeof value === "object" &&
          value !== null &&
          "kind" in value &&
          ["endpoint", "socket", "rpc"].includes(String(value.kind)),
      ),
    );
    expect(Object.keys(descriptors).length).toBeGreaterThan(20);
    expect(contractProblems(descriptors as never)).toEqual([]);
  });

  it("路由前缀、WS 与第三方回调地址都在 /v1 下（ADR-0319 §3）", () => {
    expect(contract.BOT_API_BASE).toBe("/v1");
    expect(contract.BOT_SOCKET_PATH).toBe("/v1/ws");
    expect(contract.BOT_OAUTH_CALLBACK_PATH).toBe("/v1/connect/callback");
    expect(contract.BOT_TELEGRAM_WEBHOOK_PATH).toBe("/v1/telegram/webhook");
  });

  it("SessionRevokeRpc 宽进：多带的字段剥掉不拒；形状不对（非 UUID 所有者）照拒", () => {
    const { closeSessions } = contract.sessionRevokeRpcContract.methods;
    const userId = "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c";
    expect(closeSessions.input.parse({ userId, sessionIds: ["s"], reason: "logout" })).toEqual({
      userId,
      sessionIds: ["s"],
    });
    expect(closeSessions.input.safeParse({ userId: "x", sessionIds: [] }).success).toBe(false);
  });

  it("WS 帧：客户端帧要有 type、体原样保留；服务端帧宽进（不认识的 type 也解析得过）", () => {
    expect(contract.botChatSocket.clientMessage.safeParse({ id: "1" }).success).toBe(false);
    expect(contract.botChatSocket.clientMessage.parse({ type: "cf_agent_chat_clear" })).toEqual({
      type: "cf_agent_chat_clear",
    });
    expect(contract.botChatSocket.serverMessage.parse({ type: "added_later", x: 1 })).toEqual({
      type: "added_later",
    });
  });
});
