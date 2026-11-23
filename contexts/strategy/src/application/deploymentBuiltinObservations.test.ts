import { expect, it } from "vitest";

import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { archiveKeys, CandleChunkSchema } from "../infrastructure/archive/chunkFormat";
import { SAMPLE_CHUNKS } from "../infrastructure/archive/sampleArchive";
import {
  afterClose,
  createDeploymentHarness,
  H4,
  LAST_WARM_BAR,
  MINUTE_START,
  START,
} from "./__fixtures__/deploymentHarness";
import {
  liveStartSetup,
  startLiveHarnessWithoutSafetyStop,
} from "./__fixtures__/liveDeploymentHarness";
import { createDeploymentRunner, deploymentView, nextDeploymentWake } from "./deployments";

function publishObservations(harness: ReturnType<typeof createDeploymentHarness>) {
  const month = "2025-03";
  const key = archiveKeys.candles("BTC", "4h", month);
  const chunk = CandleChunkSchema.parse(SAMPLE_CHUNKS.get(key));
  harness.bucket.overwrite(key, {
    ...chunk,
    candles: chunk.candles.map(([time, open, high, low, close, volume]) => [
      time,
      open,
      high,
      low,
      close,
      volume,
      time === LAST_WARM_BAR + H4 ? 0 : 10,
    ]),
  });
  const firstClose = LAST_WARM_BAR + 2 * H4;
  harness.bucket.overwrite(archiveKeys.funding("BTC", month), {
    v: 1,
    coin: "BTC",
    month,
    revision: 1,
    rates: [
      [firstClose - TIMEFRAME_MS["1h"] + 50, "0.002", "0.003"],
      [firstClose + 50, "-0.002", "-0.003"],
      ...Array.from({ length: 4 }, (_, index) => [
        firstClose + (index + 1) * H4 - TIMEFRAME_MS["1h"] + 50,
        "0.0000125",
        "0",
      ]),
    ],
  });
}

it("模拟与实盘用同样的归档值下单，并按各自账本在同一根识别开仓、持仓、平仓与冷却", async () => {
  const source = `
if (candle("tradeCount", null, null, 0) === 0 &&
    candle("utcHour", null, null, 0) === 0 && candle("utcWeekday", null, null, 0) === 6 &&
    candle("fundingRate", null, null, 0) === 0.002 &&
    candle("premium", null, null, 0) === 0.003 &&
    strategy.has_position === 0 && Number.isNaN(strategy.bars_since_open)) {
  strategy.notify("market");
  strategy.entry("L", "long", { qty: 0.005, qty_type: "fixed" });
} else if (strategy.position_direction === 1 && strategy.bars_since_open === 1) {
  strategy.notify("holding");
  strategy.close("L");
} else if (strategy.has_position === 0 && strategy.bars_since_close === 1 &&
    strategy.bars_since_open === 3) {
  strategy.notify("cooldown");
}
`;
  const paper = createDeploymentHarness();
  const deployment = await paper.start(source);
  const live = await startLiveHarnessWithoutSafetyStop(source);
  publishObservations(paper);
  publishObservations(live);

  for (let bar = 1; bar <= 5; bar++) {
    if (bar === 1 || bar === 3) {
      live.gateway.outcomes = [
        {
          status: "filled",
          cloid: `fill-${bar}`,
          oid: bar,
          filledSize: "0.005",
          avgPx: "85000",
        },
      ];
    }
    await paper.advanceTo(afterClose(bar));
    expect(await live.advance(bar)).toEqual([]);
    if (bar === 1) live.accounts.position = "0.005";
    if (bar === 3) live.accounts.position = "0";
  }

  expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
    expect.objectContaining({ kind: "order", side: "buy", reduceOnly: false }),
    expect.objectContaining({ kind: "order", side: "sell", reduceOnly: true }),
  ]);
  const paperView = deploymentView(paper.deps, deployment.id)!;
  expect(paperView.account.position).toBeNull();
  expect(live.view().account.position).toBeNull();
  const notifications = paperView.events.filter(({ kind }) => kind === "rule_notification");
  expect(notifications).toEqual([
    { kind: "rule_notification", time: afterClose(5) - 10_000, ruleId: "cooldown" },
    { kind: "rule_notification", time: afterClose(3) - 10_000, ruleId: "holding" },
    { kind: "rule_notification", time: afterClose(1) - 10_000, ruleId: "market" },
  ]);
  expect(live.view().events.filter(({ kind }) => kind === "rule_notification")).toEqual(
    notifications,
  );
});

