import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  afterClose,
  createDeploymentHarness as createHarness,
  H4,
  LAST_WARM_BAR,
  START,
} from "../__fixtures__/deploymentHarness";
import { bucketStart } from "../../domain/archive/aggregation";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { strategyList } from "../authoring";
import { deploymentEquity, deploymentView } from "../deployments";
import { createScript } from "../strategyScripts";
import {
  activeRunPerformance,
  deploymentPerformanceView,
  strategyDetail,
  strategyRuns,
} from "./performance";

// 部署运行表现的查询（SIGLA-2186）：真部署跑几根，统计 / 分布 / 每日盈亏取自部署的平仓记录与权益曲线；策略列表与详情的
// 运行汇总只算活跃部署，已停止的只在详情里列出。装配见 `__fixtures__/deploymentHarness.ts`。

const DAY = TIMEFRAME_MS["1d"];

describe("deploymentPerformanceView", () => {
  it("统计取自部署的平仓记录与权益曲线；不满 30 天年化类为 null；每日盈亏从启动那天起", async () => {
    const harness = createHarness();
    const deployment = await harness.start();
    // 启动后第一根开多、第三根平掉：一笔交易
    await harness.advanceTo(afterClose(4));
    const performance = deploymentPerformanceView(harness.deps, deployment.id);
    const view = deploymentView(harness.deps, deployment.id);
    const curve = deploymentEquity(harness.deps, deployment.id) ?? [];
    const trade = view?.events.find((event) => event.kind === "trade");
    if (trade?.kind !== "trade" || performance === null) throw new Error("no trade");
    expect(performance.stats).toMatchObject({
      initialCapital: "10000",
      equity: view?.account.equity,
      tradeCount: 1,
      netPnl: trade.trade.netPnl,
      annualizedReturnPct: null,
      sharpeRatio: null,
      sortinoRatio: null,
      calmarRatio: null,
    });
    expect(performance.distribution.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(1);
    // 03-01 02:00 启动，推进到 03-01 16:00 收盘之后：只有 03-01 一天，变化 = 最后一点 − 初始资金
    expect(performance.daily).toEqual([
      {
        day: bucketStart(START, "1d"),
        pnl: new BigNumber(curve.at(-1)?.equity ?? "0").minus(10000).toFixed(),
      },
    ]);
    expect(deploymentPerformanceView(harness.deps, crypto.randomUUID())).toBeNull();
  });

  it("已停止的算到停止那一刻：之后的日子不进每日盈亏", async () => {
    const harness = createHarness();
    const deployment = await harness.start();
    await harness.advanceTo(afterClose(2));
    harness.at(afterClose(2) + 7 * 60_000);
    await harness.runner.stop(deployment.id);
    harness.at(START + 5 * DAY);
    const performance = deploymentPerformanceView(harness.deps, deployment.id);
    expect(performance?.daily.map((day) => day.day)).toEqual([bucketStart(START, "1d")]);
    // 停止时平掉的那笔也算一笔交易
    expect(performance?.stats.tradeCount).toBe(1);
  });
});

describe("策略列表 / 详情的运行汇总", () => {
  it("只算活跃部署；实盘、模拟分开；详情列出全部部署（含已停止的）与各自的收益和曲线", async () => {
    const harness = createHarness();
    const running = await harness.start();
    const paused = await harness.start(undefined, { capital: "2500" });
    const stopped = await harness.start(undefined, { capital: "4000" });
    await harness.advanceTo(afterClose(2));
    await harness.runner.pause(paused.id);
    harness.at(afterClose(2) + 7 * 60_000);
    await harness.runner.stop(stopped.id);

    const runs = strategyRuns(harness.deps, harness.scriptId);
    expect(runs.performance.live).toBeNull();
    expect(runs.performance.paper).toMatchObject({ deployments: 2, capital: "12500" });
    expect(runs.performance.paper?.curve[0]?.time).toBe(LAST_WARM_BAR + 2 * H4);
    expect(runs.deploymentRuns.map((run) => run.deployment.id).sort()).toEqual(
      [running.id, paused.id, stopped.id].sort(),
    );
    const stoppedRun = runs.deploymentRuns.find((run) => run.deployment.id === stopped.id);
    expect(stoppedRun).toMatchObject({ todayPnl: "0" });
    expect(stoppedRun?.curve.length).toBeGreaterThan(0);
    expect(runs.stoppedDeployments).toBe(1);

    const { byScript, summary } = activeRunPerformance(harness.deps);
    expect(summary).toMatchObject({
      activeDeployments: 2,
      pausedDeployments: 1,
      live: null,
      paper: { deployments: 2, capital: "12500" },
    });
    expect(byScript.get(harness.scriptId)).toEqual(runs.performance);

    // 列表：有部署的策略带汇总，没有的为空
    const idle = createScript(harness.deps, { name: "idle", description: "" });
    const list = strategyList(harness.deps);
    expect(list.summary).toEqual(summary);
    expect(list.scripts.find((item) => item.script.id === idle.id)?.performance).toEqual({
      live: null,
      paper: null,
    });
    const counting = list.scripts.find((item) => item.script.id === harness.scriptId);
    expect(counting?.performance).toEqual(runs.performance);
    // 逐个活跃部署的收益（已停止的不列），与详情里同一个部署的数一致；没跑过回测为 null
    expect(counting?.activeRuns.map((run) => run.deployment.id).sort()).toEqual(
      [running.id, paused.id].sort(),
    );
    const { curve: _curve, ...pausedRun } =
      runs.deploymentRuns.find((run) => run.deployment.id === paused.id) ?? {};
    expect(counting?.activeRuns.find((run) => run.deployment.id === paused.id)).toEqual(pausedRun);
    expect(counting?.latestBacktest).toBeNull();

    // 详情 = 脚本详情 + 运行表现；策略不存在 → null
    expect(strategyDetail(harness.deps, harness.scriptId)).toMatchObject({
      script: { id: harness.scriptId },
      stoppedDeployments: 1,
    });
    expect(strategyDetail(harness.deps, crypto.randomUUID())).toBeNull();
  });
});
