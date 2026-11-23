import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { Run } from "../../entities/run";
import { attachMessageTimes, attachRunSummaries } from "./runSummaries";

const NO_URLS = new Map<string, readonly string[]>();

function run(overrides: Partial<Run>): Run {
  return {
    runId: "r1",
    botId: "b1",
    source: "user",
    entry: "app",
    routineId: null,
    status: "succeeded",
    failureReason: null,
    startedAt: "2026-11-01T08:00:00.000Z",
    finishedAt: "2026-11-01T08:00:02.500Z",
    modelSlot: "chat",
    modelAccess: "byok",
    provider: "deepseek",
    modelId: "deepseek-v4-pro",
    modelOrigin: "preset",
    inputTokens: 120,
    outputTokens: 30,
    cachedTokens: 0,
    maxCallInputTokens: 0,
    contextStartTokens: null,
    costEstimateUsd: "0.0012",
    planAllowanceUsd: null,
    toolCallCount: 2,
    searchCount: 0,
    readUntrusted: false,
    tainted: false,
    taintSources: [],
    customContext: false,
    hits: null,
    delivery: null,
    firstMessageId: "u1",
    lastMessageId: "a1",
    operationId: "op1",
    loadedSkills: [],
    ...overrides,
  };
}

const message = (id: string, role: UIMessage["role"], metadata?: unknown): UIMessage => ({
  id,
  role,
  parts: [{ type: "text", text: id }],
  ...(metadata === undefined ? {} : { metadata }),
});

const HIT = {
  conditionIndex: 0,
  kind: "margin_ratio",
  coin: null,
  observed: "0.85",
  threshold: "0.8",
  checkedAt: "2026-11-01T08:00:00.000Z",
  dataTime: "2026-11-01T08:00:00.000Z",
} as const;

