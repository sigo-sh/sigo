import { describe, expect, it } from "vitest";

import type { BacktestDetails } from "../domain/entities/strategy";
import type { Lookback } from "../domain/value-objects/lookback";
import type { ArchiveCandle } from "../domain/value-objects/marketData";
import { RunConfigSchema, type RunConfigInput } from "../domain/value-objects/runConfig";
import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { createArchiveWriter } from "../infrastructure/archive/archiveWriter";
import { createChunkedArchive } from "../infrastructure/archive/chunkedArchive";
import {
  archiveKeys,
  FundingChunkSchema,
  MarketChunkSchema,
} from "../infrastructure/archive/chunkFormat";
import { SAMPLE_ARCHIVE_RANGE, SAMPLE_CHUNKS } from "../infrastructure/archive/sampleArchive";
import { createBacktestDetailsStore } from "../infrastructure/backtests/backtestDetailsStore";
import { createNodeSqliteStorage } from "../infrastructure/sqlite/__fixtures__/nodeSqliteStorage";
import { migrateStrategySchema } from "../infrastructure/sqlite/migrate";
import { STRATEGY_SCHEMA_MIGRATIONS } from "../infrastructure/sqlite/migrations";
import { createSqliteStrategyRepository } from "../infrastructure/sqlite/strategyRepository";
import { createMemoryChunkBucket } from "../testing/memoryChunkBucket";
import { createInProcessSandbox } from "./__fixtures__/inProcessSandbox";
import {
  backtestDetails,
  backtestQuota,
  createBacktestRunner,
  DAILY_BACKTEST_QUOTA,
  listBacktests,
  type BacktestDeps,
  type BacktestListResult,
  type RunBacktestResult,
} from "./backtests";
import type { BacktestDetailsStore, ScriptSandbox } from "./ports";
import { createRunConfig, createScript, saveVersion } from "./strategyScripts";

// 回测用例（spec §4，SIGLA-1875 / SIGLA-1870）：相对区间与截断、结果复用、每日配额、大块结果进 R2、并发、沙箱包与用户脚本。
// 装配：真 SQLite（node:sqlite）+ 样例行情归档（BTC 4h + 资金费，2025 Q1）+ 内存版 R2 + 进程内沙箱替身 + 手拨时钟。

const DAY = TIMEFRAME_MS["1d"];
const H1 = TIMEFRAME_MS["1h"];
const H4 = TIMEFRAME_MS["4h"];
const { from: Q1_FROM, to: Q1_TO } = SAMPLE_ARCHIVE_RANGE;
/** 2025-04-01 02:30 UTC：样例归档最后一根 4h 收在 04-01 00:00，00:00 那根还没收盘——归档是齐的。 */
const NOW = Q1_TO + 2.5 * H1;

async function createHarness(
  options: {
    readonly detailsStore?: BacktestDetailsStore;
    readonly sandbox?: ScriptSandbox;
  } = {},
) {
  const storage = createNodeSqliteStorage();
  migrateStrategySchema(storage, STRATEGY_SCHEMA_MIGRATIONS, () => new Date(0));
  const archiveBucket = createMemoryChunkBucket(SAMPLE_CHUNKS);
  const resultsBucket = createMemoryChunkBucket();
  let clock = NOW;
  const deps: BacktestDeps = {
    repository: createSqliteStrategyRepository(storage.sql),
    archive: createChunkedArchive(archiveBucket),
    detailsStore: options.detailsStore ?? createBacktestDetailsStore(resultsBucket),
    sandbox: options.sandbox ?? createInProcessSandbox(),
    now: () => clock,
    newId: () => crypto.randomUUID(),
  };
  const run = createBacktestRunner(deps);
  const script = createScript(deps, { name: "BTC RSI dip", description: "" });
  const version = await saveVersion(deps, script.id, { templateId: "rsi-reversion" });
  if (!version.ok) throw new Error(version.error);
  const runConfig = (input: RunConfigInput) => {
    const stored = createRunConfig(deps, script.id, RunConfigSchema.parse(input));
    if (stored === null) throw new Error("run config not created");
    return stored.id;
  };
  const btc4h = runConfig({ coin: "BTC", interval: "4h", leverage: 2 });
  return {
    deps,
    scriptId: script.id,
    versionId: version.version.id,
    btc4h,
    run,
    archiveBucket,
    resultsBucket,
    runConfig,
    advance: (ms: number) => {
      clock += ms;
    },
    backtest: (
      range: { readonly from: number; readonly to: number } | { readonly lookback: Lookback },
      runConfigId = btc4h,
    ) => run({ versionId: version.version.id, runConfigId, ...range }),
  };
}