it("1m 部署等待刚结算但尚未入库的资金费，入库后用同次 premium 推进", async () => {
  const step = TIMEFRAME_MS["1m"];
  const hour = Date.UTC(2026, 10, 17, 6);
  const key = archiveKeys.funding("BTC", "2026-11");
  const harness = createDeploymentHarness({ interval: "1m" });
  const chunk = { v: 1, coin: "BTC", month: "2026-11", revision: 1 };
  const previous = [hour - TIMEFRAME_MS["1h"] + 50, "0.01", "-0.02"];
  harness.bucket.overwrite(key, { ...chunk, rates: [previous] });
  const deployment = await harness.start(`
if (candle("premium", null, null, 0) === 0.02) strategy.notify("settled");
`);
  await harness.advanceTo(hour + step + 10_000);
  expect(deploymentView(harness.deps, deployment.id)?.deployment.cursor).toBe(hour - step);
  expect(nextDeploymentWake(harness.deps)).toBe(hour + step + 40_000);

  harness.bucket.overwrite(key, { ...chunk, rates: [previous, [hour + 50, "0.01", "0.02"]] });
  await harness.advanceTo(hour + step + 40_000);
  const view = deploymentView(harness.deps, deployment.id)!;
  expect(view.deployment.cursor).toBe(hour);
  expect(view.events).toContainEqual({
    kind: "rule_notification",
    time: hour + step,
    ruleId: "settled",
  });
});

it.each([false, true])("5m 模拟部署读取已收盘分钟，已封存=%s 时优先合并 R2", async (sealed) => {
  const close = MINUTE_START - 30_000 + TIMEFRAME_MS["5m"];
  const at = close - TIMEFRAME_MS["1m"];
  const h = createDeploymentHarness({
    interval: "5m",
    recentMarketMinutes: (coin, source, from, to) =>
      Promise.resolve(
        coin === "BTC" && source === "assetCtx" && from <= at && at < to
          ? [{ source, sample: [at, "42", "100", "100", null, "230.5"] }]
          : [],
      ),
  });
  const deployment = await h.start(`
if (candle("openInterest", null, null, 0) === 42) strategy.notify("buffered");
if (candle("openInterest", null, null, 0) === 43) strategy.notify("sealed");
`);
  if (sealed) {
    const isoHour = new Date(at).toISOString().slice(0, 13);
    await h.bucket.put(archiveKeys.assetCtx("BTC", isoHour), {
      v: 1,
      revision: 1,
      coin: "BTC",
      hour: Date.parse(isoHour + ":00:00.000Z"),
      samples: [[at, "43", "100", "100", null, "230.5"]],
    });
  }
  await h.advanceTo(close + 10_000);
  expect(
    deploymentView(h.deps, deployment.id)?.events.filter(
      ({ kind }) => kind === "rule_notification",
    ),
  ).toEqual([{ kind: "rule_notification", time: close, ruleId: sealed ? "sealed" : "buffered" }]);
});

