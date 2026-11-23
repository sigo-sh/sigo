import { describe, expect, it } from "vitest";

import { SCALING_DSL_VERSION } from "../domain/value-objects/versions";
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

// 加仓 + 减仓（SIG-205）在模拟部署里逐根推进，与同一段回测逐字节一致（部署推进 seam：部署用例 + 假归档 + 进程内沙箱）。
// 样例行情 2025-03 初：第 6 根收盘站上 86000 开多；第 11 根冲过 90000 加仓；第 14、16 根下穿 92500 各减四成（两根之间仓位
// 连同减仓留在逐仓保证金里的平仓费一起落盘、还原）；第 19 根跌破 84000 平仓；第 23 根再开、第 30 根再加。

const close = { kind: "observation", id: "close" } as const;
const parameter = (id: string) => ({ kind: "parameter", id }) as const;
const crossing = (direction: "above" | "below", id: string) =>
  ({ kind: "cross", direction, left: close, right: parameter(id) }) as const;

const DEFINITION = {
  schemaVersion: 1,
  parameters: [
    { id: "entry", title: "Buy above", kind: "float", defval: 86_000 },
    { id: "breakout", title: "Add above", kind: "float", defval: 90_000 },
    { id: "trim", title: "Trim below", kind: "float", defval: 92_500 },
    { id: "exit", title: "Exit below", kind: "float", defval: 84_000 },
  ],
  observations: [{ id: "close", kind: "price", field: "close" }],
  rules: {
    entryExit: [
      { id: "exit", condition: crossing("below", "exit"), action: { kind: "close", entryId: "L" } },
      {
        id: "trim",
        condition: crossing("below", "trim"),
        action: { kind: "reduce", entryId: "L", percent: 40, reason: "Trim 40%" },
      },
      {
        id: "add",
        condition: crossing("above", "breakout"),
        action: {
          kind: "add",
          entryId: "L",
          size: { kind: "percent_of_equity", value: 30 },
          reason: "Add on breakout",
        },
      },
      {
        id: "buy",
        condition: { kind: "compare", op: "gt", left: close, right: parameter("entry") },
        action: {
          kind: "open",
          direction: "long",
          entryId: "L",
          size: { kind: "percent_of_equity", value: 50 },
          exit: { id: "L-exit", stopLoss: { kind: "percent", value: 8 } },
        },
      },
    ],
  },
};

/** 推进的交易根数（2025-03-01 00:00 起，约 7 天）。 */
const BARS = 40;

describe("加仓 / 减仓：模拟逐根推进 = 同段回测", () => {
  it("成交、平仓记录与权益曲线逐字节一致，加仓与两次减仓都发生", async () => {
    const h = createDeploymentHarness();
    const saved = await saveVersion(h.deps, h.scriptId, { definition: DEFINITION });
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    const started = await h.runner.start({
      versionId: saved.version.id,
      runConfigId: h.runConfigId,
    });
    if (!started.ok) throw new Error(JSON.stringify(started));
    const id = started.deployment.id;
    for (let k = 1; k <= BARS; k++) {
      await h.advanceTo(afterClose(k));
      // 第一次减仓之后的快照：仓位带着留在逐仓保证金里扣的那份平仓费（builder fee 5 bp），下一根还原后照样算保证金与强平价
      if (k === 15) {
        expect(h.deps.deployments.snapshot(id)?.ledger.position).toMatchObject({
          entryId: "L",
          partialCloseFees: expect.stringMatching(/^\d+\.\d+$/),
        });
      }
    }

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
    const details = await deps.detailsStore.load(run.backtest.id);
    if (details === null) throw new Error("no backtest details");

    const events = deploymentEvents(h.deps, id, { limit: 1000 })!.items.toReversed();
    const fills = events.flatMap((event) => (event.kind === "fill" ? [event.fill] : []));
    const trades = events.flatMap((event) => (event.kind === "trade" ? [event.trade] : []));
    expect(JSON.stringify(fills)).toBe(JSON.stringify(details.fills));
    expect(JSON.stringify(trades)).toBe(JSON.stringify(details.trades));
    expect(JSON.stringify(deploymentEquity(h.deps, id))).toBe(JSON.stringify(details.equityCurve));

    expect(
      fills.map(({ time, action, reason }) => [(time - LAST_WARM_BAR) / H4, action, reason]),
    ).toEqual([
      [7, "open", null],
      [12, "open", "Add on breakout"],
      [15, "close", "Trim 40%"],
      [17, "close", "Trim 40%"],
      [20, "close", null],
      [24, "open", null],
      [31, "open", "Add on breakout"],
    ]);
    expect(trades.map((trade) => [trade.exitReason, trade.partial])).toEqual([
      ["Trim 40%", true],
      ["Trim 40%", true],
      [null, undefined],
    ]);
    // 推送：加仓推加仓、部分减仓推减仓，不推成开仓 / 平仓（SIG-205）
    expect(
      h.notices
        .filter((notice) => notice.deploymentId === id)
        .map((notice) => [notice.kind, (notice.time - LAST_WARM_BAR) / H4]),
    ).toEqual([
      ["opened", 7],
      ["added", 12],
      ["reduced", 15],
      ["reduced", 17],
      ["closed", 20],
      ["opened", 24],
      ["added", 31],
    ]);
  });
});