function completed(result: RunBacktestResult) {
  if (!result.ok) throw new Error(result.error);
  return result;
}

describe("区间：相对区间在发起时换算；缺了整根 K 线才算截断，并注明", () => {
  it("「最近 3 个月」= 发起时刻往回 3 个 UTC 日历月；起点不在 K 线边界、终点落在还没收盘的那根里，都不算截断", async () => {
    const harness = await createHarness();
    const { backtest } = completed(
      await harness.backtest({ lookback: { amount: 3, unit: "months" } }),
    );
    expect(backtest.requestedRange).toEqual({ from: Q1_FROM + 2.5 * H1, to: NOW });
    // 01-01 02:30 之后的第一根 4h 是 04:00；04-01 00:00 那根到 04:00 才收盘
    expect(backtest.range).toEqual({ from: Q1_FROM + H4, to: Q1_TO });
    expect(backtest.truncated).toBe(false);
  });

  it("归档落后（该收盘的那根没进来）或请求早于可用数据：截断并注明", async () => {
    const harness = await createHarness();
    harness.advance(2 * H1); // 04:30：00:00 那根已收盘，但归档里没有
    const lagging = completed(await harness.backtest({ lookback: { amount: 7, unit: "days" } }));
    expect(lagging.backtest.truncated).toBe(true);
    const early = completed(await harness.backtest({ from: Q1_FROM - 30 * DAY, to: Q1_TO }));
    expect(early.backtest.range).toEqual({ from: Q1_FROM, to: Q1_TO });
    expect(early.backtest.truncated).toBe(true);
  });
});

describe("结果复用：版本 + 运行配置（按内容）+ 数据段 + 数据修订号 + 引擎版本相同就直接返回已有结果", () => {
  it("同样的回测再发一次：返回同一条记录，不新增、不计配额；另一个内容相同的运行配置也命中（按本次请求标注配置 id）", async () => {
    const harness = await createHarness();
    const first = completed(await harness.backtest({ from: Q1_FROM, to: Q1_TO }));
    expect(first.reused).toBe(false);
    const again = completed(await harness.backtest({ from: Q1_FROM, to: Q1_TO }));
    expect(again).toMatchObject({ reused: true, backtest: { id: first.backtest.id } });
    const sameContent = harness.runConfig({ leverage: 2, interval: "4h", coin: "BTC" });
    const viaOther = completed(await harness.backtest({ from: Q1_FROM, to: Q1_TO }, sameContent));
    expect(viaOther).toMatchObject({
      reused: true,
      backtest: { id: first.backtest.id, runConfigId: sameContent },
    });
    expect(harness.deps.repository.countBacktestsSince(0)).toBe(1);
  });

  it("「最近 N 天」晚一点再发、截到同一个数据段时也命中；请求区间按这次请求标注", async () => {
    const harness = await createHarness();
    const first = completed(await harness.backtest({ lookback: { amount: 7, unit: "days" } }));
    harness.advance(H1);
    const later = completed(await harness.backtest({ lookback: { amount: 7, unit: "days" } }));
    // 03-25 02:30 与 03:30 起：之后的第一根 4h 都是 04:00，终点都截到 04-01 00:00
    expect(first.backtest.range).toEqual({ from: Q1_TO - 7 * DAY + H4, to: Q1_TO });
    expect(later).toMatchObject({ reused: true, backtest: { id: first.backtest.id } });
    expect(later.backtest.requestedRange).toEqual({
      from: first.backtest.requestedRange.from + H1,
      to: NOW + H1,
    });
  });

  it("运行配置内容不同、数据段不同、数据修订号变了：都重新跑", async () => {
    const harness = await createHarness();
    const base = completed(await harness.backtest({ from: Q1_FROM, to: Q1_TO }));
    const leverage3 = harness.runConfig({ coin: "BTC", interval: "4h", leverage: 3 });
    const otherConfig = await harness.backtest({ from: Q1_FROM, to: Q1_TO }, leverage3);
    expect(completed(otherConfig).reused).toBe(false);
    expect(completed(await harness.backtest({ from: Q1_FROM + H4, to: Q1_TO })).reused).toBe(false);

    // 对账更正了一根 K 线 → 归档出新修订：同样的请求读到的数据变了，重新跑并记下新的修订号。
    const [candle] = (await harness.deps.archive.candles("BTC", "4h", Q1_FROM, Q1_FROM + H4)).rows;
    if (candle === undefined) throw new Error("sample candle missing");
    const corrected: ArchiveCandle = { ...candle, close: "93500" };
    await createArchiveWriter(harness.archiveBucket).correctCandles("BTC", "4h", [corrected]);
    const rerun = completed(await harness.backtest({ from: Q1_FROM, to: Q1_TO }));
    expect(rerun.reused).toBe(false);
    expect(rerun.backtest.dataRevision).toBeGreaterThan(base.backtest.dataRevision ?? 0);
  });

  it("资金费比 K 线晚进归档：补齐之后不复用缺资金费的那次结果", async () => {
    const harness = await createHarness();
    const key = archiveKeys.funding("BTC", "2025-03");
    const march = FundingChunkSchema.parse(await harness.archiveBucket.get(key));
    harness.archiveBucket.overwrite(key, { ...march, rates: march.rates.slice(0, -12) });
    const lagging = completed(await harness.backtest({ from: Q1_FROM, to: Q1_TO }));

    harness.archiveBucket.overwrite(key, march); // 采集追上：最后 12 个整点追加进来，修订号不变
    const caughtUp = completed(await harness.backtest({ from: Q1_FROM, to: Q1_TO }));
    expect(caughtUp.reused).toBe(false);
    expect(caughtUp.backtest.dataRevision).toBe(lagging.backtest.dataRevision);
    const funding = (outcome: typeof lagging) =>
      outcome.backtest.outcome.status === "completed"
        ? outcome.backtest.outcome.result.summary.funding
        : null;
    expect(funding(caughtUp)).not.toBe(funding(lagging));
  });
});

