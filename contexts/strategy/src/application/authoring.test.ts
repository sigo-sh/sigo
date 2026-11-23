import { describe, expect, it } from "vitest";

import { EQUITY_SAMPLE_POINTS } from "../domain/calculators/equitySample";
import { RunConfigSchema } from "../domain/value-objects/runConfig";
import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { createChunkedArchive } from "../infrastructure/archive/chunkedArchive";
import { SAMPLE_ARCHIVE_RANGE, SAMPLE_CHUNKS } from "../infrastructure/archive/sampleArchive";
import { createBacktestDetailsStore } from "../infrastructure/backtests/backtestDetailsStore";
import { createNodeSqliteStorage } from "../infrastructure/sqlite/__fixtures__/nodeSqliteStorage";
import { createSqliteDeploymentRepository } from "../infrastructure/sqlite/deploymentRepository";
import { migrateStrategySchema } from "../infrastructure/sqlite/migrate";
import { STRATEGY_SCHEMA_MIGRATIONS } from "../infrastructure/sqlite/migrations";
import { createSqliteStrategyRepository } from "../infrastructure/sqlite/strategyRepository";
import { createMemoryChunkBucket } from "../testing/memoryChunkBucket";
import { createDeploymentHarness } from "./__fixtures__/deploymentHarness";
import { createInProcessSandbox } from "./__fixtures__/inProcessSandbox";
import {
  runningDeploymentCounts,
  runScriptBacktest,
  saveScriptVersion as saveAtomically,
  strategyList,
  strategyOverview,
  strategyOverviews,
} from "./authoring";
import { createBacktestRunner, type BacktestDeps } from "./backtests";
import { createScript } from "./strategyScripts";

// 编写入口（SIGLA-1876，ADR-0231）：AI 经 Bot 写脚本、存版本、跑回测时用的用例。strategy context 不知道调用方是谁，
// 只按所有者 DO 内的数据回答。

const RSI_SOURCE = [
  'const length = input.int("RSI length", 14);',
  'const exitLevel = input.float("Exit level", 50);',
  "const rsi = ta.rsi(close, length);",
  'if (ta.crossunder(rsi, 30)) strategy.entry("Long", "long", { reason: "RSI oversold" });',
  'if (ta.crossover(rsi, exitLevel)) strategy.close("Long");',
].join("\n");

const { from: Q1_FROM, to: Q1_TO } = SAMPLE_ARCHIVE_RANGE;

/** 真 SQLite + 样例行情归档（BTC 4h + 资金费，2025 Q1）+ 内存版 R2 + 进程内沙箱替身；时钟停在归档末尾之后。 */
function createHarness() {
  const storage = createNodeSqliteStorage();
  migrateStrategySchema(storage, STRATEGY_SCHEMA_MIGRATIONS, () => new Date(0));
  const deps = {
    transactionSync: storage.transactionSync,
    repository: createSqliteStrategyRepository(storage.sql),
    archive: createChunkedArchive(createMemoryChunkBucket(SAMPLE_CHUNKS)),
    detailsStore: createBacktestDetailsStore(createMemoryChunkBucket()),
    sandbox: createInProcessSandbox(),
    now: () => Q1_TO + TIMEFRAME_MS["1h"],
    newId: () => crypto.randomUUID(),
  } satisfies BacktestDeps & Pick<typeof storage, "transactionSync">;
  const deployments = createSqliteDeploymentRepository(storage);
  return { deps, run: createBacktestRunner(deps), deployments };
}

function saveScriptVersion(
  deps: ReturnType<typeof createHarness>["deps"],
  request: Parameters<typeof saveAtomically>[1],
) {
  return saveAtomically(deps, request, deps.transactionSync);
}

