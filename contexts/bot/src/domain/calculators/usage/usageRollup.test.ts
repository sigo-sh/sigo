import { describe, expect, it } from "vitest";

import { isSubscriptionProvider } from "@sigla/model-access/shell";

import {
  resolveUsageWindow,
  rollupUsage,
  type UsageCompactionSample,
  type UsageRunSample,
} from "./usageRollup";

function run(overrides: Partial<UsageRunSample>): UsageRunSample {
  return {
    botId: "bot-a",
    startedAt: "2026-10-24T08:00:00.000Z",
    modelAccess: "byok",
    provider: "deepseek",
    inputTokens: 100,
    outputTokens: 10,
    cachedTokens: 0,
    costEstimateUsd: "0.1",
    planAllowanceUsd: null,
    ...overrides,
  };
}

function compaction(overrides: Partial<UsageCompactionSample>): UsageCompactionSample {
  return {
    botId: "bot-a",
    createdAt: "2026-10-24T09:00:00.000Z",
    modelAccess: "byok",
    provider: "deepseek",
    inputTokens: 1000,
    outputTokens: 300,
    cachedTokens: 0,
    costEstimateUsd: "0.0045",
    ...overrides,
  };
}

describe("rollupUsage", () => {
  it("按 UTC 日 × bot 归桶，新日在前、同日按 botId；花费十进制求和不出浮点尾差", () => {
    const rollup = rollupUsage(
      [
        run({ costEstimateUsd: "0.1" }),
        run({ startedAt: "2026-10-24T23:59:59.999Z", costEstimateUsd: "0.2", cachedTokens: 40 }),
        run({
          botId: "bot-b",
          startedAt: "2026-10-24T01:00:00.000Z",
          costEstimateUsd: "0.0000018",
        }),
        run({ startedAt: "2026-10-25T00:00:00.000Z", inputTokens: 7, outputTokens: 3 }),
      ],
      [],
      isSubscriptionProvider,
    );
    expect(rollup.buckets).toEqual([
      {
        day: "2026-10-25",
        botId: "bot-a",
        runs: 1,
        inputTokens: 7,
        outputTokens: 3,
        cachedTokens: 0,
        costEstimateUsd: "0.1",
        unpricedRuns: 0,
        compactions: 0,
        unpricedCompactions: 0,
        planRuns: 0,
        planAllowanceUsd: "0",
      },
      {
        day: "2026-10-24",
        botId: "bot-a",
        runs: 2,
        inputTokens: 200,
        outputTokens: 20,
        cachedTokens: 40,
        costEstimateUsd: "0.3",
        unpricedRuns: 0,
        compactions: 0,
        unpricedCompactions: 0,
        planRuns: 0,
        planAllowanceUsd: "0",
      },
      {
        day: "2026-10-24",
        botId: "bot-b",
        runs: 1,
        inputTokens: 100,
        outputTokens: 10,
        cachedTokens: 0,
        costEstimateUsd: "0.0000018",
        unpricedRuns: 0,
        compactions: 0,
        unpricedCompactions: 0,
        planRuns: 0,
        planAllowanceUsd: "0",
      },
    ]);
    expect(rollup.totals).toEqual({
      runs: 4,
      inputTokens: 307,
      outputTokens: 33,
      cachedTokens: 40,
      costEstimateUsd: "0.4000018",
      unpricedRuns: 0,
      compactions: 0,
      unpricedCompactions: 0,
      planRuns: 0,
      planAllowanceUsd: "0",
    });
  });

  it("估不出价的 Run 不当 0 混进花费，单独计数", () => {
    const rollup = rollupUsage(
      [run({ costEstimateUsd: null }), run({ costEstimateUsd: "0.5" })],
      [],
      isSubscriptionProvider,
    );
    expect(rollup.totals.costEstimateUsd).toBe("0.5");
    expect(rollup.totals.unpricedRuns).toBe(1);
    expect(rollup.buckets[0]?.unpricedRuns).toBe(1);
  });

  it("没有 Run：空桶、合计全零", () => {
    expect(rollupUsage([], [], isSubscriptionProvider)).toEqual({
      buckets: [],
      totals: {
        runs: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costEstimateUsd: "0",
        unpricedRuns: 0,
        compactions: 0,
        unpricedCompactions: 0,
        planRuns: 0,
        planAllowanceUsd: "0",
      },
    });
  });
  it("压缩记录同表汇总（ADR-0242 §8）：按创建日 × bot 进同一个桶，token 与花费并进合计，次数单独计", () => {
    const rollup = rollupUsage(
      [run({ costEstimateUsd: "0.1" })],
      [
        compaction({}),
        compaction({ costEstimateUsd: null }),
        compaction({ botId: "bot-b", createdAt: "2026-10-23T23:00:00.000Z" }),
      ],
      isSubscriptionProvider,
    );
    expect(rollup.buckets.map((b) => [b.day, b.botId, b.runs, b.compactions])).toEqual([
      ["2026-10-24", "bot-a", 1, 2],
      ["2026-10-23", "bot-b", 0, 1],
    ]);
    expect(rollup.buckets[0]).toMatchObject({
      inputTokens: 2100,
      outputTokens: 610,
      costEstimateUsd: "0.1045",
      unpricedRuns: 0,
      unpricedCompactions: 1,
      planRuns: 0,
      planAllowanceUsd: "0",
    });
    expect(rollup.totals).toMatchObject({
      runs: 1,
      compactions: 3,
      inputTokens: 3100,
      costEstimateUsd: "0.109",
    });
  });

  it("托管的 Run 与压缩不出美元（ADR-0239 §3）：只计次数和 token，不进花费也不算估不出价", () => {
    const rollup = rollupUsage(
      [run({ modelAccess: "hosted", costEstimateUsd: "0.3" }), run({ costEstimateUsd: "0.1" })],
      [compaction({ modelAccess: "hosted", costEstimateUsd: "0.0045" })],
      isSubscriptionProvider,
    );
    expect(rollup.totals).toEqual({
      runs: 2,
      inputTokens: 1200,
      outputTokens: 320,
      cachedTokens: 0,
      costEstimateUsd: "0.1",
      unpricedRuns: 0,
      compactions: 1,
      unpricedCompactions: 0,
      planRuns: 0,
      planAllowanceUsd: "0",
    });
  });
});