describe(`配额：每个所有者每个 UTC 日最多新跑 ${DAILY_BACKTEST_QUOTA} 次，命中复用的不算`, () => {
  it("用满之后新回测被拒（带重置时刻）；复用照常；下一个 UTC 日恢复", async () => {
    const harness = await createHarness();
    for (let index = 0; index < DAILY_BACKTEST_QUOTA; index += 1) {
      const from = Q1_FROM + index * H4;
      completed(await harness.backtest({ from, to: from + 7 * DAY }));
    }
    const over = await harness.backtest({ from: Q1_FROM, to: Q1_TO });
    expect(over).toEqual({ ok: false, error: "quota_exceeded", resetsAt: Q1_TO + DAY });
    const reused = completed(await harness.backtest({ from: Q1_FROM, to: Q1_FROM + 7 * DAY }));
    expect(reused.reused).toBe(true);

    harness.advance(DAY);
    expect(completed(await harness.backtest({ from: Q1_FROM, to: Q1_TO })).reused).toBe(false);
  });
});

describe("并发与失败", () => {
  it("同一所有者同时发两个一样的回测：只跑一次，另一个命中复用", async () => {
    const harness = await createHarness();
    const [a, b] = await Promise.all([
      harness.backtest({ from: Q1_FROM, to: Q1_TO }),
      harness.backtest({ from: Q1_FROM, to: Q1_TO }),
    ]);
    expect([completed(a).reused, completed(b).reused].sort()).toEqual([false, true]);
    expect(harness.deps.repository.countBacktestsSince(0)).toBe(1);
  });

  it("大块结果写 R2 失败：这条回测撤掉（不留没有大块的记录、不占配额），错误照抛", async () => {
    const failing: BacktestDetailsStore = {
      save: () => Promise.reject(new Error("r2 unavailable")),
      load: () => Promise.resolve(null),
    };
    const harness = await createHarness({ detailsStore: failing });
    await expect(harness.backtest({ from: Q1_FROM, to: Q1_TO })).rejects.toThrow("r2 unavailable");
    expect(harness.deps.repository.countBacktestsSince(0)).toBe(0);
  });
});

