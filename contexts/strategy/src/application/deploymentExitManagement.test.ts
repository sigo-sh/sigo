import { describe, expect, it } from "vitest";

import { createBacktestDetailsStore } from "../infrastructure/backtests/backtestDetailsStore";
import { createMemoryChunkBucket } from "../testing/memoryChunkBucket";
import {
  afterClose,
  createDeploymentHarness,
  H4,
  LAST_WARM_BAR,
} from "./__fixtures__/deploymentHarness";
import { createBacktestRunner } from "./backtests";
import { deploymentEquity, deploymentEvents } from "./deployments";
import { createRunConfig, saveVersion } from "./strategyScripts";

// 离场单管理规则（SIG-199）在模拟部署里逐根推进，与同一段回测逐字节一致（部署推进 seam：部署用例 + 假归档 + 进程内沙箱）。
// 样例行情 2025-03 初：第 6 根收盘冲过 86000 开多，第 11 根暴涨后锁利（止损移到均价上方 2%），第 16 根回落时「移到保本」虽成立
// 但不放松止损，第 17 根回踩按锁利止损离场；第 24 根再开一笔，浮盈 ≥ 2% 移到保本，第 35 根按保本离场。

const close = { kind: "observation", id: "close" } as const;
const gain = { kind: "observation", id: "gain" } as const;
const parameter = (id: string) => ({ kind: "parameter", id }) as const;

const DEFINITION = {
  schemaVersion: 1,
  parameters: [
    { id: "breakout", title: "Breakout above", kind: "float", defval: 86_000 },
    { id: "flush", title: "Exit below", kind: "float", defval: 83_000 },
    { id: "lock", title: "Lock trigger", kind: "float", defval: 6 },
    { id: "even", title: "Breakeven trigger", kind: "float", defval: 2 },
  ],
  observations: [
    { id: "close", kind: "price", field: "close" },
    { id: "gain", kind: "gainSinceEntry" },
  ],
  rules: {
    entryExit: [
      {
        id: "breakout",
        condition: { kind: "compare", op: "gt", left: close, right: parameter("breakout") },
        action: {
          kind: "open",
          direction: "long",
          entryId: "L",
          size: { kind: "percent_of_equity", value: 50 },
          exit: {
            id: "L-exit",
            stopLoss: { kind: "percent", value: 4 },
            takeProfit: { kind: "percent", value: 15 },
          },
        },
      },
      {
        id: "flush",
        condition: { kind: "compare", op: "lt", left: close, right: parameter("flush") },
        action: { kind: "close", entryId: "L" },
      },
    ],
    exitManagement: [
      {
        id: "lock-in",
        condition: { kind: "compare", op: "gte", left: gain, right: parameter("lock") },
        action: { kind: "moveStop", to: { kind: "percent", side: "profit", value: 2 } },
      },
      {
        id: "breakeven",
        condition: { kind: "compare", op: "gte", left: gain, right: parameter("even") },
        action: { kind: "moveStop", to: { kind: "breakeven" } },
      },
    ],
  },
};

/** 推进的交易根数（2025-03-01 00:00 起，约 7 天）。 */
const BARS = 40;

