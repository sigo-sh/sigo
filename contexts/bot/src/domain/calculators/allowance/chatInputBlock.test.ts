import { describe, expect, it } from "vitest";

import type { KeyFailure } from "@sigla/agent-tooling";

import type { ModelAccessView } from "../../value-objects/chatProtocol";
import { chatInputBlock } from "./chatInputBlock";

const RESETS_AT = "2026-11-05T00:00:00.000Z";
const SINCE = "2026-11-05T10:42:00.000Z";

function failure(chat: boolean, check: boolean, provider: KeyFailure["provider"]): KeyFailure {
  return {
    credentialId: provider,
    provider,
    endpointName: null,
    region: null,
    reason: "invalid_key",
    since: SINCE,
    chat,
    check,
    pausedRoutines: 1,
    pausedBotIds: ["b"],
  };
}

function view(
  mode: "hosted" | "byok",
  exhausted: boolean,
  hostedUnavailable = false,
): ModelAccessView {
  return {
    mode,
    hostedUnavailable,
    usage: {
      usedRatio: exhausted ? "1" : "0.3",
      exhausted,
      resetsAt: RESETS_AT,
      starterExpiresAt: null,
      routinesPausedUntil: null,
      history: [],
      computerRunSecondsToday: null,
    },
  };
}

describe("chatInputBlock：输入栏阻断裁决", () => {
  it("BYOK key 失效 → key 阻断；托管耗尽 → 额度阻断；都没有 → null", () => {
    expect(chatInputBlock(view("byok", false), [failure(true, false, "anthropic")], null)).toEqual({
      kind: "key",
      reason: "invalid_key",
      provider: "anthropic",
      endpointName: null,
      since: SINCE,
    });
    expect(chatInputBlock(view("hosted", true), null, null)).toEqual({
      kind: "allowance",
      resetsAt: RESETS_AT,
    });
    expect(chatInputBlock(view("hosted", false), null, null)).toBeNull();
  });

  it("读模型未刷新时两个拒绝码都可能在：key 失效优先", () => {
    expect(chatInputBlock(undefined, undefined, "out_of_credit")).toEqual({
      kind: "key",
      reason: "out_of_credit",
      provider: null,
      endpointName: null,
      since: null,
    });
    expect(chatInputBlock(undefined, undefined, "allowance_exhausted")).toEqual({
      kind: "allowance",
      resetsAt: null,
    });
  });
});

describe("chatInputBlock：按槽判定（ADR-0241 §2）", () => {
  const byok = view("byok", false);

  it("只有巡检槽失效：输入栏照常可用", () => {
    expect(chatInputBlock(byok, [failure(false, true, "deepseek")], null)).toBeNull();
  });

  it("只有对话槽失效：锁输入，点名对话槽那家", () => {
    expect(chatInputBlock(byok, [failure(true, false, "anthropic")], null)).toMatchObject({
      kind: "key",
      provider: "anthropic",
    });
  });

  it("两个槽同时失效（共用或各一把）：锁输入，点名对话槽那家", () => {
    expect(chatInputBlock(byok, [failure(true, true, "deepseek")], null)).toMatchObject({
      kind: "key",
      provider: "deepseek",
    });
    expect(
      chatInputBlock(
        byok,
        [failure(false, true, "deepseek"), failure(true, false, "anthropic")],
        null,
      ),
    ).toMatchObject({ kind: "key", provider: "anthropic" });
  });

  it("修好后自动解锁：读模型不再列它，线程里残留的拒绝码也不锁", () => {
    expect(chatInputBlock(byok, [], "invalid_key")).toBeNull();
  });

  it("不静默回落：对话槽失效时不因托管额度状态改走别的卡，也不放行", () => {
    expect(
      chatInputBlock(view("byok", true, true), [failure(true, false, "anthropic")], null),
    ).toMatchObject({ kind: "key" });
  });
});

describe("chatInputBlock：托管熔断（busy，稿 web-bot-chat / mobile-bot-chat · allowance=busy）", () => {
  it("托管 + 熔断 → busy 阻断；BYOK 不受影响", () => {
    expect(chatInputBlock(view("hosted", false, true), null, null)).toEqual({ kind: "busy" });
    expect(chatInputBlock(view("byok", false, true), [], null)).toBeNull();
  });

  it("额度耗尽优先于熔断：熔断解除也救不了今天，耗尽卡给的重置时刻更准", () => {
    expect(chatInputBlock(view("hosted", true, true), null, null)).toEqual({
      kind: "allowance",
      resetsAt: RESETS_AT,
    });
  });

  it("读模型已知时以它为准（熔断解除即解锁，哪怕线程里还留着拒绝码）；未知时认 hosted_unavailable 拒绝码", () => {
    expect(chatInputBlock(view("hosted", false, false), null, "hosted_unavailable")).toBeNull();
    expect(chatInputBlock(undefined, undefined, "hosted_unavailable")).toEqual({ kind: "busy" });
  });
});