describe("大块结果存 R2，摘要存所有者 DO", () => {
  it("记录里只有报告；权益曲线、逐笔交易、成交、没成交的单子按回测 id 从 R2 取", async () => {
    const harness = await createHarness();
    const { backtest } = completed(await harness.backtest({ from: Q1_FROM, to: Q1_TO }));
    if (backtest.outcome.status !== "completed") throw new Error("backtest failed");
    expect(Object.keys(backtest.outcome.result)).not.toContain("equityCurve");
    expect(Object.keys(backtest.outcome.result)).not.toContain("trades");
    expect(harness.resultsBucket.keys()).toEqual([`backtests/${backtest.id}.json`]);

    const details = await backtestDetails(harness.deps, backtest.id);
    if (!details.ok) throw new Error(details.error);
    const expectedKeys: (keyof BacktestDetails)[] = [
      "equityCurve",
      "trades",
      "fills",
      "skippedOrders",
    ];
    expect(Object.keys(details.details).sort()).toEqual(expectedKeys.sort());
    expect(details.details.equityCurve).toHaveLength(540);
    expect(details.details.trades.length).toBe(backtest.outcome.result.summary.tradeCount);
    expect(harness.deps.repository.getBacktest(backtest.id)).toEqual(backtest);
  });

  it("脚本失败的回测只有错误、没有大块；不存在的回测 → backtest_not_found", async () => {
    const harness = await createHarness();
    const failed = await harness.backtest({ from: Q1_TO + DAY, to: Q1_TO + 2 * DAY });
    const { backtest } = completed(failed);
    expect(backtest.outcome).toMatchObject({ status: "failed", error: { code: "no_data" } });
    expect(harness.resultsBucket.keys()).toEqual([]);
    expect(await backtestDetails(harness.deps, backtest.id)).toEqual({
      ok: false,
      error: "no_details",
    });
    expect(await backtestDetails(harness.deps, crypto.randomUUID())).toEqual({
      ok: false,
      error: "backtest_not_found",
    });
  });
});

describe("用户脚本进沙箱（SIGLA-1870）", () => {
  const RSI_DIP = [
    'const length = input.int("Length", 14);',
    "const rsi: number = ta.rsi(close, length);",
    "if (ta.crossunder(rsi, 30)) {",
    '  strategy.entry("long", "long", { qty: 50, qty_type: "percent_of_equity", reason: "dip" });',
    "}",
    'if (ta.crossover(rsi, 50)) strategy.close("long");',
  ].join("\n");

  async function saveSource(harness: Awaited<ReturnType<typeof createHarness>>, source: string) {
    const saved = await saveVersion(harness.deps, harness.scriptId, { source });
    if (!saved.ok) throw new Error(saved.error);
    return saved.version.id;
  }

  it("保存用户写的源码后照常回测", async () => {
    const harness = await createHarness();
    const versionId = await saveSource(harness, RSI_DIP);
    const { backtest } = completed(
      await harness.run({ versionId, runConfigId: harness.btc4h, from: Q1_FROM, to: Q1_TO }),
    );
    if (backtest.outcome.status !== "completed") throw new Error("backtest failed");
    expect(backtest.outcome.result.summary.tradeCount).toBeGreaterThan(0);
    expect(backtest.outcome.result.params).toEqual([{ kind: "int", title: "Length", defval: 14 }]);
  });

  it("运行时出错：失败的回测带出错的 K 线和源码行列（供 AI 修改）", async () => {
    const harness = await createHarness();
    const versionId = await saveSource(
      harness,
      [
        "const rsi = ta.rsi(close, 14);",
        "if (rsi < 30) {",
        '  strategy.entry("long", "long", { qty: -1 });',
        "}",
      ].join("\n"),
    );
    const { backtest } = completed(
      await harness.run({ versionId, runConfigId: harness.btc4h, from: Q1_FROM, to: Q1_TO }),
    );
    expect(backtest.outcome).toMatchObject({
      status: "failed",
      error: {
        code: "invalid_order",
        message: 'strategy.entry("long"): qty must be a positive number',
        // V8 的栈帧指向被调用的属性名（`strategy.entry` 的 `entry`）。
        location: { line: 3, column: 12 },
      },
    });
    expect(backtest.outcome.status === "failed" && backtest.outcome.error.barTime).toBeGreaterThan(
      Q1_FROM,
    );
  });

  it("沙箱包：当天跑过的版本累积打包（按 id 排序），换一个 UTC 日重新开始", async () => {
    const bundles: (readonly string[])[] = [];
    const inner = createInProcessSandbox();
    const harness = await createHarness({
      sandbox: {
        ...inner,
        backtest: (request) => {
          bundles.push(request.bundle.versionIds);
          return inner.backtest(request);
        },
      },
    });
    const template = harness.versionId;
    const custom = await saveSource(harness, RSI_DIP);
    const target = (versionId: string, from = Q1_FROM) => ({
      versionId,
      runConfigId: harness.btc4h,
      from,
      to: Q1_TO,
    });
    await harness.run(target(template));
    await harness.run(target(custom));
    harness.advance(DAY);
    await harness.run(target(custom, Q1_FROM + DAY));
    expect(bundles).toEqual([[template], [template, custom].sort(), [custom]]);
  });
});

