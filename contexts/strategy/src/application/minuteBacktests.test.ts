import { DatabaseSync } from "node:sqlite";
import { runInThisContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { TIMEFRAME_MS, type Timeframe } from "../domain/value-objects/timeframe";
import { SAMPLE_MINUTE_RANGE } from "../infrastructure/archive/sampleArchive";
import { createBacktestDetailsStore } from "../infrastructure/backtests/backtestDetailsStore";
import { createInProcessStrategyRpc } from "../testing/inProcessStrategyRpc";
import { createMemoryChunkBucket } from "../testing/memoryChunkBucket";
import { createDeploymentHarness } from "./__fixtures__/deploymentHarness";
import { liveStartSetup } from "./__fixtures__/liveDeploymentHarness";
import { createBacktestRunner, MINUTE_BACKTEST_MAX_SPAN_MS } from "./backtests";
import { liveStartReport } from "./deployment/live/liveStartReport";
import type { MarketArchive } from "./ports";

// 判断周期 1m / 5m 的回测（SIG-206，spec §14.7）：读连续 1m 归档（5m 由齐全的五根 1m 聚合），历史不足照常标「样本偏少」，
// 一次最多读 1m 30 天 / 5m 90 天。主 seam 是进程内的 `StrategyRpc`（真校验、真引擎、1m 样例 = BTC 2026-11-17 一整天）。

const DAY = TIMEFRAME_MS["1d"];
const { from: SAMPLE_FROM, to: SAMPLE_TO } = SAMPLE_MINUTE_RANGE;

function rpcHarness() {
  return createInProcessStrategyRpc({
    openDatabase: () => new DatabaseSync(":memory:"),
    evaluate: (source, filename) => runInThisContext(source, { filename }),
  });
}

const SOURCE = [
  "const fast = ta.ema(close, 9);",
  "const slow = ta.ema(close, 21);",
  "if (ta.crossover(fast, slow)) strategy.entry('L', 'long', { qty: 50 });",
  "if (ta.crossunder(fast, slow)) strategy.close('L');",
].join("\n");

describe("经策略 RPC 回测 1m / 5m（读连续 1m 归档）", () => {
  it.each([
    ["1m", 1440],
    ["5m", 288],
  ] as const)("%s：数据段是样例整天，逐根 %i 根，记下数据修订号", async (interval, bars) => {
    const rpc = rpcHarness();
    const saved = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: { name: "EMA cross", source: SOURCE },
    });
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    const result = await rpc.runStrategyBacktest({
      ownerId: "owner",
      request: {
        versionId: saved.version.id,
        config: { coin: "BTC", interval, leverage: 2 },
        lookback: { amount: 1, unit: "days" },
      },
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.backtest).toMatchObject({
      config: { coin: "BTC", interval },
      range: { from: SAMPLE_FROM, to: SAMPLE_TO },
      truncated: false,
      dataRevision: 1,
      outcome: { status: "completed" },
    });
    const details = await rpc.getBacktestDetails("owner", result.backtest.id);
    if (!details.ok) throw new Error(details.error);
    expect(details.details.equityCurve).toHaveLength(bars);
    expect(details.details.trades.length).toBeGreaterThan(0);
  });

  it("同一个脚本：5m 的成交只落在 5m 的开盘时刻，和 1m 的不是同一组", async () => {
    const rpc = rpcHarness();
    const saved = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: { name: "EMA cross", source: SOURCE },
    });
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    const fills = async (interval: Timeframe) => {
      const result = await rpc.runStrategyBacktest({
        ownerId: "owner",
        request: {
          versionId: saved.version.id,
          config: { coin: "BTC", interval, leverage: 2 },
          lookback: { amount: 1, unit: "days" },
        },
      });
      if (!result.ok) throw new Error(result.error);
      const details = await rpc.getBacktestDetails("owner", result.backtest.id);
      if (!details.ok) throw new Error(details.error);
      return details.details.fills.map((fill) => fill.time);
    };
    const five = await fills("5m");
    expect(five.every((time) => time % TIMEFRAME_MS["5m"] === 0)).toBe(true);
    expect(five).not.toEqual(await fills("1m"));
  });
});

describe("历史不足照常标「样本偏少」（spec §11.1）", () => {
  it("1m 回测只有一天：开实盘检查带上 1 天与偏少标记，只提示不挡", async () => {
    const h = liveStartSetup({ interval: "1m" });
    h.at(SAMPLE_TO + TIMEFRAME_MS["1h"]);
    h.publish(SAMPLE_TO);
    const deps = { ...h.deps, detailsStore: createBacktestDetailsStore(createMemoryChunkBucket()) };
    const ran = await createBacktestRunner(deps)({
      versionId: h.request.versionId,
      runConfigId: h.request.runConfigId,
      from: SAMPLE_FROM,
      to: SAMPLE_TO,
    });
    if (!ran.ok) throw new Error(JSON.stringify(ran));
    expect(ran.backtest.outcome.status).toBe("completed");

    const report = await liveStartReport(h.deps, {
      versionId: h.request.versionId,
      runConfigId: h.request.runConfigId,
    });
    if (!report.ok) throw new Error(JSON.stringify(report));
    expect(report.report.facts.backtestSample).toMatchObject({ days: 1, small: true });
    expect(report.report.checks).toContainEqual({
      code: "backtested",
      status: "pass",
      capital: false,
    });
  });
});

describe("分钟周期一次回测最多读多长", () => {
  it.each([
    ["1m", 30],
    ["5m", 90],
  ] as const)("%s：请求一年只读最近 %i 天，数据段照常标 truncated", async (interval, days) => {
    const h = createDeploymentHarness({ interval });
    h.at(SAMPLE_TO + TIMEFRAME_MS["1h"]);
    h.publish(SAMPLE_TO);
    const reads: { from: number; to: number }[] = [];
    const archive: MarketArchive = {
      ...h.deps.archive,
      candles: (coin, readInterval, from, to, options) => {
        reads.push({ from, to });
        return h.deps.archive.candles(coin, readInterval, from, to, options);
      },
    };
    const deps = {
      ...h.deps,
      archive,
      detailsStore: createBacktestDetailsStore(createMemoryChunkBucket()),
    };
    const ran = await createBacktestRunner(deps)({
      versionId: h.version("strategy.cancel('noop');"),
      runConfigId: h.runConfigId,
      from: SAMPLE_TO - 365 * DAY,
      to: SAMPLE_TO,
    });
    if (!ran.ok) throw new Error(JSON.stringify(ran));
    expect(MINUTE_BACKTEST_MAX_SPAN_MS[interval]).toBe(days * DAY);
    expect(reads).toEqual([{ from: SAMPLE_TO - days * DAY, to: SAMPLE_TO }]);
    expect(ran.backtest).toMatchObject({
      requestedRange: { from: SAMPLE_TO - 365 * DAY, to: SAMPLE_TO },
      range: { from: SAMPLE_FROM, to: SAMPLE_TO },
      truncated: true,
    });
  });
});