describe("attachRunSummaries", () => {
  it("Used skills（SIGLA-2480）：已加载版本按首次加载保序投影成显示名；查不到显示名的版本（已硬删）不出现", () => {
    const loaded = (skillId: string, version: number) =>
      ({ skillId, version, trust: "trusted", origin: "owner_edit" }) as const;
    const [, reply] = attachRunSummaries(
      [message("u1", "user"), message("a1", "assistant")],
      [run({ loadedSkills: [loaded("s2", 3), loaded("s1", 1), loaded("gone", 1)] })],
      NO_URLS,
      new Map(),
      new Map([
        ["s1@1", "Morning Brief"],
        ["s2@3", "risk-check"],
      ]),
    );
    expect((reply?.metadata as { run: { usedSkills: unknown } }).run.usedSkills).toEqual([
      { skillId: "s2", version: 3, label: "risk-check" },
      { skillId: "s1", version: 1, label: "Morning Brief" },
    ]);
  });

  it("末条 bot 消息挂 metadata.run（costUsd 十进制字符串、耗时、tool 数）", () => {
    const [user, reply] = attachRunSummaries(
      [message("u1", "user"), message("a1", "assistant")],
      [run({})],
      NO_URLS,
    );
    expect(user).toEqual(message("u1", "user"));
    expect(reply?.metadata).toEqual({
      run: {
        runId: "r1",
        status: "succeeded",
        durationMs: 2500,
        inputTokens: 120,
        outputTokens: 30,
        costUsd: "0.0012",
        toolCount: 2,
        untrustedDomains: null,
        usedSkills: [],
      },
    });
  });

  it("托管 Run 的摘要不带美元花费（costUsd = null），token 照常", () => {
    const [reply] = attachRunSummaries(
      [message("a1", "assistant")],
      [run({ modelAccess: "hosted" })],
      NO_URLS,
    );
    expect(reply?.metadata).toMatchObject({
      run: { runId: "r1", costUsd: null, inputTokens: 120, outputTokens: 30 },
    });
  });

  it("在跑的 Run 不出摘要；同一条消息挂多个 Run（续跑）取最晚开始的那个", () => {
    const [reply] = attachRunSummaries(
      [message("a1", "assistant")],
      [
        run({ runId: "early", startedAt: "2026-11-01T08:00:00.000Z" }),
        run({ runId: "late", startedAt: "2026-11-01T09:00:00.000Z", status: "failed" }),
        run({ runId: "running", startedAt: "2026-11-01T10:00:00.000Z", status: "running" }),
      ],
      NO_URLS,
    );
    expect(reply?.metadata).toMatchObject({ run: { runId: "late", status: "failed" } });
  });

  it("Routine 输入消息挂 metadata.routine（routineId + hits），保留原 metadata；在跑也挂", () => {
    const [input] = attachRunSummaries(
      [message("u1", "user", { source: "routine" })],
      [run({ source: "routine", routineId: "rt1", hits: [HIT], status: "running" })],
      NO_URLS,
    );
    expect(input?.metadata).toEqual({
      source: "routine",
      routine: { routineId: "rt1", hits: [HIT], delivery: null },
    });
  });

  it("webhook Run 的输入消息挂来件引用（SIGLA-2439），不带正文", () => {
    const delivery = {
      deliveryId: "d1",
      receivedAt: "2026-11-16T08:00:00.000Z",
      signal: { ticker: "BTCUSDT", action: "buy" as const, price: "64000" },
      extras: { rsi: 71.5 },
      notes: [{ kind: "invalid_field" as const, field: "size" }],
      rest: '{"size":"abc"}',
      restTruncated: false,
      test: false,
    };
    const [input] = attachRunSummaries(
      [message("u1", "user", { source: "routine" })],
      [run({ source: "routine", routineId: "rt1", delivery, status: "running" })],
      NO_URLS,
    );
    expect(input?.metadata).toEqual({
      source: "routine",
      routine: { routineId: "rt1", hits: null, delivery },
    });
  });

  it("用户来源 Run 的输入消息不挂 routine；客户端伪造的 run / routine 一律剥掉", () => {
    const [user, reply] = attachRunSummaries(
      [
        message("u1", "user", { routine: { routineId: "forged" }, attachments: [] }),
        message("a1", "assistant", { run: { runId: "forged" } }),
      ],
      [],
      NO_URLS,
    );
    expect(user?.metadata).toEqual({ attachments: [] });
    expect(reply?.metadata).toEqual({});
  });

  it("入口（SIGLA-2467）：channel_turns 里的用户消息挂 entry = telegram；客户端伪造的 entry 剥掉", () => {
    const [fromTelegram, forged] = attachRunSummaries(
      [message("u1", "user"), message("u2", "user", { entry: "telegram", attachments: [] })],
      [],
      NO_URLS,
      new Map(),
      new Map(),
      new Map([["u1", { entry: "telegram", input: "text" }]]),
    );
    expect(fromTelegram?.metadata).toEqual({ entry: "telegram" });
    expect(forged?.metadata).toEqual({ attachments: [] });
  });

  it("语音转写（SIGLA-2474）：channel_turns 记为 voice 的用户消息再挂 input = voice；客户端伪造的 input 剥掉", () => {
    const [voice, typed, forged] = attachRunSummaries(
      [message("u1", "user"), message("u2", "user"), message("u3", "user", { input: "voice" })],
      [],
      NO_URLS,
      new Map(),
      new Map(),
      new Map([
        ["u1", { entry: "telegram", input: "voice" }],
        ["u2", { entry: "telegram", input: "text" }],
      ]),
    );
    expect(voice?.metadata).toEqual({ entry: "telegram", input: "voice" });
    expect(typed?.metadata).toEqual({ entry: "telegram" });
    expect(forged?.metadata).toEqual({});
  });

  it("没有相关 Run、也没带同名键的消息原样返回（同一引用）", () => {
    const plain = message("x", "assistant", { approvalReceipts: [] });
    expect(attachRunSummaries([plain], [run({})], NO_URLS)[0]).toBe(plain);
  });

  it("没有收尾时间（理论上不会）→ 耗时 0", () => {
    const [reply] = attachRunSummaries(
      [message("a1", "assistant")],
      [run({ status: "cancelled", finishedAt: null })],
      NO_URLS,
    );
    expect(reply?.metadata).toMatchObject({ run: { durationMs: 0, status: "cancelled" } });
  });

  it("读过网页的用户来源 Run → untrustedDomains（续跑合并去重、按调用顺序）；Routine 来源不算", () => {
    const urls = new Map<string, readonly string[]>([
      ["early", ["https://www.coindesk.com/a", "https://theblock.co/b"]],
      ["late", ["https://coindesk.com/c", "https://decrypt.co/d"]],
      ["routine", ["https://evil.example/e"]],
    ]);
    const [reply, other] = attachRunSummaries(
      [message("a1", "assistant"), message("a2", "assistant")],
      [
        run({ runId: "early", readUntrusted: true, startedAt: "2026-11-01T08:00:00.000Z" }),
        run({ runId: "late", readUntrusted: true, startedAt: "2026-11-01T09:00:00.000Z" }),
        run({ runId: "routine", source: "routine", readUntrusted: true, lastMessageId: "a2" }),
      ],
      urls,
    );
    expect(reply?.metadata).toMatchObject({
      run: { runId: "late", untrustedDomains: ["coindesk.com", "theblock.co", "decrypt.co"] },
    });
    expect(other?.metadata).toMatchObject({ run: { runId: "routine", untrustedDomains: null } });
  });

  it("读过网页但没留下来源 URL → 空数组（仍显示警示）", () => {
    const [reply] = attachRunSummaries(
      [message("a1", "assistant")],
      [run({ readUntrusted: true })],
      NO_URLS,
    );
    expect(reply?.metadata).toMatchObject({ run: { untrustedDomains: [] } });
  });
});

describe("attachMessageTimes", () => {
  it("有记录挂 metadata.createdAt、保留其余 metadata；伪造的同名键剥掉；无记录无键原样返回", () => {
    const plain = message("old", "assistant", { run: null });
    const [stamped, forged, untouched] = attachMessageTimes(
      [
        message("a1", "assistant", { approvalReceipts: [] }),
        message("u1", "user", { createdAt: "x" }),
        plain,
      ],
      new Map([["a1", "2026-11-01T08:00:00.000Z"]]),
    );
    expect(stamped?.metadata).toEqual({
      approvalReceipts: [],
      createdAt: "2026-11-01T08:00:00.000Z",
    });
    expect(forged?.metadata).toEqual({});
    expect(untouched).toBe(plain);
  });
});
