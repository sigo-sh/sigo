import { DatabaseSync } from "node:sqlite";
import { runInThisContext } from "node:vm";

import { expect, it } from "vitest";

import { readObservedCandle, type CandleRead } from "../domain/signal/candleObservation";
import type {
  StructuredCondition,
  StructuredStrategyDefinition,
} from "../domain/structured/definition";
import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { createChunkedArchive } from "../infrastructure/archive/chunkedArchive";
import { archiveKeys } from "../infrastructure/archive/chunkFormat";
import {
  SAMPLE_ARCHIVE_RANGE,
  SAMPLE_CHUNKS,
  SAMPLE_MINUTE_CHUNKS,
  SAMPLE_MINUTE_RANGE,
  sampleChunkSource,
  sampleMinuteCoverageChunks,
} from "../infrastructure/archive/sampleArchive";
import { createInProcessStrategyRpc } from "../testing/inProcessStrategyRpc";
import { createMemoryChunkBucket } from "../testing/memoryChunkBucket";
import { loadCandleObservations } from "./archive/candleObservations";

const { from } = SAMPLE_ARCHIVE_RANGE; // UTC 周三 00:00
const step = TIMEFRAME_MS["15m"];
const market = { coin: "BTC", interval: "15m" } as const;

const runtime = {
  openDatabase: () => new DatabaseSync(":memory:"),
  evaluate: (source: string, filename: string) => runInThisContext(source, { filename }),
};

it("分钟行情投影超过 Workers 的小时块读取预算时提前返回数据量超限", async () => {
  let reads = 0;
  const archive = {
    ...createChunkedArchive(sampleChunkSource),
    marketMinuteStart: () => Promise.resolve(SAMPLE_ARCHIVE_RANGE.from),
    marketMinutes: () => {
      reads++;
      return Promise.resolve({ rows: [], revision: null });
    },
  };
  const hour = TIMEFRAME_MS["1h"];
  const firstClose = SAMPLE_ARCHIVE_RANGE.from + hour;
  const oi: CandleRead = ["openInterest", null, null, 0];
  const project = (hours: number, fields: readonly CandleRead[] = [oi]) =>
    loadCandleObservations(
      archive,
      { coin: "BTC", interval: "1h" },
      fields,
      firstClose,
      firstClose + (hours - 1) * hour,
      "backtest",
    );
  expect((await project(8_000))?.marketObservationCoverage).toEqual([
    { coin: "BTC", source: "assetCtx", startedAt: SAMPLE_ARCHIVE_RANGE.from },
  ]);
  reads = 0;
  expect(await project(8_001)).toBeNull();
  expect(await project(4_001, [oi, ["predictedFundingRate", null, null, 0]])).toBeNull();
  expect(reads).toBe(0);
});

it.each(["1h", "4h", "1d"] as const)(
  "%s 跨日收盘读前一小时块，OI 变化用上一判断根自己的小时块",
  async (interval) => {
    const close = Date.UTC(2025, 1, 1);
    const minute = TIMEFRAME_MS["1m"];
    const span = TIMEFRAME_MS[interval];
    const bucket = createMemoryChunkBucket();
    for (const [at, oi] of [
      [close - span - minute, "1.1"],
      [close - minute, "1.3"],
      [close, "500"],
    ] as const) {
      const isoHour = new Date(at).toISOString().slice(0, 13);
      await bucket.put(archiveKeys.assetCtx("BTC", isoHour), {
        v: 1,
        revision: 1,
        coin: "BTC",
        hour: Date.parse(isoHour + ":00:00.000Z"),
        samples: [[at, oi, "100", "100", null, "10"]],
      });
    }
    const config = { coin: "BTC", interval };
    const reads: CandleRead[] = [
      ["openInterest", null, null, 0],
      ["openInterestChange", null, null, 0],
    ];
    const result = await loadCandleObservations(
      createChunkedArchive(bucket),
      config,
      reads,
      close,
      close + span,
      "backtest",
    );
    expect(reads.map((read) => readObservedCandle(result?.columns, config, close, read))).toEqual([
      1.3, 0.2,
    ]);
    expect(
      reads.map((read) => readObservedCandle(result?.columns, config, close + span, read)),
    ).toEqual([NaN, NaN]);
  },
);