describe("离场单管理规则：模拟逐根推进 = 同段回测", () => {
  it("成交、平仓记录与权益曲线逐字节一致，且锁利止损确实成交", async () => {
    const h = createDeploymentHarness();
    const saved = await saveVersion(h.deps, h.scriptId, { definition: DEFINITION });
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    const started = await h.runner.start({
      versionId: saved.version.id,
      runConfigId: h.runConfigId,
    });
    if (!started.ok) throw new Error(JSON.stringify(started));
    const id = started.deployment.id;
    for (let k = 1; k <= BARS; k++) await h.advanceTo(afterClose(k));

    // 同一份运行配置，初始资金换成部署的模拟资金
    const config = h.deps.repository.getRunConfig(h.runConfigId)!.config;
    const backtestConfig = createRunConfig(h.deps, h.scriptId, {
      ...config,
      initialCapital: started.deployment.config.initialCapital,
    });
    if (backtestConfig === null) throw new Error("run config not created");
    const deps = { ...h.deps, detailsStore: createBacktestDetailsStore(createMemoryChunkBucket()) };
    const run = await createBacktestRunner(deps)({
      versionId: saved.version.id,
      runConfigId: backtestConfig.id,
      from: LAST_WARM_BAR + H4,
      to: LAST_WARM_BAR + (BARS + 1) * H4,
    });
    if (!run.ok || run.backtest.outcome.status !== "completed") {
      throw new Error(JSON.stringify(run));
    }
    expect(run.backtest.range).toEqual({
      from: LAST_WARM_BAR + H4,
      to: LAST_WARM_BAR + (BARS + 1) * H4,
    });
    const details = await deps.detailsStore.load(run.backtest.id);
    if (details === null) throw new Error("no backtest details");

    const events = deploymentEvents(h.deps, id, { limit: 1000 })!.items.toReversed();
    const fills = events.flatMap((event) => (event.kind === "fill" ? [event.fill] : []));
    const trades = events.flatMap((event) => (event.kind === "trade" ? [event.trade] : []));
    expect(JSON.stringify(fills)).toBe(JSON.stringify(details.fills));
    expect(JSON.stringify(trades)).toBe(JSON.stringify(details.trades));
    expect(JSON.stringify(deploymentEquity(h.deps, id))).toBe(JSON.stringify(details.equityCurve));

    // 锁利：止损 = 均价 86040 × 1.02 = 87760.8（平多向下取到 tick），第 17 根（03-03 16:00）低点 85564 碰到
    expect(fills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          time: LAST_WARM_BAR + 17 * H4,
          action: "close",
          orderId: "L-exit",
          trigger: "stop",
          price: "87760",
        }),
        // 第 24 根按 88158 开的那笔：浮盈 ≥ 2% 后移到保本，第 35 根回落按均价离场（部署配置滑点为 0）
        expect.objectContaining({
          time: LAST_WARM_BAR + 35 * H4,
          action: "close",
          orderId: "L-exit",
          trigger: "stop",
          price: "88158",
        }),
      ]),
    );
  });
});

describe("离场单管理规则：换版本", () => {
  it("模拟部署持仓中换到带管理规则的版本：旧版本挂上的离场单照样被锁利调整", async () => {
    const h = createDeploymentHarness();
    const plain = await saveVersion(h.deps, h.scriptId, {
      definition: { ...DEFINITION, rules: { entryExit: DEFINITION.rules.entryExit } },
    });
    const managed = await saveVersion(h.deps, h.scriptId, { definition: DEFINITION });
    if (!plain.ok || !managed.ok) throw new Error(JSON.stringify([plain, managed]));
    const started = await h.runner.start({
      versionId: plain.version.id,
      runConfigId: h.runConfigId,
    });
    if (!started.ok) throw new Error(JSON.stringify(started));
    const id = started.deployment.id;
    // 第 7 根开多；第 12 根收盘后换版本（换版本保留当前仓位的离场单，spec §5）
    for (let k = 1; k <= 12; k++) await h.advanceTo(afterClose(k));
    const switched = await h.runner.switchVersion(id, managed.version.id);
    expect(switched).toMatchObject({ ok: true });
    for (let k = 13; k <= 17; k++) await h.advanceTo(afterClose(k));

    const fills = deploymentEvents(h.deps, id, { limit: 100 })!
      .items.toReversed()
      .flatMap((event) => (event.kind === "fill" ? [event.fill] : []));
    // 旧版本的止损在 82598（均价 86040 下方 4%），第 17 根低点 85564 碰不到；换版本后第 13 根浮盈 7.7% 锁利到 87760.8
    expect(fills).toEqual([
      expect.objectContaining({ time: LAST_WARM_BAR + 7 * H4, action: "open", orderId: "L" }),
      expect.objectContaining({
        time: LAST_WARM_BAR + 17 * H4,
        action: "close",
        orderId: "L-exit",
        trigger: "stop",
        price: "87760",
      }),
    ]);
  });
});
