import { describe, expect, it } from "vitest";

import type { KeyFailure } from "@sigla/agent-tooling";

import { chatKeyBlock } from "./chatKeyBlock";

const SINCE = "2026-11-06T10:42:00.000Z";
const FAILURE: KeyFailure = {
  credentialId: "c",
  provider: "deepseek",
  endpointName: null,
  region: null,
  reason: "out_of_credit",
  since: SINCE,
  chat: true,
  check: false,
  pausedRoutines: 0,
  pausedBotIds: [],
};

describe("chatKeyBlock：自带 key 失效的输入栏阻断", () => {
  it("读模型已知：对话槽在列才阻断，带服务商身份", () => {
    expect(chatKeyBlock("byok", [FAILURE], null)).toEqual({
      reason: "out_of_credit",
      provider: "deepseek",
      endpointName: null,
      since: SINCE,
    });
    expect(chatKeyBlock("byok", [{ ...FAILURE, chat: false, check: true }], null)).toBeNull();
    expect(chatKeyBlock("byok", [], null)).toBeNull();
  });

  it("读模型还不知道：认刚收到的拒绝码，此时点不了名", () => {
    const anonymous = { reason: "invalid_key", provider: null, endpointName: null, since: null };
    expect(chatKeyBlock(undefined, undefined, "invalid_key")).toEqual(anonymous);
    expect(chatKeyBlock("byok", undefined, "invalid_key")).toEqual(anonymous);
    expect(chatKeyBlock(undefined, undefined, "allowance_exhausted")).toBeNull();
  });

  it("修好 key 后读模型不再列它：线程里残留的拒绝码不再锁输入栏", () => {
    expect(chatKeyBlock("byok", [], "invalid_key")).toBeNull();
  });

  it("切回托管即解除，不管凭证和拒绝码", () => {
    expect(chatKeyBlock("hosted", [FAILURE], "invalid_key")).toBeNull();
  });
});