function fixture(legacy: boolean) {
  const month = "2025-01";
  const chunks = new Map(SAMPLE_CHUNKS);
  chunks.set(archiveKeys.candles("BTC", "15m", month), {
    v: 1,
    ...market,
    month,
    revision: 1,
    candles: Array.from({ length: 10 }, (_, index) => [
      from + index * step,
      "100",
      "100",
      "100",
      "100",
      "1",
      ...(legacy ? [] : [index]),
    ]),
  });
  chunks.set(archiveKeys.funding("BTC", month), {
    v: 1,
    coin: "BTC",
    month,
    revision: 1,
    rates: [
      [from + 50, "0.01", ...(legacy ? [] : ["0.02"])],
      [from + 4 * step + 50, "-0.01", "-0.02"],
    ],
  });
  chunks.set(archiveKeys.funding("BTC", "2024-12"), {
    v: 1,
    coin: "BTC",
    month: "2024-12",
    revision: 1,
    rates: [[from - 4 * step + 50, "0.01", "0.05"]],
  });
  return createInProcessStrategyRpc(runtime, chunks, market);
}

function compare(
  id: string,
  right: string,
  op: Extract<StructuredCondition, { kind: "compare" }>["op"] = "eq",
): StructuredCondition {
  return {
    kind: "compare",
    op,
    left: { kind: "observation", id },
    right: { kind: "parameter", id: right },
  };
}

const definition: StructuredStrategyDefinition = {
  schemaVersion: 1,
  parameters: [
    { id: "zero", title: "Zero", kind: "int", defval: 0 },
    { id: "one", title: "One", kind: "int", defval: 1 },
    { id: "three", title: "Three", kind: "int", defval: 3 },
    { id: "minute", title: "Minute", kind: "int", defval: 45 },
  ],
  observations: [
    { id: "count", kind: "candle", field: "tradeCount" },
    { id: "hour", kind: "candle", field: "utcHour" },
    { id: "minute", kind: "candle", field: "utcMinute" },
    { id: "weekday", kind: "candle", field: "utcWeekday" },
    { id: "rate", kind: "funding", field: "rate" },
    { id: "premium", kind: "funding", field: "premium" },
    { id: "position", kind: "position", field: "hasPosition" },
    { id: "direction", kind: "position", field: "direction" },
    { id: "sinceOpen", kind: "position", field: "barsSinceOpen" },
    { id: "sinceClose", kind: "position", field: "barsSinceClose" },
  ],
  rules: {
    entryExit: [
      {
        id: "entry",
        condition: {
          kind: "and",
          conditions: [
            compare("count", "three"),
            compare("hour", "zero"),
            compare("minute", "minute"),
            compare("weekday", "three"),
            compare("rate", "zero", "gt"),
            compare("premium", "zero", "gt"),
            compare("position", "zero"),
          ],
        },
        action: { kind: "open", direction: "long", entryId: "long" },
      },
      {
        id: "exit",
        condition: {
          kind: "and",
          conditions: [compare("direction", "one"), compare("sinceOpen", "one")],
        },
        action: { kind: "close", entryId: "long" },
      },
      {
        id: "cooldown",
        condition: {
          kind: "and",
          conditions: [
            compare("position", "zero"),
            compare("sinceClose", "one"),
            compare("sinceOpen", "three"),
          ],
        },
        action: { kind: "notify" },
      },
    ],
  },
};

async function backtest(
  legacy: boolean,
  script: Parameters<ReturnType<typeof fixture>["saveStrategyVersion"]>[0]["request"],
) {
  const rpc = fixture(legacy);
  const save = await rpc.saveStrategyVersion({ ownerId: "owner", request: script });
  if (!save.ok) throw new Error(JSON.stringify(save));
  const run = await rpc.runStrategyBacktest({
    ownerId: "owner",
    request: {
      versionId: save.version.id,
      config: { ...market, leverage: 1 },
      lookback: { amount: 1, unit: "years" },
    },
  });
  if (!run.ok || run.backtest.outcome.status !== "completed") throw new Error(JSON.stringify(run));
  const details = await rpc.getBacktestDetails("owner", run.backtest.id);
  if (!details.ok) throw new Error(JSON.stringify(details));
  return { report: run.backtest.outcome.result, ...details.details };
}

