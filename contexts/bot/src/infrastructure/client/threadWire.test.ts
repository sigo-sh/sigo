import { describe, expect, it } from "vitest";

import { messageCreatedAtOf } from "../../domain/value-objects/threadSyncProtocol";
import {
  decodeLoadOlderResult,
  decodeThreadFrame,
  messageEntryOf,
  messageInputOf,
  routineInputOf,
  runSummaryOf,
} from "./threadWire";

const MESSAGE = { id: "a1", role: "assistant", parts: [{ type: "text", text: "hi" }] };
const HIT = {
  conditionIndex: 0,
  kind: "margin_ratio",
  coin: null,
  observed: "0.85",
  threshold: "0.8",
  checkedAt: "2026-11-01T08:00:00.000Z",
  dataTime: "2026-11-01T08:00:00.000Z",
};

describe("decodeThreadFrame", () => {
  it("sigla_thread_sync reset / delta 与 sigla_thread_delta", () => {
    expect(
      decodeThreadFrame({
        type: "sigla_thread_sync",
        mode: "reset",
        messages: [MESSAGE],
        version: 3,
        hasOlder: true,
        readBoundary: null,
      }),
    ).toEqual({
      type: "sigla_thread_sync",
      mode: "reset",
      messages: [MESSAGE],
      version: 3,
      hasOlder: true,
      readBoundary: null,
    });
    expect(
      decodeThreadFrame({
        type: "sigla_thread_sync",
        mode: "delta",
        messages: [],
        version: 0,
        readBoundary: "2026-11-01T08:00:00.000Z",
      }),
    ).toEqual({
      type: "sigla_thread_sync",
      mode: "delta",
      messages: [],
      version: 0,
      readBoundary: "2026-11-01T08:00:00.000Z",
    });
    expect(
      decodeThreadFrame({ type: "sigla_thread_delta", messages: [MESSAGE], version: 9 }),
    ).toEqual({ type: "sigla_thread_delta", messages: [MESSAGE], version: 9 });
  });

  it.each([
    ["别的帧", { type: "cf_agent_chat_messages", messages: [] }],
    ["不是对象", "sigla_thread_delta"],
    ["版本不是非负整数", { type: "sigla_thread_delta", messages: [], version: -1 }],
    [
      "消息缺 parts",
      { type: "sigla_thread_delta", messages: [{ id: "x", role: "user" }], version: 1 },
    ],
    [
      "role 不认识",
      { type: "sigla_thread_delta", messages: [{ ...MESSAGE, role: "tool" }], version: 1 },
    ],
    [
      "reset 缺 hasOlder",
      { type: "sigla_thread_sync", mode: "reset", messages: [], version: 1, readBoundary: null },
    ],
    [
      "mode 不认识",
      { type: "sigla_thread_sync", mode: "full", messages: [], version: 1, readBoundary: null },
    ],
    ["readBoundary 缺省", { type: "sigla_thread_sync", mode: "delta", messages: [], version: 1 }],
  ])("坏形状（%s）→ null", (_label, value) => {
    expect(decodeThreadFrame(value)).toBeNull();
  });
});

describe("decodeLoadOlderResult", () => {
  it("正常 / 坏形状", () => {
    expect(decodeLoadOlderResult({ messages: [MESSAGE], hasOlder: false })).toEqual({
      messages: [MESSAGE],
      hasOlder: false,
    });
    expect(decodeLoadOlderResult({ messages: [MESSAGE] })).toBeNull();
    expect(decodeLoadOlderResult(null)).toBeNull();
  });
});

