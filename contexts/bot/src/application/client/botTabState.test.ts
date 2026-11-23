import { describe, expect, it } from "vitest";

import type { KeyFailure } from "@sigla/agent-tooling";

import { botOwnerOf, resolveBotTabState, type BotTabInputs } from "./botTabState";

const USER = "f8b15865-0000-4000-8000-000000000001";
const READY: BotTabInputs = {
  identity: "account",
  nativeLoginAvailability: "ready",
  session: { userId: USER },
  access: { status: "ok", ownerStatus: "active", purgeAt: null, keyFailures: [] },
  localReady: true,
  sessionFailed: false,
};

const KEY_FAILURE: KeyFailure = {
  credentialId: "c1",
  provider: "deepseek",
  endpointName: null,
  region: null,
  reason: "invalid_key",
  since: "2026-11-06T10:42:00.000Z",
  chat: true,
  check: false,
  pausedRoutines: 1,
  pausedBotIds: ["b1"],
};

describe("resolveBotTabState（SIGLA-1623 五态优先级）", () => {
  it("身份未定 ⇒ 加载，不闪登录 CTA", () => {
    expect(resolveBotTabState({ ...READY, identity: "pending" })).toEqual({ kind: "loading" });
  });

  it("① 未登录 ⇒ guest，压过其余一切输入", () => {
    expect(resolveBotTabState({ ...READY, identity: "guest", session: undefined })).toEqual({
      kind: "guest",
    });
  });

  it("可签钱包没有会话 ⇒ 使用当前钱包继续；Android（platform）/ iOS mainnet（network）分别给出原因", () => {
    expect(resolveBotTabState({ ...READY, session: null, access: undefined })).toEqual({
      kind: "signIn",
    });
    expect(
      resolveBotTabState({
        ...READY,
        session: null,
        nativeLoginAvailability: "platform",
        access: undefined,
      }),
    ).toEqual({ kind: "unavailable", reason: "platform" });
    expect(
      resolveBotTabState({
        ...READY,
        session: null,
        nativeLoginAvailability: "network",
        access: undefined,
      }),
    ).toEqual({ kind: "unavailable", reason: "network" });
  });

  it("读本机会话失败 ⇒ 可重试的错误，不当「还在读」一直留白", () => {
    expect(resolveBotTabState({ ...READY, session: undefined, sessionFailed: true })).toEqual({
      kind: "accessError",
    });
  });

  it("读会话 / /me 中 ⇒ 加载；/me 读失败 ⇒ 可重试的错误，不伪装成维护中", () => {
    expect(resolveBotTabState({ ...READY, session: undefined })).toEqual({ kind: "loading" });
    expect(resolveBotTabState({ ...READY, access: undefined, localReady: false })).toEqual({
      kind: "loading",
    });
    // `/me` 不挡首帧（ADR-0240）：本机快照读完还没响应 ⇒ 已是对话态，判定在后台对账
    expect(resolveBotTabState({ ...READY, access: undefined })).toEqual({
      kind: "chat",
      userId: USER,
      keyFailures: null,
    });
    expect(resolveBotTabState({ ...READY, access: "error" })).toEqual({ kind: "accessError" });
  });

  it("全局暂停 ⇒ 维护中", () => {
    expect(resolveBotTabState({ ...READY, access: { status: "paused" } })).toEqual({
      kind: "paused",
    });
  });

  it("没有自带 key（托管模型，ADR-0239 §9）与有凭证一样直接进对话", () => {
    expect(
      resolveBotTabState({
        ...READY,
        access: { status: "ok", ownerStatus: "active", purgeAt: null, keyFailures: null },
      }),
    ).toEqual({ kind: "chat", userId: USER, keyFailures: null });
    expect(resolveBotTabState(READY)).toEqual({
      kind: "chat",
      userId: USER,
      keyFailures: [],
    });
  });

  it("凭证失效（invalid_key / out_of_credit）仍进对话，失效列表带给失效卡", () => {
    expect(
      resolveBotTabState({
        ...READY,
        access: {
          status: "ok",
          ownerStatus: "active",
          purgeAt: null,
          keyFailures: [KEY_FAILURE],
        },
      }),
    ).toEqual({ kind: "chat", userId: USER, keyFailures: [KEY_FAILURE] });
  });

  it("会话被服务端判失效 ⇒ 清理完成前保持加载", () => {
    expect(resolveBotTabState({ ...READY, access: { status: "session_invalid" } })).toEqual({
      kind: "loading",
    });
  });
});

describe("botOwnerOf", () => {
  it("开通态给 user_id；过渡态未定；用不了 bot 的态为 null", () => {
    expect(botOwnerOf({ kind: "chat", userId: USER, keyFailures: [] })).toBe(USER);
    expect(botOwnerOf({ kind: "signIn" })).toBeUndefined();
    expect(botOwnerOf({ kind: "paused" })).toBeNull();
  });
});
