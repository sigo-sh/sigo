// SIG-206：1m 部署单日的沙箱调用数与引擎 CPU、分钟周期回测的 CPU 与行情载荷。本机 Node 跑真引擎代替沙箱（不部署）。
// 复跑：在 contexts/strategy 下 `../../node_modules/.bin/tsx ../../docs/spikes/strategy-minute-cadence/measure.mts > ../../docs/spikes/strategy-minute-cadence/results/local.json`
import { performance } from "node:perf_hooks";

const ROOT = new URL("../../../contexts/strategy/src/", import.meta.url).pathname;
const { stepEngine, warmupEngine } = await import(`${ROOT}domain/engine/session.ts`);
const { runBacktest } = await import(`${ROOT}domain/engine/backtest.ts`);
const { compileForTest } = await import(`${ROOT}domain/script/__fixtures__/loadCompiled.ts`);
const { compileStructuredStrategy } = await import(`${ROOT}domain/structured/compileDefinition.ts`);
const { STRUCTURED_STRATEGY_EXAMPLE } = await import(
  `${ROOT}domain/guide/structuredStrategyGuide.ts`
);
const { OFFICIAL_TEMPLATES } = await import(`${ROOT}domain/templates/officialTemplates.ts`);
const { RunConfigSchema } = await import(`${ROOT}domain/value-objects/runConfig.ts`);
const sample = (
  await import(`${ROOT}infrastructure/archive/sample/candles-BTC-1m-2026-11-17.json`, {
    with: { type: "json" },
  })
).default;
const funding = (
  await import(`${ROOT}infrastructure/archive/sample/funding-BTC-2026-11.json`, {
    with: { type: "json" },
  })
).default;
const market = {
  coin: "BTC",
  szDecimals: 5,
  maxLeverage: 40,
  marginTiers: [
    { lowerBound: "0", maxLeverage: 40 },
    { lowerBound: "150000000", maxLeverage: 20 },
  ],
};

const M1 = 60_000;
const DAY = 1440;
const base = (sample as any[]).flatMap((h) =>
  h.candles.map(([time, open, high, low, close, volume, n]: any[]) => ({
    time,
    open,
    high,
    low,
    close,
    volume,
    n,
  })),
);
/** 循环样例日生成任意长度的 1m（时间平移；价格照抄样例日）。 */
function minutes(count: number, start = base[0].time) {
  return Array.from({ length: count }, (_, i) => ({ ...base[i % DAY], time: start + i * M1 }));
}
const rates = (from: number, count: number) =>
  Array.from({ length: Math.ceil(count / 60) + 1 }, (_, i) => ({
    time: from + i * 3_600_000 + 50,
    rate: "0.0000125",
  }));

const structured = compileStructuredStrategy(STRUCTURED_STRATEGY_EXAMPLE);
if (!structured.ok) throw new Error("structured example invalid");
const scripts: [string, string][] = [
  ["structured-example", structured.source],
  ...OFFICIAL_TEMPLATES.map((t: any) => [t.id, t.source] as [string, string]),
];

function cpu<T>(fn: () => T): { value: T; ms: number } {
  const before = process.cpuUsage();
  const value = fn();
  const used = process.cpuUsage(before);
  return { value, ms: (used.user + used.system) / 1000 };
}
const pct = (xs: number[], p: number) =>
  [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]!;

const results: Record<string, unknown> = {};
for (const [id, source] of scripts) {
  const { script } = compileForTest(source);
  const config = RunConfigSchema.parse({
    coin: "BTC",
    interval: "1m",
    leverage: 3,
    initialCapital: "10000",
  });
  // ---- 1m 部署一天：预热 5000 根 + 1440 次推进（每次过一遍 JSON，近似 RPC 的序列化）
  const series = minutes(5000 + DAY);
  const warm = series.slice(0, 5000);
  const w = cpu(() => warmupEngine({ script, config, market, candles: warm }));
  if (!w.value.ok) throw new Error(`${id} warmup failed ${JSON.stringify(w.value.error)}`);
  let snapshot = w.value.snapshot;
  const stepMs: number[] = [];
  const serdeMs: number[] = [];
  const inBytes: number[] = [];
  const outBytes: number[] = [];
  const allRates = rates(series[0].time, series.length);
  for (const candle of series.slice(5000)) {
    const input = {
      config,
      market,
      snapshot,
      candle,
      funding: allRates.filter((r) => r.time >= candle.time && r.time < candle.time + M1),
      mode: "trade" as const,
      stopOnLiquidation: true,
    };
    const s1 = cpu(() => JSON.parse(JSON.stringify(input)));
    inBytes.push(JSON.stringify(input).length);
    const step = cpu(() => stepEngine({ ...s1.value, script }));
    stepMs.push(step.ms);
    const s2 = cpu(() => JSON.parse(JSON.stringify(step.value)));
    outBytes.push(JSON.stringify(step.value).length);
    serdeMs.push(s1.ms + s2.ms);
    snapshot = s2.value.snapshot;
  }
  // ---- 回测：35,040 根（= 一年 15m 的量）与 43,200 根（30 天 1m）
  const backtests: Record<string, unknown> = {};
  for (const bars of [8_640, 35_040, 43_200, 100_800]) {
    const candles = minutes(bars);
    const t0 = performance.now();
    const b = cpu(() =>
      runBacktest({ script, config, market, candles, funding: rates(candles[0].time, bars) }),
    );
    backtests[bars] = {
      cpuMs: Math.round(b.ms),
      wallMs: Math.round(performance.now() - t0),
      ok: b.value.ok,
      payloadMB: +(JSON.stringify(candles).length / 1e6).toFixed(2),
      trades: b.value.ok ? b.value.result.trades.length : null,
    };
  }
  results[id] = {
    warmup5000: { cpuMs: Math.round(w.ms) },
    dayOf1440Steps: {
      engineCpuMs: {
        total: Math.round(stepMs.reduce((a, b) => a + b, 0)),
        p50: +pct(stepMs, 0.5).toFixed(2),
        p95: +pct(stepMs, 0.95).toFixed(2),
        max: +Math.max(...stepMs).toFixed(2),
      },
      jsonSerdeCpuMs: {
        total: Math.round(serdeMs.reduce((a, b) => a + b, 0)),
        p50: +pct(serdeMs, 0.5).toFixed(2),
      },
      stepInputKB: {
        p50: Math.round(pct(inBytes, 0.5) / 1024),
        max: Math.round(Math.max(...inBytes) / 1024),
      },
      stepOutputKB: { p50: Math.round(pct(outBytes, 0.5) / 1024) },
    },
    backtests,
  };
}
console.log(
  JSON.stringify(
    { node: process.version, cpu: (await import("node:os")).cpus()[0]?.model, results },
    null,
    2,
  ),
);