describe("saveScriptVersion：给名字 = 新建策略连带 v1，给策略 id = 追加新版本", () => {
  it("新建：校验通过才建策略，版本号从 1 起", async () => {
    const { deps } = createHarness();
    const saved = await saveScriptVersion(deps, {
      name: "BTC RSI dip",
      description: "Buy oversold",
      source: RSI_SOURCE,
    });
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.script).toMatchObject({ name: "BTC RSI dip", description: "Buy oversold" });
    expect(saved.version).toMatchObject({
      scriptId: saved.script.id,
      number: 1,
      origin: { kind: "user" },
      params: [
        { kind: "int", title: "RSI length", defval: 14 },
        { kind: "float", title: "Exit level", defval: 50 },
      ],
    });
    expect(deps.repository.listScripts()).toEqual([saved.script]);
  });

  it("新建但校验不过：不留空策略，返回全部问题与行列号", async () => {
    const { deps } = createHarness();
    const saved = await saveScriptVersion(deps, {
      name: "Broken",
      description: "",
      source: "fetch(String(Date.now()));",
    });
    expect(saved).toEqual({
      ok: false,
      error: "invalid_script",
      issues: expect.arrayContaining([expect.objectContaining({ line: 1, column: 1 })]),
    });
    expect(deps.repository.listScripts()).toEqual([]);
  });

  it("追加：同一个策略的下一个版本；策略不存在 → script_not_found", async () => {
    const { deps } = createHarness();
    const first = await saveScriptVersion(deps, {
      name: "Dip",
      description: "",
      source: RSI_SOURCE,
    });
    if (!first.ok) throw new Error(first.error);
    const second = await saveScriptVersion(deps, {
      scriptId: first.script.id,
      source: RSI_SOURCE.replace("14", "21"),
    });
    if (!second.ok) throw new Error(second.error);
    expect(second.script).toEqual(first.script);
    expect(second.version.number).toBe(2);
    expect(
      await saveScriptVersion(deps, { scriptId: crypto.randomUUID(), source: RSI_SOURCE }),
    ).toEqual({
      ok: false,
      error: "script_not_found",
    });
  });
});

