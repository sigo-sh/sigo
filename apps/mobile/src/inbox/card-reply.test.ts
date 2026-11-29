import type { InboxPreview, InboxReplyResult, InboxRequest } from "@sigo/terminals/contract";
import { describe, expect, it } from "vitest";

import type { previewInboxRequest, replyInboxRequest } from "../environment-api.ts";
import type { EnvironmentConnection } from "../environment/connection.ts";
import { sendCardReply } from "./card-reply.ts";

const REQUEST: InboxRequest = {
  reference: { environmentId: "env", coreId: "core", address: "t1" },
  createdAt: 1,
  turn: 1,
  blockedAt: 2,
};

const ENVIRONMENT: EnvironmentConnection = {
  id: "env",
  post: () => Promise.reject(new Error("卡内回复测试不直接发请求")),
  device: async () => undefined,
  join: async () => {},
};

const CURRENT: InboxPreview = {
  status: "current",
  tail: ["要继续吗？"],
  agent: null,
};

const STALE: InboxPreview = { status: "superseded", agent: null, handler: null };

function previewOf(value: InboxPreview) {
  return (async () => value) as typeof previewInboxRequest;
}

function sendOf(value: InboxReplyResult, calls: unknown[] = []) {
  return (async (_environment, _request, input) => {
    calls.push(input);
    return value;
  }) as typeof replyInboxRequest;
}

const signal = () => new AbortController().signal;

describe("卡内回复先核对再发送", () => {
  it("请求仍有效才发按键，键原样送出", async () => {
    const calls: unknown[] = [];
    const outcome = await sendCardReply({
      environment: ENVIRONMENT,
      request: REQUEST,
      key: "2",
      signal: signal(),
      preview: previewOf(CURRENT),
      send: sendOf({ status: "sent", agent: null }, calls),
    });
    expect(outcome).toEqual({ kind: "sent" });
    expect(calls).toEqual([{ kind: "key", key: "2" }]);
  });

  it("请求已过期：不进入发送，什么都没送出去", async () => {
    const calls: unknown[] = [];
    const outcome = await sendCardReply({
      environment: ENVIRONMENT,
      request: REQUEST,
      key: "1",
      signal: signal(),
      preview: previewOf(STALE),
      send: sendOf({ status: "sent", agent: null }, calls),
    });
    expect(outcome).toEqual({ kind: "stale", stale: STALE });
    expect(calls).toEqual([]);
  });

  it("发送时请求已过期：报 stale 而不是 sent", async () => {
    const calls: unknown[] = [];
    const handled: InboxReplyResult = { status: "handled", agent: null, handler: null };
    const outcome = await sendCardReply({
      environment: ENVIRONMENT,
      request: REQUEST,
      key: "2",
      signal: signal(),
      preview: previewOf(CURRENT),
      send: sendOf(handled, calls),
    });
    expect(outcome).toEqual({ kind: "stale", stale: handled });
    expect(calls).toEqual([{ kind: "key", key: "2" }]);
  });

  it("核对成功后信号已中止：不发送任何字节", async () => {
    const calls: unknown[] = [];
    const controller = new AbortController();
    const outcome = await sendCardReply({
      environment: ENVIRONMENT,
      request: REQUEST,
      key: "enter",
      signal: controller.signal,
      preview: async () => {
        controller.abort();
        return CURRENT;
      },
      send: sendOf({ status: "sent", agent: null }, calls),
    });
    expect(outcome).toEqual({ kind: "failed" });
    expect(calls).toEqual([]);
  });

  it("核对失败：报 failed，不进入发送", async () => {
    const calls: unknown[] = [];
    const outcome = await sendCardReply({
      environment: ENVIRONMENT,
      request: REQUEST,
      key: "1",
      signal: signal(),
      preview: async () => {
        throw new Error("offline");
      },
      send: sendOf({ status: "sent", agent: null }, calls),
    });
    expect(outcome).toEqual({ kind: "failed" });
    expect(calls).toEqual([]);
  });

  it("发送结果未知：报 unconfirmed，交给用户核对而不是自动重发", async () => {
    const outcome = await sendCardReply({
      environment: ENVIRONMENT,
      request: REQUEST,
      key: "enter",
      signal: signal(),
      preview: previewOf(CURRENT),
      send: async () => {
        throw new Error("timeout");
      },
    });
    expect(outcome).toEqual({ kind: "unconfirmed" });
  });
});