describe("回测历史（SIGLA-1976）：一个策略下各版本的回测，新的在前，可按版本筛，游标翻页", () => {
  const week = (index: number) => {
    const from = Q1_FROM + index * 7 * DAY;
    return { from, to: from + 7 * DAY };
  };

  function ids(result: BacktestListResult): string[] {
    if (!result.ok) throw new Error(result.error);
    return result.page.items.map((backtest) => backtest.id);
  }

  async function templateVersion(
    harness: Awaited<ReturnType<typeof createHarness>>,
    scriptId: string,
  ) {
    const saved = await saveVersion(harness.deps, scriptId, { templateId: "ema-trend" });
    if (!saved.ok) throw new Error(saved.error);
    return saved.version.id;
  }

  it("按发起先后倒序（同一时刻按落库先后）；满页给游标，末页游标为 null；命中复用不新增记录", async () => {
    const harness = await createHarness();
    const first = completed(await harness.backtest(week(0))).backtest;
    harness.advance(1_000);
    const second = completed(await harness.backtest(week(1))).backtest;
    const third = completed(await harness.backtest(week(2))).backtest;
    const emaVersion = await templateVersion(harness, harness.scriptId);
    const fourth = completed(
      await harness.run({ versionId: emaVersion, runConfigId: harness.btc4h, ...week(0) }),
    ).backtest;
    expect(completed(await harness.backtest(week(0))).reused).toBe(true);

    const page1 = listBacktests(harness.deps, harness.scriptId, { limit: 3 });
    expect(ids(page1)).toEqual([fourth.id, third.id, second.id]);
    expect(page1.ok && page1.page.nextBefore).toBe(second.id);
    const page2 = listBacktests(harness.deps, harness.scriptId, { limit: 3, before: second.id });
    expect(ids(page2)).toEqual([first.id]);
    expect(page2.ok && page2.page.nextBefore).toBeNull();
    // 恰好取完的一页没有下一页。
    const exact = listBacktests(harness.deps, harness.scriptId, { limit: 4 });
    expect(exact.ok && exact.page.nextBefore).toBeNull();

    const templateOnly = listBacktests(harness.deps, harness.scriptId, {
      limit: 20,
      versionId: harness.versionId,
    });
    expect(ids(templateOnly)).toEqual([third.id, second.id, first.id]);
  });

  it("策略不存在、版本不属于这个策略 → 找不到；游标是别的策略的回测 → 空", async () => {
    const harness = await createHarness();
    completed(await harness.backtest(week(0)));
    const otherScript = createScript(harness.deps, { name: "other", description: "" });
    const otherVersion = await templateVersion(harness, otherScript.id);
    const otherConfig = createRunConfig(
      harness.deps,
      otherScript.id,
      RunConfigSchema.parse({ coin: "BTC", interval: "4h", leverage: 2 }),
    );
    if (otherConfig === null) throw new Error("run config not created");
    const otherBacktest = completed(
      await harness.run({ versionId: otherVersion, runConfigId: otherConfig.id, ...week(1) }),
    ).backtest;

    expect(listBacktests(harness.deps, crypto.randomUUID(), { limit: 20 })).toEqual({
      ok: false,
      error: "script_not_found",
    });
    expect(
      listBacktests(harness.deps, harness.scriptId, { limit: 20, versionId: otherVersion }),
    ).toEqual({ ok: false, error: "version_not_found" });
    expect(
      ids(listBacktests(harness.deps, harness.scriptId, { limit: 20, before: otherBacktest.id })),
    ).toEqual([]);
    expect(ids(listBacktests(harness.deps, otherScript.id, { limit: 20 }))).toEqual([
      otherBacktest.id,
    ]);
  });
});