describe("按比例减仓只对新 DSL 版本生效", () => {
  /** 空仓开多 0.02，有仓位就按 `qtyPercent` 平。 */
  const source = (qtyPercent: number) =>
    `if (strategy.position_size === 0) strategy.entry("L", "long", { qty: 0.02, qty_type: "fixed" });
else strategy.close("L", { qty_percent: ${qtyPercent} });
`;

  async function closeFills(versionId: string, h: ReturnType<typeof createDeploymentHarness>) {
    const started = await h.runner.start({ versionId, runConfigId: h.runConfigId });
    if (!started.ok) throw new Error(JSON.stringify(started));
    for (let k = 1; k <= 3; k++) await h.advanceTo(afterClose(k));
    const events = deploymentEvents(h.deps, started.deployment.id, { limit: 100 })!.items;
    return {
      sizes: events
        .toReversed()
        .flatMap((event) => (event.kind === "fill" ? [[event.fill.action, event.fill.size]] : [])),
      errors: events.filter((event) => event.kind === "error"),
    };
  }

  it("SIG-205 之前保存的脚本：qty_percent 照旧忽略（越界也不报错），整仓平，与它当初的回测一致", async () => {
    const h = createDeploymentHarness();
    const current = h.deps.repository.getVersion(h.version(source(150)))!;
    const { number: _number, ...rest } = current;
    const legacy = h.deps.repository.appendVersion({
      ...rest,
      id: crypto.randomUUID(),
      dslVersion: SCALING_DSL_VERSION - 1,
    });
    expect(await closeFills(legacy.id, h)).toEqual({
      sizes: [
        ["open", "0.02"],
        ["close", "0.02"],
      ],
      errors: [],
    });
  });

  it("当前版本保存的脚本：平一半", async () => {
    const h = createDeploymentHarness();
    expect(await closeFills(h.version(source(50)), h)).toEqual({
      sizes: [
        ["open", "0.02"],
        ["close", "0.01"],
      ],
      errors: [],
    });
  });
});

describe("加仓推送：同一根只推一次", () => {
  it("一根里两笔加仓成交，只推一条「加仓」", async () => {
    const h = createDeploymentHarness();
    const started = await h.start(
      `if (strategy.position_size === 0) strategy.entry("L", "long", { qty: 0.02, qty_type: "fixed" });
else if (strategy.position_adds === 0) {
  strategy.add("L", { qty: 0.001, qty_type: "fixed" });
  strategy.add("L", { qty: 0.001, qty_type: "fixed" });
}
`,
    );
    for (let k = 1; k <= 3; k++) await h.advanceTo(afterClose(k));
    const fills = deploymentEvents(h.deps, started.id, { limit: 100 })!
      .items.flatMap((event) => (event.kind === "fill" ? [event.fill] : []))
      .filter((fill) => fill.positionChange === "add");
    expect(fills).toHaveLength(2);
    expect(
      h.notices.filter((notice) => notice.deploymentId === started.id).map(({ kind }) => kind),
    ).toEqual(["opened", "added"]);
  });
});
