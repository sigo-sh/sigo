import { describe, expect, it } from "vitest";

import { groupUsageByDay } from "../../application/client/usageModel";

const TOTALS = {
  runs: 2,
  inputTokens: 1200,
  outputTokens: 80,
  cachedTokens: 1000,
  costEstimateUsd: "0.0042",
  unpricedRuns: 0,
  compactions: 0,
  unpricedCompactions: 0,
  planRuns: 0,
  planAllowanceUsd: "0",
};

function bucket(day: string, botId: string) {
  return { ...TOTALS, day, botId, botName: `Bot ${botId}` };
}

describe("groupUsageByDay", () => {
  it("按日分段、保留服务端顺序", () => {
    const days = groupUsageByDay([
      bucket("2026-10-25", "a"),
      bucket("2026-10-25", "b"),
      bucket("2026-10-23", "a"),
    ]);
    expect(days.map((day) => [day.day, day.buckets.map((b) => b.botId)])).toEqual([
      ["2026-10-25", ["a", "b"]],
      ["2026-10-23", ["a"]],
    ]);
  });
});