describe("resolveUsageWindow", () => {
  const now = new Date("2026-10-25T13:00:00.000Z");

  it("缺省：含今天的近 7 个 UTC 日，started_at 半开区间到明天零点", () => {
    expect(resolveUsageWindow({}, now)).toEqual({
      ok: true,
      window: {
        from: "2026-10-19",
        to: "2026-10-25",
        fromIso: "2026-10-19T00:00:00.000Z",
        toIso: "2026-10-26T00:00:00.000Z",
      },
    });
  });

  it("只给一端：另一端按 7 日窗口补齐，`to` 不越过今天", () => {
    const fromOnly = resolveUsageWindow({ from: "2026-10-22" }, now);
    expect(fromOnly.ok && [fromOnly.window.from, fromOnly.window.to]).toEqual([
      "2026-10-22",
      "2026-10-25",
    ]);
    const toOnly = resolveUsageWindow({ to: "2026-10-10" }, now);
    expect(toOnly.ok && [toOnly.window.from, toOnly.window.to]).toEqual([
      "2026-10-04",
      "2026-10-10",
    ]);
  });

  it("非法日 / 倒序 / 超过 90 天拒绝", () => {
    expect(resolveUsageWindow({ from: "2026-02-30" }, now)).toEqual({
      ok: false,
      error: "INVALID_DAY",
    });
    expect(resolveUsageWindow({ to: "20261025" }, now)).toEqual({
      ok: false,
      error: "INVALID_DAY",
    });
    expect(resolveUsageWindow({ from: "2026-10-25", to: "2026-10-24" }, now)).toEqual({
      ok: false,
      error: "INVALID_RANGE",
    });
    expect(resolveUsageWindow({ from: "2026-07-28", to: "2026-10-25" }, now).ok).toBe(true);
    expect(resolveUsageWindow({ from: "2026-07-27", to: "2026-10-25" }, now)).toEqual({
      ok: false,
      error: "RANGE_TOO_LONG",
    });
  });
});

describe("rollupUsage · 订阅套餐（ADR-0287 §8）", () => {
  const planRun = (overrides: Partial<UsageRunSample> = {}) =>
    run({
      provider: "opencode_go",
      costEstimateUsd: null,
      planAllowanceUsd: "0.0062328",
      ...overrides,
    });

  it("套餐 Run 的额度单独汇总：不进约花费、不算「无法估价」，与按量付费并存时各记各的", () => {
    const { totals } = rollupUsage(
      [planRun(), planRun({ planAllowanceUsd: "0.0000002" }), run({ costEstimateUsd: "0.1" })],
      [],
      isSubscriptionProvider,
    );
    expect(totals).toMatchObject({
      runs: 3,
      costEstimateUsd: "0.1",
      unpricedRuns: 0,
      planRuns: 2,
      planAllowanceUsd: "0.006233",
    });
  });

  it("套餐响应没给 allowance 的 Run 记入 planRuns，但额度不加（不是 0 美元的承诺）", () => {
    const { totals } = rollupUsage(
      [planRun({ planAllowanceUsd: null })],
      [],
      isSubscriptionProvider,
    );
    expect(totals).toMatchObject({ planRuns: 1, planAllowanceUsd: "0", unpricedRuns: 0 });
  });

  it("套餐的压缩请求算次数与 token，不进 unpricedCompactions", () => {
    const { totals } = rollupUsage(
      [],
      [compaction({ provider: "opencode_go", costEstimateUsd: null })],
      isSubscriptionProvider,
    );
    expect(totals).toMatchObject({ compactions: 1, unpricedCompactions: 0, costEstimateUsd: "0" });
  });

  it("同日同 bot 的桶里套餐与按量付费分开", () => {
    const { buckets } = rollupUsage(
      [planRun(), run({ costEstimateUsd: "0.2" })],
      [],
      isSubscriptionProvider,
    );
    expect(buckets).toHaveLength(1);
    expect(buckets[0]).toMatchObject({
      costEstimateUsd: "0.2",
      planRuns: 1,
      planAllowanceUsd: "0.0062328",
    });
  });
});
