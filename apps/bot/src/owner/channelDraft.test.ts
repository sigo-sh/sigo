// Telegram 流式草稿的节奏（SIGLA-2469，ADR-0306 §8）：开头占位、节流、30 秒过期前刷新、429 按 retry_after 推迟、落定后不再推。
// https://core.telegram.org/bots/api#sendmessagedraft
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TelegramBotApi, TelegramDraftOutcome } from "@sigla/connectors/server";

import { draftIdOf, TelegramDraftStream } from "./channelDraft";

const RUN_ID = "0000002a-1111-4222-8333-444455556666";

function fakeApi(outcomes: TelegramDraftOutcome[] = []) {
  const calls: { text: string; at: number; canStop: boolean | undefined }[] = [];
  const api = {
    sendMessageDraft: (_chat: string, draft: { text: string; canStop?: boolean }) => {
      calls.push({ text: draft.text, at: Date.now(), canStop: draft.canStop });
      return Promise.resolve(outcomes.shift() ?? { kind: "sent" as const });
    },
  } as unknown as TelegramBotApi;
  return { api, calls };
}

function stream(api: TelegramBotApi) {
  return new TelegramDraftStream({
    api,
    chatId: "4242",
    messageThreadId: 77,
    runId: RUN_ID,
    botId: "bot-1",
    timing: { minIntervalMs: 1_000, refreshMs: 20_000 },
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TelegramDraftStream", () => {
  it("draft id 由 Run id 稳定导出、非零", () => {
    expect(draftIdOf(RUN_ID)).toBe(42);
    expect(draftIdOf(RUN_ID)).toBe(draftIdOf(RUN_ID));
    expect(draftIdOf("00000000-0000-4000-8000-000000000000")).toBe(1);
  });

  it("开头立即推空草稿（Thinking… 占位，带停止按钮）；之后的增量按 1 秒节流合并", async () => {
    const { api, calls } = fakeApi();
    const draft = stream(api);
    draft.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([{ text: "", at: 0, canStop: true }]);

    draft.update({ kind: "delta", text: "Echo:" });
    draft.update({ kind: "delta", text: " **hi**" });
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.at(-1)).toMatchObject({ text: "Echo: hi", at: 1_000 });

    // 落盘全文覆盖之前的增量
    draft.update({ kind: "persisted", text: "Step one." });
    draft.update({ kind: "delta", text: " More" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls.at(-1)?.text).toBe("Step one. More");
    await draft.close();
  });

  it("内容不变也在 20 秒后重推（草稿 30 秒过期）", async () => {
    const { api, calls } = fakeApi();
    const draft = stream(api);
    draft.start();
    draft.update({ kind: "delta", text: "thinking hard" });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([{ text: "thinking hard", at: 0, canStop: true }]);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    expect(calls.at(-1)).toMatchObject({ text: "thinking hard", at: 20_000 });
    await draft.close();
  });

  it("429 → 按 retry_after 推迟下一次", async () => {
    const { api, calls } = fakeApi([
      { kind: "sent" },
      { kind: "rate_limited", retryAfterSeconds: 5 },
    ]);
    const draft = stream(api);
    draft.start();
    await vi.advanceTimersByTimeAsync(0);
    draft.update({ kind: "delta", text: "a" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toHaveLength(2);
    draft.update({ kind: "delta", text: "b" });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.at(-1)).toMatchObject({ text: "ab", at: 6_000 });
    await draft.close();
  });

  it("close 之后不再推（包括刷新与迟到的增量）", async () => {
    const { api, calls } = fakeApi();
    const draft = stream(api);
    draft.start();
    await vi.advanceTimersByTimeAsync(0);
    await draft.close();
    draft.update({ kind: "delta", text: "late" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
  });
  it("草稿撞 403（所有者拉黑了 bot）→ 回调 onBlocked 一次、之后不再推", async () => {
    const { api, calls } = fakeApi([{ kind: "blocked" }]);
    const onBlocked = vi.fn();
    const draft = new TelegramDraftStream({
      api,
      chatId: "4242",
      messageThreadId: 77,
      runId: RUN_ID,
      botId: "bot-1",
      timing: { minIntervalMs: 1_000, refreshMs: 20_000 },
      onBlocked,
    });
    draft.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(onBlocked).toHaveBeenCalledTimes(1);
    draft.update({ kind: "delta", text: "more" });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toHaveLength(1);
    expect(onBlocked).toHaveBeenCalledTimes(1);
    await draft.close();
  });
});