describe("配额读数（SIGLA-1976）：和发起回测时的判定是同一份数", () => {
  it("观察点输入超限优先于每日配额，并且失败记录不计配额", async () => {
    const harness = await createHarness();
    const request = { from: Q1_FROM, to: Q1_TO };
    const { backtest } = completed(await harness.backtest(request));
    for (let index = 1; index < DAILY_BACKTEST_QUOTA; index += 1) {
      harness.deps.repository.saveBacktest(
        { ...backtest, id: crypto.randomUUID() },
        `quota-${index}`,
      );
    }
    const saved = await saveVersion(harness.deps, harness.scriptId, {
      source: 'candle("close", "BTC", "15m", 0);',
    });
    if (!saved.ok) throw new Error(saved.error);
    const runConfigId = harness.runConfig({ coin: "BTC", interval: "15m", leverage: 2 });
    const candles = (await harness.deps.archive.candles("BTC", "4h", Q1_FROM, Q1_TO)).rows;
    const first = candles[0]!;
    const end = first.time + 50_000 * TIMEFRAME_MS["15m"];
    const run = createBacktestRunner({
      ...harness.deps,
      archive: {
        ...harness.deps.archive,
        candles: async () => ({ rows: [first, { ...first, time: end }], revision: 1 }),
      },
    });

    const result = completed(
      await run({ versionId: saved.version.id, runConfigId, from: Q1_FROM, to: end + H1 }),
    );
    expect(result.backtest.outcome).toMatchObject({
      status: "failed",
      error: { code: "observation_data_limit" },
    });
    expect(backtestQuota(harness.deps.repository, NOW).used).toBe(DAILY_BACKTEST_QUOTA);
  });

  it("回测重新校验已保存版本的引用币", async () => {
    const harness = await createHarness();
    const btc = MarketChunkSchema.parse(SAMPLE_CHUNKS.get(archiveKeys.market("BTC")));
    harness.archiveBucket.overwrite(archiveKeys.market("ETH"), { ...btc, coin: "ETH" });
    const saved = await saveVersion(harness.deps, harness.scriptId, {
      source: 'candle("close", "ETH", "4h", 0);',
    });
    if (!saved.ok) throw new Error(saved.error);
    const run = createBacktestRunner({
      ...harness.deps,
      archive: {
        ...harness.deps.archive,
        market: (coin) =>
          coin === "ETH" ? Promise.resolve(null) : harness.deps.archive.market(coin),
      },
    });
    expect(
      await run({
        versionId: saved.version.id,
        runConfigId: harness.btc4h,
        from: Q1_FROM,
        to: Q1_TO,
      }),
    ).toEqual({ ok: false, error: "unknown_market", coin: "ETH" });
    expect(backtestQuota(harness.deps.repository, NOW).used).toBe(0);
  });

  it("新跑的（含失败的）计数，命中复用的不计；重置时刻是下一个 UTC 日 00:00，过了日界清零", async () => {
    const harness = await createHarness();
    completed(await harness.backtest({ from: Q1_FROM, to: Q1_TO }));
    completed(await harness.backtest({ from: Q1_FROM, to: Q1_TO }));
    const failing = await saveVersion(harness.deps, harness.scriptId, {
      source: 'strategy.entry("long", "long", { qty: -1 });',
    });
    if (!failing.ok) throw new Error(failing.error);
    const failed = completed(
      await harness.run({
        versionId: failing.version.id,
        runConfigId: harness.btc4h,
        from: Q1_FROM,
        to: Q1_TO,
      }),
    );
    expect(failed.backtest.outcome.status).toBe("failed");

    const dayStart = Q1_TO;
    expect(backtestQuota(harness.deps.repository, NOW)).toEqual({
      used: 2,
      limit: DAILY_BACKTEST_QUOTA,
      resetsAt: dayStart + DAY,
    });
    expect(backtestQuota(harness.deps.repository, NOW + DAY)).toEqual({
      used: 0,
      limit: DAILY_BACKTEST_QUOTA,
      resetsAt: dayStart + 2 * DAY,
    });
  });
});
