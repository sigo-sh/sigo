import { DatabaseSync } from "node:sqlite";
import { runInThisContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { listOfficialTemplates } from "../domain/templates/officialTemplates";
import { RunConfigSchema } from "../domain/value-objects/runConfig";
import { SAMPLE_ARCHIVE_RANGE } from "../infrastructure/archive/sampleArchive";
import { createInProcessStrategyRpc } from "../testing/inProcessStrategyRpc";

function setup() {
  const db = new DatabaseSync(":memory:");
  const rpc = createInProcessStrategyRpc({
    openDatabase: () => db,
    evaluate: (code, filename) => runInThisContext(code, { filename }),
  });
  const owner = "backtest-sample-owner";

  const save = async (source: string) => {
    const result = await rpc.saveStrategyVersion({
      ownerId: owner,
      request: { name: "Sample comparison", source },
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result;
  };

  const run = async (versionId: string, leverage: number) => {
    const result = await rpc.runStrategyBacktest({
      ownerId: owner,
      request: {
        versionId,
        config: RunConfigSchema.parse({ coin: "BTC", interval: "4h", leverage }),
        from: SAMPLE_ARCHIVE_RANGE.from,
        to: SAMPLE_ARCHIVE_RANGE.to,
      },
    });
    if (!result.ok || result.backtest.outcome.status !== "completed") {
      throw new Error(JSON.stringify(result));
    }
    return { ...result, report: result.backtest.outcome.result };
  };

  return { db, rpc, owner, save, run };
}

function templateSource(id: string): string {
  const template = listOfficialTemplates().find((item) => item.id === id);
  if (template === undefined) throw new Error(`missing template: ${id}`);
  return template.source;
}

describe("策略 RPC 回测报告的样本内 / 样本外（SIG-198）", () => {
  it("按实际数据时间切分，EMA 跨切点持仓的交易统计归平仓段", async () => {
    const { save, run, rpc, owner } = setup();
    const { script, version } = await save(templateSource("ema-trend"));
    const fresh = await run(version.id, 3);

    // BTC 4h 黄金样本中，第 15 笔在 3 月 4 日开仓、3 月 5 日切点之后平仓。
    const expected = {
      splitAt: Date.UTC(2025, 2, 5),
      inSample: {
        totalReturnPct: "-27.9324",
        maxDrawdownPct: "35.7472",
        winRatePct: "21.4286",
        payoffRatio: "1.1260",
        tradeCount: 14,
      },
      outOfSample: {
        totalReturnPct: "-8.4108",
        maxDrawdownPct: "13.2679",
        winRatePct: "33.3333",
        payoffRatio: "0.1757",
        tradeCount: 6,
      },
      parameterCount: 2,
      warnings: { outOfSampleDegradation: false, tooManyParameters: false },
    };
    expect(fresh.report.sampleComparison).toEqual(expected);

    const repeated = await run(version.id, 3);
    expect(repeated.reused).toBe(true);
    expect(repeated.backtest).toEqual(fresh.backtest);
    expect(
      await rpc.getStrategy({ ownerId: owner, request: { scriptId: script.id } }),
    ).toMatchObject({
      ok: true,
      overview: { recentBacktests: [fresh.backtest] },
    });
  });

  it.each([
    {
      exits: [378, 382, 389],
      winRate: "0.0000",
      returnPct: "-4.8386",
      parameterCount: 0,
      degradation: true,
      complexity: false,
    },
    {
      exits: [379, 383, 387],
      winRate: "33.3333",
      returnPct: "0.1863",
      parameterCount: 0,
      degradation: true,
      complexity: false,
    },
    {
      exits: [379, 383, 410],
      winRate: "66.6667",
      returnPct: "0.4963",
      parameterCount: 0,
      degradation: false,
      complexity: false,
    },
    {
      exits: [378, 382],
      winRate: "0.0000",
      returnPct: "-2.0793",
      parameterCount: 1,
      degradation: false,
      complexity: false,
    },
    {
      exits: [378],
      winRate: "0.0000",
      returnPct: "-0.1455",
      parameterCount: 1,
      degradation: false,
      complexity: true,
    },
  ])(
    "样本外平仓 $exits、参数 $parameterCount 时的过拟合提示",
    async ({ exits, winRate, returnPct, parameterCount, degradation, complexity }) => {
      const { save, run } = setup();
      // 样例前三笔买涨。后段每笔持有一根 K 线，第 378 根开盘即切点。
      const entries = [3, 6, 10, ...exits.map((bar) => bar - 1)];
      const source = `
      ${parameterCount === 1 ? 'const enabled = input.bool("Trade", true);' : "const enabled = true;"}
      state.bar = (state.bar ?? 0) + 1;
      if (enabled && ${JSON.stringify(entries)}.includes(state.bar)) {
        strategy.entry("long", "long");
      }
      if (${JSON.stringify([4, 7, 11, ...exits])}.includes(state.bar)) {
        strategy.close("long");
      }
    `;
      const { version } = await save(source);
      const fresh = await run(version.id, 2);
      expect(fresh.report.sampleComparison).toMatchObject({
        inSample: { tradeCount: 3, winRatePct: "100.0000" },
        outOfSample: { tradeCount: exits.length, winRatePct: winRate, totalReturnPct: returnPct },
        parameterCount,
        warnings: { outOfSampleDegradation: degradation, tooManyParameters: complexity },
      });
    },
  );

  it("旧报告仍可读，相同请求生成新版报告后才命中复用", async () => {
    const { db, rpc, owner, save, run } = setup();
    const { script, version } = await save(templateSource("rsi-reversion"));
    const legacy = await run(version.id, 2);
    // 构造旧版 JSON 与复用键，接下来只经公开的 RPC 读历史和生成报告。
    db.prepare(
      `UPDATE backtests
       SET outcome_json = json_remove(outcome_json, '$.result.sampleComparison'),
           reuse_key = json_remove(reuse_key, '$.reportVersion')
       WHERE id = ?`,
    ).run(legacy.backtest.id);
    const history = await rpc.getStrategy({ ownerId: owner, request: { scriptId: script.id } });
    if (!history.ok) throw new Error(JSON.stringify(history));
    const [previous] = history.overview.recentBacktests;
    expect(previous?.id).toBe(legacy.backtest.id);
    if (previous?.outcome.status !== "completed") throw new Error("legacy report missing");
    const { sampleComparison: _sampleComparison, ...legacyReport } = legacy.report;
    expect(previous.outcome.result).toStrictEqual(legacyReport);

    const fresh = await run(version.id, 2);
    expect(fresh.reused).toBe(false);
    expect(fresh.backtest.id).not.toBe(legacy.backtest.id);
    expect(fresh.backtest.engineVersion).toBe(legacy.backtest.engineVersion);
    expect(fresh.report.sampleComparison).toMatchObject({
      inSample: { tradeCount: 5 },
      outOfSample: { tradeCount: 1 },
      parameterCount: 3,
      warnings: { outOfSampleDegradation: false, tooManyParameters: true },
    });
    const repeated = await run(version.id, 2);
    expect(repeated.reused).toBe(true);
    expect(repeated.backtest.id).toBe(fresh.backtest.id);
  });
});
