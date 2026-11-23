import { DatabaseSync } from "node:sqlite";
import { runInThisContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { archiveKeys } from "../infrastructure/archive/chunkFormat";
import { SAMPLE_ARCHIVE_RANGE, SAMPLE_CHUNKS } from "../infrastructure/archive/sampleArchive";
import { createInProcessStrategyRpc } from "../testing/inProcessStrategyRpc";
import {
  afterClose,
  createDeploymentHarness,
  H4,
  LAST_WARM_BAR,
} from "./__fixtures__/deploymentHarness";
import { COUNT_PREFIX, startLiveHarness } from "./__fixtures__/liveDeploymentHarness";
import { deploymentView } from "./deployments";

const { coin, interval, from } = SAMPLE_ARCHIVE_RANGE;
const barMs = TIMEFRAME_MS[interval];
const barTime = (index: number) => from + index * barMs;
const flat = [60_000, 60_100, 59_900, 60_000];

function rpcWithBars(bars: readonly (readonly number[])[]) {
  const marketKey = archiveKeys.market(coin);
  const month = "2025-01";
  const candles = [...bars, ...Array.from({ length: 80 }, () => flat)].map((bar, index) => [
    barTime(index),
    ...bar.map(String),
    "1",
  ]);
  return createInProcessStrategyRpc(
    {
      openDatabase: () => new DatabaseSync(":memory:"),
      evaluate: (source, filename) => runInThisContext(source, { filename }),
    },
    new Map([
      [marketKey, SAMPLE_CHUNKS.get(marketKey)],
      [
        archiveKeys.candles(coin, interval, month),
        { v: 1, coin, interval, month, revision: 1, candles },
      ],
    ]),
  );
}

async function backtest(
  rpc: ReturnType<typeof rpcWithBars>,
  strategy: Parameters<ReturnType<typeof rpcWithBars>["saveStrategyVersion"]>[0]["request"],
  slippageBps = 0,
) {
  const saved = await rpc.saveStrategyVersion({ ownerId: "owner", request: strategy });
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  const run = await rpc.runStrategyBacktest({
    ownerId: "owner",
    request: {
      versionId: saved.version.id,
      config: { coin, interval, leverage: 2, costs: { slippageBps } },
      lookback: { amount: 1, unit: "years" },
    },
  });
  if (!run.ok || run.backtest.outcome.status !== "completed") throw new Error(JSON.stringify(run));
  const details = await rpc.getBacktestDetails("owner", run.backtest.id);
  if (!details.ok) throw new Error(details.error);
  return { report: run.backtest.outcome.result, ...details.details };
}

describe("突破挂单回测", () => {
  it("多头跳空越过触发价按开盘成交，同根的离场信号留到下一根判断", async () => {
    const rpc = rpcWithBars([
      [60_000, 62_000, 59_000, 60_001],
      flat,
      [61_500, 63_000, 58_000, 60_000],
      [60_000, 60_100, 58_000, 60_000],
    ]);
    const result = await backtest(rpc, {
      name: "Long breakout",
      source: `if (close.at(0) === 60001) {
        strategy.entry("L", "long", { stop: 61000 });
        strategy.exit("SL", "L", { stop: 59000, limit: 62500 });
      }`,
    });
    expect(result.fills).toMatchObject([
      { time: barTime(2), action: "open", side: "buy", price: "61500", trigger: "breakout" },
      { time: barTime(3), action: "close", price: "59000", trigger: "stop" },
    ]);
  });

  it("空头触及最低价即触发，并按配置加滑点", async () => {
    const rpc = rpcWithBars([
      flat,
      [60_000, 61_000, 59_100, 60_100],
      [60_000, 61_000, 59_000, 60_100],
    ]);
    const result = await backtest(
      rpc,
      {
        name: "Short breakout",
        source: 'if (close.at(0) === 60000) strategy.entry("S", "short", { stop: 59000 });',
      },
      10,
    );
    expect(result.fills).toMatchObject([
      { time: barTime(2), action: "open", side: "sell", price: "58941", trigger: "breakout" },
    ]);
  });

  it.each([
    { open: 60_000, fillBar: 3 },
    { open: 61_500, fillBar: 2 },
  ])(
    "stop-limit 在触发前不成交，触发根开盘为 $open 时在第 $fillBar 根真实可判定成交",
    async ({ open, fillBar }) => {
      const rpc = rpcWithBars([
        [60_000, 60_100, 59_900, 60_001],
        [60_000, 60_100, 59_000, 60_000],
        [open, 62_000, 59_000, 60_000],
        [60_000, 60_100, 59_000, 60_000],
      ]);
      const result = await backtest(rpc, {
        name: "Long stop-limit",
        source:
          'if (close.at(0) === 60001) strategy.entry("L", "long", { stop: 61000, limit: 59500 });',
      });
      expect(result.fills).toMatchObject([
        {
          time: barTime(fillBar),
          action: "open",
          side: "buy",
          price: "59500",
          trigger: "breakout",
        },
      ]);
    },
  );

  it("结构化空头突破与等价 DSL 的回测逐字节一致", async () => {
    const rpc = rpcWithBars([
      [60_000, 60_100, 59_900, 60_100],
      [60_100, 60_300, 59_400, 60_000],
    ]);
    const rules = await backtest(rpc, {
      name: "Rules",
      definition: {
        schemaVersion: 1,
        parameters: [
          { id: "signal", title: "Signal close", kind: "float", defval: 60_100 },
          { id: "offset", title: "Breakout %", kind: "float", defval: 1 },
        ],
        observations: [{ id: "close", kind: "price", field: "close" }],
        rules: {
          entryExit: [
            {
              id: "short-breakout",
              condition: {
                kind: "compare",
                op: "eq",
                left: { kind: "observation", id: "close" },
                right: { kind: "parameter", id: "signal" },
              },
              action: {
                kind: "open",
                entryId: "S",
                direction: "short",
                triggerPrice: { kind: "percent", value: { kind: "parameter", id: "offset" } },
                exit: { id: "profit", takeProfit: { kind: "percent", value: 2 } },
              },
            },
          ],
        },
      },
    });
    const code = await backtest(rpc, {
      name: "Code",
      source: `
        const signal = input.float("Signal close", 60100);
        const offset = input.float("Breakout %", 1, { minval: 0.01, maxval: 99.99 });
        if (close.at(0) === signal) {
          const stop = close.at(0) * (1 - offset / 100);
          const base = strategy.position_size < 0 ? strategy.position_avg_price : stop;
          strategy.entry("S", "short", { stop });
          strategy.exit("profit", "S", { limit: base * 0.98 });
        }
      `,
    });
    expect(rules.fills).toMatchObject([{ time: barTime(1), side: "sell", price: "59499" }]);
    expect(JSON.stringify(rules)).toBe(JSON.stringify(code));
  });
});

describe("突破挂单部署", () => {
  const stopLimit = "if (n === 1) strategy.entry('L', 'long', { stop: 86000, limit: 84500 });";

  it.each([null, 1, 2])(
    "模拟 stop-limit 跨根保留激活状态，暂停于第 %s 根时撤单",
    async (pauseAfter) => {
      const h = createDeploymentHarness();
      const { id } = await h.start(`${COUNT_PREFIX}\n${stopLimit}`);
      await h.advanceTo(afterClose(1));
      if (pauseAfter === 1) await h.runner.pause(id);
      await h.advanceTo(afterClose(2));
      expect(deploymentView(h.deps, id)?.account.position).toBeNull();
      if (pauseAfter === 2) await h.runner.pause(id);
      await h.advanceTo(afterClose(3));
      const fills = deploymentView(h.deps, id)?.events.filter((event) => event.kind === "fill");
      expect(fills).toMatchObject(
        pauseAfter === null
          ? [
              {
                fill: {
                  time: LAST_WARM_BAR + 3 * H4,
                  action: "open",
                  price: "84500",
                  trigger: "breakout",
                },
              },
            ]
          : [],
      );
    },
  );

  it.each([
    {
      side: "buy",
      direction: "long",
      stop: 86_000,
      limit: null,
      type: "ioc",
      pausesViaKillSwitch: false,
    },
    {
      side: "sell",
      direction: "short",
      stop: 84_000,
      limit: 85_000,
      type: "gtc",
      pausesViaKillSwitch: true,
    },
  ])(
    "实盘 $direction 突破挂单暂停时按 oid 撤掉",
    async ({ side, direction, stop, limit, type, pausesViaKillSwitch }) => {
      const h = await startLiveHarness(
        `if (n === 1) strategy.entry('L', '${direction}', { qty: 0.01, qty_type: 'fixed', stop: ${stop}${limit === null ? "" : `, limit: ${limit}`} });`,
      );
      h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "entry" }];
      await h.advance(1);
      expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
        {
          kind: "order",
          coin: "BTC",
          side,
          size: "0.01",
          type,
          triggerPx: String(stop),
          limitPx: limit?.toString() ?? null,
          reduceOnly: false,
        },
      ]);
      h.gateway.requests.length = 0;
      if (pausesViaKillSwitch) {
        h.gateway.state = {
          ...h.gateway.state,
          policy: { ...h.gateway.state.policy, killSwitch: true },
        };
        expect(await h.runner.pauseLiveForKillSwitch()).toEqual({ paused: 1 });
      } else {
        expect(await h.runner.pause(h.id)).toMatchObject({ ok: true });
      }
      expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
        { kind: "cancel", coin: "BTC", oids: [5] },
      ]);
    },
  );

  it("实盘突破按交易所 oid 和实际价格记成交，再挂声明的止损", async () => {
    const h = await startLiveHarness(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', stop: 86000 }); strategy.exit('SL', 'L', { stop: 84000 }); }",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "entry" }];
    await h.advance(1);
    expect(h.view().account.position).toBeNull();

    const time = afterClose(1) + 60_000;
    h.accounts.position = "0.01";
    h.accounts.accountFills = [
      {
        tid: 1,
        oid: 5,
        coin: "BTC",
        px: "86120",
        sz: "0.01",
        side: "buy",
        time,
        fee: "0.4",
        builderFee: "0.04",
      },
    ];
    h.gateway.requests.length = 0;
    h.gateway.outcome = { status: "applied", orders: [{ oid: 6, cloid: null, role: "sl" }] };
    h.at(time + 5000);
    await h.runner.syncLive();

    expect(h.view().events).toContainEqual(
      expect.objectContaining({
        kind: "fill",
        fill: expect.objectContaining({
          action: "open",
          price: "86120",
          trigger: "breakout",
          orderId: "L",
        }),
      }),
    );
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      { kind: "position_tpsl", coin: "BTC", tpTriggerPx: null, slTriggerPx: "84000" },
    ]);
  });

  it("突破挂单占用一次开仓额度，下一笔等到额度释放再发", async () => {
    const h = await startLiveHarness(`if (n === 1) {
      strategy.entry("L", "long", { stop: 86000 });
      strategy.entry("S", "short", { stop: 84000 });
    }`);
    h.gateway.state.policy.perMinuteActionLimit = 1;
    h.gateway.outcomes = [
      { status: "resting", oid: 5, cloid: "long" },
      { status: "resting", oid: 6, cloid: "short" },
    ];
    await h.advance(1);
    const requests = () => h.gateway.requests.map(({ request }) => request.action);
    expect(requests()).toEqual([expect.objectContaining({ side: "buy", triggerPx: "86000" })]);
    expect(h.view().events).toContainEqual(
      expect.objectContaining({
        kind: "live_deferred",
        intentId: "S",
        until: afterClose(1) + 61_000,
      }),
    );

    h.at(afterClose(1) + 61_000);
    await h.runner.advance();
    expect(requests()).toEqual([
      expect.objectContaining({ side: "buy", triggerPx: "86000" }),
      expect.objectContaining({ side: "sell", triggerPx: "84000" }),
    ]);
  });
});