it("分钟行情覆盖超过 8,000 块时仍能启动与恢复，只给近期判断根投影数据", async () => {
  const h = createDeploymentHarness({ interval: "1h" });
  const hour = TIMEFRAME_MS["1h"];
  const end = Date.UTC(2026, 10, 20);
  const from = end - 5_000 * hour;
  h.at(end);
  const candles = Array.from({ length: 5_000 }, (_, index) => ({
    time: from + index * hour,
    open: "100",
    high: "100",
    low: "100",
    close: "100",
    volume: "1",
  }));
  let readChunks = 0;
  const runner = createDeploymentRunner({
    ...h.deps,
    coverage: {
      market: () =>
        Promise.resolve({ coin: "BTC", candles: { "1h": { from, to: end } }, funding: null }),
    },
    archive: {
      ...h.deps.archive,
      candles: () => Promise.resolve({ rows: candles, revision: 1 }),
      marketMinuteStart: () => Promise.resolve(from),
      marketMinutes: (_coin, source, minutes) => {
        readChunks += minutes.size;
        return Promise.resolve({
          revision: 1,
          rows: [...minutes].map((at) =>
            source === "assetCtx"
              ? { source, sample: [at, "42", "100", "100", null, "1"] }
              : {
                  source,
                  sample: [at, [["HlPerp", { fundingRate: "0.001", nextFundingTime: at + hour }]]],
                },
          ),
        });
      },
    },
  });
  const versionId = h.version(`
const oi = candle("openInterest", null, null, 0);
const rate = candle("predictedFundingRate", null, null, 0);
state.bars = (state.bars ?? 0) + 1;
state.known = (state.known ?? 0) + (oi === 42 && rate === 0.001 ? 1 : 0);
state.lastKnown = oi === 42 && rate === 0.001;
`);
  const started = await runner.start({ versionId, runConfigId: h.runConfigId });
  expect(started).toMatchObject({ ok: true, deployment: { status: "running" } });
  if (!started.ok) return;
  const { id } = started.deployment;
  const warmedState = () => JSON.parse(h.deps.deployments.snapshot(id)!.signal.state);
  expect(warmedState()).toEqual({ bars: 5_000, known: 96, lastKnown: true });
  expect(readChunks).toBe(192);
  expect(await runner.pause(id)).toMatchObject({ ok: true, deployment: { status: "paused" } });
  expect(await runner.resume(id)).toMatchObject({ ok: true, deployment: { status: "running" } });
  expect(warmedState()).toEqual({ bars: 5_000, known: 96, lastKnown: true });
  expect(readChunks).toBe(384);
});

it.each([
  { interval: "5m", arrives: true },
  { interval: "5m", arrives: false },
  { interval: "15m", arrives: true },
  { interval: "15m", arrives: false },
] as const)("模拟与实盘 $interval 从收盘等结算，入库=$arrives", async ({ interval, arrives }) => {
  const step = TIMEFRAME_MS[interval];
  const hour = interval === "5m" ? MINUTE_START - 30_000 : START;
  const close = hour + step;
  const month = interval === "5m" ? "2026-11" : "2025-03";
  const key = archiveKeys.funding("BTC", month);
  const chunk = { v: 1, coin: "BTC", month, revision: 1 };
  const previous = [hour - TIMEFRAME_MS["1h"] + 50, "0.01", "0.01"];
  const source = `
const rate = candle("fundingRate", null, null, 0);
const premium = candle("premium", null, null, 0);
if (rate === 0.02 && premium === 0.02) strategy.notify("settled");
else if (Number.isNaN(rate) && Number.isNaN(premium)) strategy.notify("missing");
else strategy.notify("stale");
`;
  const paper = createDeploymentHarness({ interval });
  const live = liveStartSetup({ interval });
  for (const harness of [paper, live]) {
    harness.at(hour + 30_000);
    // 覆盖索引已过整点，但观察点要读的结算行仍是缺口。
    harness.publish(hour + 30_000);
    harness.bucket.overwrite(key, { ...chunk, rates: [previous] });
  }
  const deployment = await paper.start(source);
  const versionId = live.version(source);
  live.backtest({ versionId });
  const started = await live.runner.startLive({ ...live.request, versionId }, "mobile");
  if (!started.ok) throw new Error(JSON.stringify(started));
  const deployments = [
    { harness: paper, id: deployment.id },
    { harness: live, id: started.deployment.id },
  ];
  for (const { harness, id } of deployments) {
    const advance = async (time: number) => {
      harness.at(time);
      harness.publish(time);
      expect(await harness.runner.advance()).toEqual([]);
    };
    await advance(close + 10_000);
    expect(deploymentView(harness.deps, id)?.deployment).toMatchObject({
      cursor: hour - step,
      nextRunAt: close + 40_000,
    });
    if (arrives) {
      harness.bucket.overwrite(key, { ...chunk, rates: [previous, [hour + 50, "0.02", "0.02"]] });
      await advance(close + 40_000);
    } else {
      await advance(close + 40_000);
      await advance(close + 70_000);
      await advance(close + 100_000);
      expect(deploymentView(harness.deps, id)?.deployment).toMatchObject({
        cursor: hour - step,
        nextRunAt: close + 120_000,
      });
      await advance(close + 120_000);
    }
    const view = deploymentView(harness.deps, id)!;
    expect(view.deployment.cursor).toBe(hour);
    expect(view.events.filter(({ kind }) => kind === "rule_notification")).toEqual([
      { kind: "rule_notification", time: close, ruleId: arrives ? "settled" : "missing" },
    ]);
  }
});