describe("runScriptBacktest：运行配置按内容找现成的，结果带策略名、版本号与降采样的权益曲线", () => {
  const BTC_4H = RunConfigSchema.parse({
    coin: "BTC",
    interval: "4h",
    leverage: 2,
    params: { "RSI length": 14, "Exit level": 55 },
  });

  async function savedVersion(deps: ReturnType<typeof createHarness>["deps"]) {
    const saved = await saveScriptVersion(deps, {
      name: "BTC RSI dip",
      description: "",
      source: RSI_SOURCE,
    });
    if (!saved.ok) throw new Error(saved.error);
    return saved;
  }

  it("第一次按内容新建运行配置；内容相同（参数键顺序不同）再跑复用同一份配置与同一条结果", async () => {
    const { deps, run } = createHarness();
    const { script, version } = await savedVersion(deps);
    const first = await runScriptBacktest(deps, run, {
      versionId: version.id,
      config: BTC_4H,
      from: Q1_FROM,
      to: Q1_TO,
    });
    if (!first.ok) throw new Error(first.error);
    expect(first.reused).toBe(false);
    expect(first.script).toEqual(script);
    expect(first.version).toMatchObject({ id: version.id, number: 1 });
    expect(first.backtest.outcome.status).toBe("completed");
    const [stored] = deps.repository.listRunConfigs(script.id);
    expect(stored?.config).toEqual(BTC_4H);
    expect(first.backtest.runConfigId).toBe(stored?.id);

    const again = await runScriptBacktest(deps, run, {
      versionId: version.id,
      config: { ...BTC_4H, params: { "Exit level": 55, "RSI length": 14 } },
      from: Q1_FROM,
      to: Q1_TO,
    });
    if (!again.ok) throw new Error(again.error);
    expect(again.reused).toBe(true);
    expect(again.backtest.id).toBe(first.backtest.id);
    expect(deps.repository.listRunConfigs(script.id)).toHaveLength(1);
  });

  it("内容不同（换杠杆）：另建一份运行配置", async () => {
    const { deps, run } = createHarness();
    const { script, version } = await savedVersion(deps);
    for (const leverage of [2, 3]) {
      const result = await runScriptBacktest(deps, run, {
        versionId: version.id,
        config: { ...BTC_4H, leverage },
        lookback: { amount: 1, unit: "months" },
      });
      expect(result.ok).toBe(true);
    }
    expect(deps.repository.listRunConfigs(script.id)).toHaveLength(2);
  });

  it("权益曲线降采样到迷你线的点数上限，末点 = 完整曲线的末点", async () => {
    const { deps, run } = createHarness();
    const { version } = await savedVersion(deps);
    const result = await runScriptBacktest(deps, run, {
      versionId: version.id,
      config: BTC_4H,
      from: Q1_FROM,
      to: Q1_TO,
    });
    if (!result.ok) throw new Error(result.error);
    const details = await deps.detailsStore.load(result.backtest.id);
    const curve = details?.equityCurve ?? [];
    expect(curve.length).toBeGreaterThan(EQUITY_SAMPLE_POINTS);
    expect(result.equity).toHaveLength(EQUITY_SAMPLE_POINTS);
    expect(result.equity.at(0)).toEqual(curve.at(0));
    expect(result.equity.at(-1)).toEqual(curve.at(-1));
  });

  it("脚本跑出错的回测：没有权益曲线，错误带出错的 K 线与源码位置", async () => {
    const { deps, run } = createHarness();
    const saved = await saveScriptVersion(deps, {
      name: "Throws",
      description: "",
      source: 'if (close.at(0) > 0) {\n  throw new Error("boom");\n}',
    });
    if (!saved.ok) throw new Error(saved.error);
    const result = await runScriptBacktest(deps, run, {
      versionId: saved.version.id,
      config: BTC_4H,
      from: Q1_FROM,
      to: Q1_TO,
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.equity).toEqual([]);
    expect(result.backtest.outcome).toMatchObject({
      status: "failed",
      error: { barTime: Q1_FROM, location: { line: 2 } },
    });
  });

  it("市场不认识（AI 写错币名）→ unknown_market，不留下这份运行配置", async () => {
    const { deps, run } = createHarness();
    const { script, version } = await savedVersion(deps);
    const result = await runScriptBacktest(deps, run, {
      versionId: version.id,
      config: { ...BTC_4H, coin: "NOTACOIN" },
      from: Q1_FROM,
      to: Q1_TO,
    });
    expect(result).toEqual({ ok: false, error: "unknown_market" });
    expect(deps.repository.listRunConfigs(script.id)).toEqual([]);
  });

  it("版本不存在 → version_not_found，不建运行配置", async () => {
    const { deps, run } = createHarness();
    savedVersion(deps);
    const result = await runScriptBacktest(deps, run, {
      versionId: crypto.randomUUID(),
      config: BTC_4H,
      from: Q1_FROM,
      to: Q1_TO,
    });
    expect(result).toEqual({ ok: false, error: "version_not_found" });
  });
});

describe("概览：策略、版本、最近的回测、活跃的部署（list_strategies / get_strategy 用）", () => {
  const BTC_4H = RunConfigSchema.parse({ coin: "BTC", interval: "4h", leverage: 2 });

  it("strategyOverviews：每个策略带版本数、最新版本摘要（不含源码）与活跃部署", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start();
    const empty = createScript(harness.deps, { name: "Empty", description: "" });
    // 两个策略在同一时刻建（时钟是手拨的），先后不定：按名字取。
    const overviews = new Map(
      strategyOverviews(harness.deps).map((item) => [item.script.name, item]),
    );
    expect([...overviews.keys()].sort()).toEqual(["Empty", "counting"]);
    const counting = overviews.get("counting");
    const emptyOverview = overviews.get("Empty");
    expect(counting).toMatchObject({
      versionCount: 1,
      latestVersion: { id: deployment.versionId, number: 1 },
      deployments: [{ id: deployment.id, status: "running", versionId: deployment.versionId }],
      liveDeployments: [],
    });
    expect(counting?.latestVersion).not.toHaveProperty("source");
    expect(emptyOverview).toEqual({
      script: empty,
      versionCount: 0,
      latestVersion: null,
      deployments: [],
      liveDeployments: [],
    });
  });

  it("strategyOverview：缺省取最新版本（带源码），最近的回测新的在前，只含本策略的部署", async () => {
    const { deps, run, deployments } = createHarness();
    const first = await saveScriptVersion(deps, {
      name: "Dip",
      description: "",
      source: RSI_SOURCE,
    });
    if (!first.ok) throw new Error(first.error);
    const second = await saveScriptVersion(deps, {
      scriptId: first.script.id,
      source: RSI_SOURCE.replace("14", "21"),
    });
    if (!second.ok) throw new Error(second.error);
    const backtests = [];
    for (const versionId of [first.version.id, second.version.id]) {
      const result = await runScriptBacktest(deps, run, {
        versionId,
        config: BTC_4H,
        from: Q1_FROM,
        to: Q1_TO,
      });
      if (!result.ok) throw new Error(result.error);
      backtests.push(result.backtest.id);
    }
    const found = strategyOverview(
      { repository: deps.repository, deployments },
      { scriptId: first.script.id },
    );
    if (!found.ok) throw new Error(found.error);
    const { overview } = found;
    expect(overview.script).toEqual(first.script);
    expect(overview.versions.map((version) => version.number)).toEqual([1, 2]);
    expect(overview.version).toMatchObject({
      id: second.version.id,
      source: second.version.source,
    });
    expect(overview.runConfigs.map((stored) => stored.config)).toEqual([BTC_4H]);
    expect(overview.recentBacktests.map((backtest) => backtest.id)).toEqual(backtests.reverse());
    // HTTP 列表带最近一次回测（SIGLA-1881）
    expect(
      strategyList({ repository: deps.repository, deployments, now: deps.now }).scripts[0]
        ?.latestBacktest?.id,
    ).toBe(backtests[0]);
    expect(overview.deployments).toEqual([]);
  });

  it("strategyOverview：指定版本取那个版本；策略不存在 → script_not_found，版本不属于它 → version_not_found", async () => {
    const { deps, deployments } = createHarness();
    const dip = await saveScriptVersion(deps, { name: "Dip", description: "", source: RSI_SOURCE });
    const other = await saveScriptVersion(deps, {
      name: "Other",
      description: "",
      source: RSI_SOURCE,
    });
    if (!dip.ok || !other.ok) throw new Error("not saved");
    const repositories = { repository: deps.repository, deployments };
    expect(
      strategyOverview(repositories, { scriptId: dip.script.id, versionId: dip.version.id }),
    ).toMatchObject({ ok: true, overview: { version: { id: dip.version.id } } });
    expect(strategyOverview(repositories, { scriptId: crypto.randomUUID() })).toEqual({
      ok: false,
      error: "script_not_found",
    });
    for (const versionId of [other.version.id, crypto.randomUUID()]) {
      expect(strategyOverview(repositories, { scriptId: dip.script.id, versionId })).toEqual({
        ok: false,
        error: "version_not_found",
      });
    }
  });
});

describe("runningDeploymentCounts：删 Bot 确认的计数（SIGLA-2190）", () => {
  const deployment = (deploymentId: string, scriptId: string, mode: "live" | "paper") => ({
    deploymentId,
    scriptId,
    scriptName: scriptId,
    mode,
    status: "running" as const,
    returnPct: "0",
  });

  it("部署几个、涉及几个策略（同一策略的实盘与模拟算一个）、其中实盘几个", () => {
    expect(
      runningDeploymentCounts([
        deployment("d1", "s1", "live"),
        deployment("d2", "s1", "paper"),
        deployment("d3", "s2", "paper"),
      ]),
    ).toEqual({ deployments: 3, strategies: 2, live: 1 });
  });

  it("没有在跑的：全是 0", () => {
    expect(runningDeploymentCounts([])).toEqual({ deployments: 0, strategies: 0, live: 0 });
  });
});
