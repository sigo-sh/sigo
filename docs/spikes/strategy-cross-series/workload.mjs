import { createDynamicWorkerSandbox } from "strategy/src/sandbox/dynamicWorkerSandbox";

import { loadCandleObservations } from "@sigla/strategy/src/application/archive/candleObservations";
import { compiledCandleReads } from "@sigla/strategy/src/domain/script/compiledScript";
import { compileScript } from "@sigla/strategy/src/domain/script/compileScript";
import { RunConfigSchema } from "@sigla/strategy/src/domain/value-objects/runConfig";
import { TIMEFRAME_MS } from "@sigla/strategy/src/domain/value-objects/timeframe";

const start = Date.UTC(2025, 0, 1);
const barMs = TIMEFRAME_MS["15m"];
const config = RunConfigSchema.parse({ coin: "BTC", interval: "15m", leverage: 2 });
const market = {
  coin: "BTC",
  szDecimals: 5,
  maxLeverage: 40,
  marginTiers: [{ lowerBound: "0", maxLeverage: 40 }],
};

function bar(time, index) {
  const price = 100 + 3 * Math.sin(index / 73);
  return {
    time,
    open: price.toFixed(4),
    high: (price + 0.5).toFixed(4),
    low: (price - 0.5).toFixed(4),
    close: price.toFixed(4),
    volume: "1",
  };
}

const archive = {
  async candles(coin, interval, from, to) {
    const step = TIMEFRAME_MS[interval];
    const rows = [];
    for (let time = Math.ceil(from / step) * step; time < to; time += step)
      rows.push(bar(time, Math.floor((time - start) / step) + coin.charCodeAt(0)));
    return { rows, revision: 1 };
  },
};

const selectors = [
  ["ETH", "15m"],
  ["SOL", "15m"],
  ["HYPE", "15m"],
  ["ETH", "4h"],
];
const calls = selectors.flatMap(([coin, interval]) =>
  Array.from({ length: 4 }, (_, offset) => `candle("close", "${coin}", "${interval}", ${offset})`),
);
const compiled = compileScript(`
const closeMean = (${calls.join(" + ")}) / ${calls.length};
const trend = ta.ema(closeMean, 21);
const above = ta.crossover(close.at(0), trend);
const below = ta.crossunder(close.at(0), trend);
if (above) strategy.entry("long", "long", { qty: 25 });
if (below) strategy.close("long");
`);
if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
const version = { id: "00000000-0000-4000-8000-000000000200", compiled: compiled.compiled };
const bundle = { versionIds: [version.id], loadCode: () => [version] };
const request = { bundle, versionId: version.id };
const reads = compiledCandleReads(version.compiled);

async function inputOf(candles) {
  const firstClose = candles[0].time + barMs;
  const lastClose = candles.at(-1).time + barMs;
  const loaded = await loadCandleObservations(archive, config, reads, firstClose, lastClose);
  if (loaded === null) throw new Error("fixture exceeds the candle input limit");
  return { config, market, funding: [], candles, candleColumns: loaded.columns };
}

export const backtestInput = (count) =>
  inputOf(Array.from({ length: count }, (_, index) => bar(start + index * barMs, index)));

async function stepInputs(sandbox) {
  const warm = await backtestInput(5_000);
  const warmed = await sandbox.warmup({ ...request, input: warm });
  if (!warmed.ok) throw new Error(warmed.error.message);
  const next = await inputOf([bar(start + 5_000 * barMs, 5_000)]);
  const {
    candles: [candle],
    ...input
  } = next;
  return { ...input, candle, snapshot: warmed.snapshot, mode: "trade" };
}

let backtest;
let step;

function payloadShape({ candleColumns, ...input }) {
  return {
    ...input,
    candleColumns: Object.fromEntries(
      Object.entries(candleColumns).map(([key, column]) => [
        key,
        { ...column, values: column.values.length },
      ]),
    ),
  };
}

export const workload = {
  async fetch(req, env) {
    const url = new URL(req.url);
    const sandbox = createDynamicWorkerSandbox(env.LOADER);
    if (url.pathname === "/prepare") {
      backtest = await backtestInput(Number(url.searchParams.get("bars")));
      step = await stepInputs(sandbox);
      return Response.json({ backtest: payloadShape(backtest), step: payloadShape(step) });
    }
    const count = Number(url.searchParams.get("count") ?? 1);
    let summary;
    for (let index = 0; index < count; index += 1) {
      if (url.pathname === "/step") {
        const result = await sandbox.step({ ...request, input: step });
        if (!result.ok || result.outcome.error !== null) throw new Error("step failed");
        summary = { bars: result.outcome.snapshot.signal.bars.length };
      } else {
        const outcome = await sandbox.backtest({ ...request, input: backtest });
        if (!outcome.ok) throw new Error(outcome.error.message);
        summary = { bars: outcome.result.period.bars, fills: outcome.result.fills.length };
      }
    }
    return Response.json(summary);
  },
};