it("UTC 开盘分量、已结算资金费、成交笔数与账本根数和手写 DSL 回测逐字节一致", async () => {
  const actual = await backtest(false, { name: "Rules", definition });
  const expected = await backtest(false, {
    name: "Code",
    source: `
const zero = input.int("Zero", 0);
const one = input.int("One", 1);
const three = input.int("Three", 3);
const minute = input.int("Minute", 45);
if (candle("tradeCount", null, null, 0) === three &&
    candle("utcHour", null, null, 0) === zero && candle("utcMinute", null, null, 0) === minute &&
    candle("utcWeekday", null, null, 0) === three &&
    candle("fundingRate", null, null, 0) > zero && candle("premium", null, null, 0) > zero &&
    strategy.has_position === zero) strategy.entry("long", "long");
else if (strategy.position_direction === one && strategy.bars_since_open === one) strategy.close("long");
else if (strategy.has_position === zero && strategy.bars_since_close === one &&
    strategy.bars_since_open === three) strategy.notify("cooldown");
`,
  });
  expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
  expect(actual.fills).toEqual([
    expect.objectContaining({ action: "open", time: from + 4 * step }),
    expect.objectContaining({ action: "close", time: from + 6 * step }),
  ]);
  expect(actual.notifications).toEqual([
    { kind: "rule_notification", time: from + 8 * step, ruleId: "cooldown" },
  ]);
});

it.each(["count", "premium"])("旧归档的 %s 缺值时取非仍为未知", async (id) => {
  const actual = await backtest(true, {
    name: "Legacy",
    definition: {
      ...definition,
      rules: {
        entryExit: [
          {
            id: "must-not-trigger",
            condition: {
              kind: "and",
              conditions: [
                compare("rate", "zero", "gt"),
                { kind: "not", condition: compare(id, "zero", "lt") },
              ],
            },
            action: { kind: "open", direction: "long", entryId: "long" },
          },
        ],
      },
    },
  });
  expect(actual.fills).toEqual([]);
});

it.each(["1m", "5m"] as const)(
  "%s 分钟行情只读收盘前最后一分钟，缺采及开采前的条件不成立",
  async (interval) => {
    const market = { coin: "BTC", interval } as const;
    const hour = SAMPLE_MINUTE_RANGE.from + TIMEFRAME_MS["1h"];
    const minute = TIMEFRAME_MS["1m"];
    const step = TIMEFRAME_MS[interval];
    const chunks = new Map([...SAMPLE_MINUTE_CHUNKS, ...sampleMinuteCoverageChunks()]);
    const ctx = (time: number, oi: string) => [time, oi, "100.01", "100", null, "123.45"];
    chunks.set(`asset-ctx/BTC/${new Date(hour - 1).toISOString().slice(0, 13)}.json`, {
      v: 1,
      coin: "BTC",
      hour: hour - TIMEFRAME_MS["1h"],
      revision: 1,
      samples: [ctx(hour - minute, "0.1")],
    });
    chunks.set(`asset-ctx/BTC/${new Date(hour).toISOString().slice(0, 13)}.json`, {
      v: 1,
      coin: "BTC",
      hour,
      revision: 1,
      samples: [ctx(hour + step - minute, "0.3"), ctx(hour + 3 * step - minute, "0.4")],
    });
    const iso = new Date(hour).toISOString();
    chunks.set(`predicted-fundings/BTC/${iso.slice(0, 10)}/${iso.slice(11, 13)}.json`, {
      v: 1,
      coin: "BTC",
      hour,
      revision: 1,
      samples: [
        [
          hour + step - minute + 12_345,
          [
            ["HlPerp", { fundingRate: "0.00001", nextFundingTime: hour + 3_600_000 }],
            [
              "BinPerp",
              {
                fundingRate: "0.00012",
                fundingIntervalHours: 4,
                nextFundingTime: hour + 3_600_000,
              },
            ],
            [
              "BybitPerp",
              {
                fundingRate: "0.00008",
                fundingIntervalHours: 8,
                nextFundingTime: hour + 3_600_000,
              },
            ],
          ],
        ],
      ],
    });
    const rpc = createInProcessStrategyRpc(runtime, chunks, market);
    const save = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Minute market data",
        source: `
if (candle("openInterest", null, null, 0) === 0.1 &&
    Number.isNaN(candle("predictedFundingRate", null, null, 0))) strategy.notify("first");
if (candle("openInterest", null, null, 0) === 0.3 &&
    candle("openInterestChange", null, null, 0) === 0.2 &&
    candle("markOracleBasis", null, null, 0) === 0.0001 &&
    candle("volume24h", null, null, 0) === 123.45 &&
    candle("predictedFundingRate", null, null, 0) === 0.00001 &&
    candle("binanceFundingSpread", null, null, 0) === 0.00002 &&
    candle("bybitFundingSpread", null, null, 0) === 0) strategy.notify("complete");
if (candle("openInterest", null, null, 2) === 0.1 &&
    Number.isNaN(candle("openInterest", null, null, 0))) strategy.notify("gap");
if (candle("openInterest", null, null, 0) === 0.4 &&
    Number.isNaN(candle("openInterestChange", null, null, 0))) strategy.notify("no-previous");
`,
      },
    });
    if (!save.ok) throw new Error(JSON.stringify(save));
    const run = await rpc.runStrategyBacktest({
      ownerId: "owner",
      request: {
        versionId: save.version.id,
        config: { ...market, leverage: 1 },
        lookback: { amount: 1, unit: "years" },
      },
    });
    if (!run.ok || run.backtest.outcome.status !== "completed")
      throw new Error(JSON.stringify(run));
    expect(run.backtest.outcome.result.marketObservationCoverage).toEqual([
      { coin: "BTC", source: "assetCtx", startedAt: hour - minute },
      { coin: "BTC", source: "predictedFunding", startedAt: hour + step - minute + 12_345 },
    ]);
    const result = await rpc.getBacktestDetails("owner", run.backtest.id);
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.details.notifications).toEqual([
      { kind: "rule_notification", time: hour, ruleId: "first" },
      { kind: "rule_notification", time: hour + step, ruleId: "complete" },
      { kind: "rule_notification", time: hour + 2 * step, ruleId: "gap" },
      { kind: "rule_notification", time: hour + 3 * step, ruleId: "no-previous" },
    ]);
  },
);

