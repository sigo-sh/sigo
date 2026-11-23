import { describe, expect, it } from "vitest";

import type { CompiledScript } from "./dsl";
import { createSignalRuntime, type SignalBar } from "./runtime";
import { ScriptError } from "./scriptError";

function bars(closes: readonly number[]): SignalBar[] {
  return closes.map((close) => ({ open: close, high: close, low: close, close, volume: 1 }));
}

/** 逐根跑脚本，把每根的 `record` 值收集起来。 */
function series(closes: readonly number[], body: (dsl: Parameters<CompiledScript>[0]) => number) {
  const out: number[] = [];
  const runtime = createSignalRuntime((dsl) => void out.push(body(dsl)), {});
  for (const bar of bars(closes)) runtime.evaluate(bar);
  return out;
}

describe("ta.*（参考值）", () => {
  it("sma：满窗才出值", () => {
    expect(series([1, 2, 3, 4, 5], ({ ta, close }) => ta.sma(close, 3))).toEqual([
      Number.NaN,
      Number.NaN,
      2,
      3,
      4,
    ]);
  });

  it("ema：首个满窗 SMA 作种子，α = 2/(n+1)", () => {
    // n = 3 → α = 0.5：种子 (2+4+6)/3 = 4；0.5·8 + 0.5·4 = 6；0.5·12 + 0.5·6 = 9
    expect(series([2, 4, 6, 8, 12], ({ ta, close }) => ta.ema(close, 3))).toEqual([
      Number.NaN,
      Number.NaN,
      4,
      6,
      9,
    ]);
  });

  it("rsi(14)：Wilder 平滑，对齐 StockCharts 的 RSI 计算示例", () => {
    // https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/relative-strength-index-rsi
    const closes = [
      44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826,
      45.8931, 46.0328, 45.614, 46.282, 46.282, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439,
      46.2122, 46.2521, 45.7137, 46.4515, 45.7835, 45.3548, 44.0288, 44.1783, 44.2181, 44.5672,
      43.4205, 42.6628, 43.1314,
    ];
    const rsi = series(closes, ({ ta, close }) => ta.rsi(close, 14));
    expect(rsi.slice(0, 14).every(Number.isNaN)).toBe(true);
    expect(rsi.slice(14).map((value) => Number(value.toFixed(2)))).toEqual([
      70.53, 66.32, 66.55, 69.41, 66.36, 57.97, 62.93, 63.26, 56.06, 62.38, 54.71, 50.42, 39.99,
      41.46, 41.87, 45.46, 37.3, 33.08, 37.77,
    ]);
  });

  it("rsi：只涨不跌为 100，只跌不涨为 0", () => {
    expect(series([1, 2, 3, 4], ({ ta, close }) => ta.rsi(close, 3)).at(-1)).toBe(100);
    expect(series([4, 3, 2, 1], ({ ta, close }) => ta.rsi(close, 3)).at(-1)).toBe(0);
  });

  it("crossover / crossunder：本根越过且上一根未越过", () => {
    const closes = [1, 2, 3, 2, 1];
    const over = series(closes, ({ ta, close }) => Number(ta.crossover(close, 2)));
    const under = series(closes, ({ ta, close }) => Number(ta.crossunder(close, 2)));
    expect(over).toEqual([0, 0, 1, 0, 0]);
    expect(under).toEqual([0, 0, 0, 0, 1]);
  });

  it("指标的输入可以是派生值（指标套指标）", () => {
    const out = series([1, 2, 3, 4, 5, 6], ({ ta, close }) => ta.sma(ta.sma(close, 2), 2));
    // sma2 = NaN, 1.5, 2.5, 3.5, 4.5, 5.5 → 再 sma2 = NaN, NaN, 2, 3, 4, 5
    expect(out).toEqual([Number.NaN, Number.NaN, 2, 3, 4, 5]);
  });

  it("把 ta.* 放进只在部分 K 线执行的分支：报 indicator_order_changed", () => {
    const run = () =>
      series([1, 2, 3], ({ ta, close }) => (close.at(0) > 1 ? ta.ema(close, 2) : ta.sma(close, 2)));
    expect(run).toThrow(ScriptError);
    expect(run).toThrow(/indicator call #1 was sma\(2\) on an earlier bar but ema\(2\) now/);
  });

  it("length 非正整数：invalid_argument", () => {
    expect(() => series([1], ({ ta, close }) => ta.sma(close, 0))).toThrow(
      /ta.sma: length must be an integer/,
    );
  });
});