describe("消息 metadata：Run 摘要 / Routine 输入", () => {
  const RUN = {
    runId: "r1",
    status: "succeeded",
    durationMs: 2500,
    inputTokens: 120,
    outputTokens: 30,
    costUsd: "0.0012",
    toolCount: 2,
    untrustedDomains: null,
    usedSkills: [],
  };

  it("messageEntryOf（SIGLA-2467）：telegram 认出；没有 / 不认识 → app", () => {
    expect(messageEntryOf({ entry: "telegram" })).toBe("telegram");
    expect(messageEntryOf({ entry: "app" })).toBe("app");
    expect(messageEntryOf({ entry: "sms" })).toBe("app");
    expect(messageEntryOf({})).toBe("app");
    expect(messageEntryOf(undefined)).toBe("app");
  });

  it("messageInputOf（SIGLA-2474）：voice 认出；没有 / 不认识 → text", () => {
    expect(messageInputOf({ entry: "telegram", input: "voice" })).toBe("voice");
    expect(messageInputOf({ input: "video" })).toBe("text");
    expect(messageInputOf({})).toBe("text");
    expect(messageInputOf(undefined)).toBe("text");
  });

  it("runSummaryOf：有就解出、没有 / 坏形状 → null", () => {
    expect(runSummaryOf({ run: RUN, approvalReceipts: [] })).toEqual(RUN);
    expect(runSummaryOf({ run: { ...RUN, costUsd: null } })?.costUsd).toBeNull();
    expect(runSummaryOf(undefined)).toBeNull();
    expect(runSummaryOf({ run: { ...RUN, status: "running" } })).toBeNull();
    expect(runSummaryOf({ run: { ...RUN, costUsd: 0.0012 } })).toBeNull();
  });

  it("runSummaryOf：untrustedDomains 数组照收、缺键按 null、坏形状整条 null", () => {
    expect(
      runSummaryOf({ run: { ...RUN, untrustedDomains: ["coindesk.com"] } })?.untrustedDomains,
    ).toEqual(["coindesk.com"]);
    const { untrustedDomains: _omit, ...legacy } = RUN;
    expect(runSummaryOf({ run: legacy })?.untrustedDomains).toBeNull();
    expect(runSummaryOf({ run: { ...RUN, untrustedDomains: [1] } })).toBeNull();
  });

  it("runSummaryOf：usedSkills（SIGLA-2480）照收、缺键按空、坏形状整条 null", () => {
    const used = [{ skillId: "s1", version: 2, label: "Morning Brief" }];
    expect(runSummaryOf({ run: { ...RUN, usedSkills: used } })?.usedSkills).toEqual(used);
    const { usedSkills: _omit, ...legacy } = RUN;
    expect(runSummaryOf({ run: legacy })?.usedSkills).toEqual([]);
    expect(runSummaryOf({ run: { ...RUN, usedSkills: [{ skillId: "s1" }] } })).toBeNull();
  });

  it("messageCreatedAtOf：字符串照收，没有 / 坏形状 → null", () => {
    expect(messageCreatedAtOf({ createdAt: "2026-11-01T08:00:00.000Z" })).toBe(
      "2026-11-01T08:00:00.000Z",
    );
    expect(messageCreatedAtOf({ createdAt: 1 })).toBeNull();
    expect(messageCreatedAtOf(undefined)).toBeNull();
  });

  it("routineInputOf：routineId 可空、hits 可空；载荷只核结构（内容归 routines 解码），不是对象 → null", () => {
    expect(
      routineInputOf({ source: "routine", routine: { routineId: "rt1", hits: [HIT] } }),
    ).toEqual({ routineId: "rt1", hits: [HIT], delivery: null });
    expect(routineInputOf({ routine: { routineId: null, hits: null } })).toEqual({
      routineId: null,
      hits: null,
      delivery: null,
    });
    expect(routineInputOf({ source: "routine" })).toBeNull();
    expect(routineInputOf({ routine: { routineId: "rt1", hits: ["x"] } })).toBeNull();
    expect(routineInputOf({ routine: { routineId: "rt1", hits: { kind: "x" } } })).toBeNull();
  });

  it("routineInputOf：webhook 来件引用原样透传；不是对象 → null", () => {
    const delivery = { deliveryId: "d1", receivedAt: "2026-11-16T08:00:00.000Z" };
    expect(routineInputOf({ routine: { routineId: "rt1", hits: null, delivery } })).toEqual({
      routineId: "rt1",
      hits: null,
      delivery,
    });
    expect(
      routineInputOf({ routine: { routineId: "rt1", hits: null, delivery: "d1" } }),
    ).toBeNull();
  });
});