it.each(["1m", "5m"] as const)(
  "%s 整点收盘读前一小时，缺应属整点即未知且回看使用原判断时点",
  async (interval) => {
    const market = { coin: "BTC", interval } as const;
    const hour = SAMPLE_MINUTE_RANGE.from + TIMEFRAME_MS["1h"];
    const chunks = new Map([...SAMPLE_MINUTE_CHUNKS, ...sampleMinuteCoverageChunks()]);
    chunks.set(archiveKeys.funding("BTC", "2026-11"), {
      v: 1,
      coin: "BTC",
      month: "2026-11",
      revision: 1,
      rates: [
        [SAMPLE_MINUTE_RANGE.from + 50, "-0.01", "-0.02"],
        [hour, "0.01", "0.02"],
      ],
    });
    const rpc = createInProcessStrategyRpc(runtime, chunks, market);
    const save = await rpc.saveStrategyVersion({
      ownerId: "owner",
      request: {
        name: "Minute funding",
        source: `
if (candle("fundingRate", null, null, 0) === 0.01 && candle("premium", null, null, 0) === 0.02 &&
    candle("premium", null, null, 1) === -0.02) strategy.notify("settled");
if (Number.isNaN(candle("fundingRate", null, null, 0)) &&
    Number.isNaN(candle("premium", null, null, 0)) &&
    candle("premium", null, null, 1) === 0.02) strategy.notify("missing");
`,
      },
    });
    if (!save.ok) throw new Error(JSON.stringify(save));
    const run = await rpc.runStrategyBacktest({
      ownerId: "owner",
      request: {
        versionId: save.version.id,
        config: { ...market, leverage: 1 },
        lookback: { amount: 1, unit: "years" },
      },
    });
    if (!run.ok || run.backtest.outcome.status !== "completed")
      throw new Error(JSON.stringify(run));
    const result = await rpc.getBacktestDetails("owner", run.backtest.id);
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.details.notifications).toEqual([
      { kind: "rule_notification", time: hour + TIMEFRAME_MS[interval], ruleId: "settled" },
      {
        kind: "rule_notification",
        time: hour + TIMEFRAME_MS["1h"] + TIMEFRAME_MS[interval],
        ruleId: "missing",
      },
    ]);
  },
);

it("资金费观察点只能选币，结构化与手写 DSL 都拒绝指定周期", async () => {
  const rpc = fixture(false);
  const structured = await rpc.saveStrategyVersion({
    ownerId: "owner",
    request: {
      name: "Invalid funding selector",
      definition: {
        ...definition,
        observations: definition.observations.map((observation) =>
          observation.kind === "funding" ? { ...observation, interval: "1h" } : observation,
        ),
      },
    },
  });
  expect(structured).toMatchObject({
    ok: false,
    error: "invalid_definition",
    issues: expect.arrayContaining([
      expect.objectContaining({ path: ["observations", 5, "interval"] }),
    ]),
  });
  const code = await rpc.saveStrategyVersion({
    ownerId: "owner",
    request: {
      name: "Invalid candle selector",
      source: 'candle("premium", null, "1h", 0);',
    },
  });
  expect(code).toMatchObject({ ok: false });
});
