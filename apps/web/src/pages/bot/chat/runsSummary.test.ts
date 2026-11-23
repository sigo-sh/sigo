import { describe, expect, it } from "vitest";

import type { RunView } from "@sigla/bot";

import { runsToday } from "./runsSummary";

const NOW = Date.parse("2026-10-30T12:00:00");

function run(patch: Partial<RunView>): RunView {
  return {
    runId: "r",
    source: "user",
    routineId: null,
    status: "succeeded",
    failureReason: null,
    startedAt: "2026-10-30T09:00:00",
    finishedAt: null,
    modelSlot: "chat",
    provider: "deepseek",
    modelId: "m",
    inputTokens: 100,
    outputTokens: 20,
    cachedTokens: 0,
    costEstimateUsd: "0.001",
    planAllowanceUsd: null,
    toolCallCount: 0,
    searchCount: 0,
    readUntrusted: false,
    toolCalls: [],
    hits: null,
    firstMessageId: null,
    lastMessageId: null,
    ...patch,
  };
}

describe("runsToday", () => {
  it("只合计今天的 Run，花费走 BigNumber 累加", () => {
    const result = runsToday(
      [run({}), run({ costEstimateUsd: "0.002" }), run({ startedAt: "2026-10-29T09:00:00" })],
      NOW,
    );
    expect(result.tokens).toBe(240);
    expect(result.cost?.toFixed()).toBe("0.003");
  });
  it("估不出价的 Run 不计入花费；全估不出 → null", () => {
    expect(runsToday([run({ costEstimateUsd: null })], NOW)).toMatchObject({
      tokens: 120,
      cost: null,
    });
    expect(runsToday([], NOW)).toEqual({ tokens: 0, cost: null });
  });
});
