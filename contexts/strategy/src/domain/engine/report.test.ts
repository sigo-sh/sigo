import { describe, expect, it } from "vitest";

import type { CompiledScript, StrategyDsl } from "../signal/dsl";
import type { ArchiveCandle } from "../value-objects/marketData";
import { RunConfigSchema } from "../value-objects/runConfig";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import { runBacktest, type BacktestResult } from "./backtest";

// 回测报告里引擎给出的部分（spec §4，SIGLA-1875）：逐笔交易的 MAE / MFE、权益曲线逐点的「买入持有」。
// MAE / MFE 只用确定发生在持仓期间的价格：整根持有的 K 线用最高 / 最低价；开平仓那根只用开盘价、成交价与收盘价
// （不知道盘中先高还是先低）。滑点 0，期望值逐笔手算。

const H1 = TIMEFRAME_MS["1h"];
const T0 = Date.UTC(2025, 0, 1);
const MARKET = {
  coin: "TEST",
  szDecimals: 2,
  maxLeverage: 10,
  marginTiers: [{ lowerBound: "0", maxLeverage: 10 }],
};

type Ohlc = readonly [open: number, high: number, low: number, close: number];

function run(script: CompiledScript, rows: readonly Ohlc[]): BacktestResult {
  const candles: ArchiveCandle[] = rows.map(([open, high, low, close], index) => ({
    time: T0 + index * H1,
    open: String(open),
    high: String(high),
    low: String(low),
    close: String(close),
    volume: "1",
  }));
  const outcome = runBacktest({
    script,
    config: RunConfigSchema.parse({
      coin: "TEST",
      interval: "1h",
      leverage: 1,
      costs: { slippageBps: 0 },
    }),
    market: MARKET,
    candles,
    funding: [],
  });
  if (!outcome.ok) throw new Error(outcome.error.message);
  return outcome.result;
}

function onBar(rows: readonly Ohlc[], acts: Record<number, (dsl: StrategyDsl) => void>) {
  const closes = rows.map((row) => row[3]);
  return (dsl: StrategyDsl) => acts[closes.indexOf(dsl.close.at(0))]?.(dsl);
}

const excursions = (result: BacktestResult) =>
  result.trades.map(({ mae, mfe, maePct, mfePct }) => ({ mae, mfe, maePct, mfePct }));
const TEN = { qty: 10, qty_type: "fixed" } as const;

describe("MAE / MFE", () => {
  it("开盘市价进、开盘市价出：整根持有的 K 线算最高 / 最低价，平仓那根只算开盘价", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 106, 97, 103],
      [103, 108, 101, 107],
      [105, 109, 95, 96],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => strategy.entry("L", "long", TEN),
        2: ({ strategy }) => strategy.close("L"),
      }),
      rows,
    );
    // 最低 97、最高 108（第 3 根的 95 / 109 在平仓之后）：(97 − 100) × 10、(108 − 100) × 10
    expect(excursions(result)).toEqual([
      { mae: "-30", mfe: "80", maePct: "-3.0000", mfePct: "8.0000" },
    ]);
  });

  it("盘中止损：止损那根只算开盘价与止损价，不算它的最高 / 最低价", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 104, 98, 102],
      [101, 107, 94, 95],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", TEN);
          strategy.exit("SL", "L", { stop: 96 });
        },
      }),
      rows,
    );
    expect(excursions(result)).toEqual([
      { mae: "-40", mfe: "40", maePct: "-4.0000", mfePct: "4.0000" },
    ]);
  });

  it("盘中限价进：成交那根只算成交价与收盘价", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 97, 99],
      [99, 100, 98.5, 99.5],
      [99.6, 99.8, 99.4, 99.7],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => strategy.entry("L", "long", { ...TEN, limit: 98 }),
        2: ({ strategy }) => strategy.close("L"),
      }),
      rows,
    );
    // 98 成交；之后见过 99（收盘）、98.5 ~ 100（整根）、99.6（平仓）：MAE 0、MFE (100 − 98) × 10
    expect(excursions(result)).toEqual([
      { mae: "0", mfe: "20", maePct: "0.0000", mfePct: "2.0408" },
    ]);
  });

  it("空头：不利方向是上涨", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 103, 96, 97],
      [97, 97.5, 96.5, 97.2],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => strategy.entry("S", "short", TEN),
        1: ({ strategy }) => strategy.close("S"),
      }),
      rows,
    );
    expect(excursions(result)).toEqual([
      { mae: "-30", mfe: "40", maePct: "-3.0000", mfePct: "4.0000" },
    ]);
  });
});

it("浮点漂移回归：小数价位的 MAE / MFE 与买入持有逐位精确", () => {
  const rows: Ohlc[] = [
    [0.1, 0.1, 0.1, 0.1],
    [1.1, 1.4, 1, 1.2],
    [1.3, 1.35, 1.25, 0.3],
  ];
  const result = run(
    onBar(rows, {
      0: ({ strategy }) => strategy.entry("L", "long", { qty: 3, qty_type: "fixed" }),
      1: ({ strategy }) => strategy.close("L"),
    }),
    rows,
  );
  // (1 − 1.1) × 3 = −0.3（Number 得 −0.30000000000000027）；(1.4 − 1.1) × 3 = 0.9
  expect(excursions(result)[0]).toMatchObject({ mae: "-0.3", mfe: "0.9" });
  expect(excursions(result)[0]?.mae).not.toBe("-0.30000000000000027");
  // 10000 × 0.3 ÷ 0.1 = 30000（Number 得 29999.999999999996）
  expect(result.equityCurve.at(-1)?.buyAndHold).toBe("30000");
});

it("买入持有：首根开盘用全部初始资金 1 倍买入，逐点按收盘价计，不计费用", () => {
  const rows: Ohlc[] = [
    [100, 100, 100, 100],
    [100, 106, 97, 103],
    [103, 108, 101, 107],
    [105, 109, 95, 96],
  ];
  const result = run(() => undefined, rows);
  expect(result.equityCurve.map((point) => point.buyAndHold)).toEqual([
    "10000",
    "10300",
    "10700",
    "9600",
  ]);
  expect(result.summary.buyAndHold).toEqual({ finalEquity: "9600", returnPct: "-4.0000" });
});
