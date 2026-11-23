import { describe, expect, it } from "vitest";

import type { CompiledScript } from "./dsl";
import { createSignalRuntime, type SignalBar } from "./runtime";

// SIGLA-1979 补齐的 `ta.*`：参考值按 Pine v6 的定义手算（推导写在用例里），文档见
// https://www.tradingview.com/pine-script-reference/v6/#fun_ta.highest（同页 `#fun_ta.<名字>`）。

type Dsl = Parameters<CompiledScript>[0];

function closeBars(closes: readonly number[]): SignalBar[] {
  return closes.map((close) => ({ open: close, high: close, low: close, close, volume: 1 }));
}

/** 逐根跑脚本，收集每根 `body` 的返回值。 */
function run<T>(bars: readonly SignalBar[], body: (dsl: Dsl) => T): T[] {
  const out: T[] = [];
  const runtime = createSignalRuntime((dsl) => void out.push(body(dsl)), {});
  for (const bar of bars) runtime.evaluate(bar);
  return out;
}

function expectClose(actual: readonly number[], expected: readonly number[]) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, index) => {
    const want = expected[index] ?? Number.NaN;
    if (Number.isNaN(want)) expect(value, `bar ${index}`).toBeNaN();
    else expect(value, `bar ${index}`).toBeCloseTo(want, 10);
  });
}

const NaN_ = Number.NaN;

describe("highest / lowest / change", () => {
  it("highest / lowest：最近 length 根含本根，窗口没满为 NaN", () => {
    const bars = closeBars([3, 1, 4, 1, 5, 9, 2]);
    // 窗口 [3,1,4] [1,4,1] [4,1,5] [1,5,9] [5,9,2]
    expect(run(bars, ({ ta, close }) => ta.highest(close, 3))).toEqual([NaN_, NaN_, 4, 4, 5, 9, 9]);
    expect(run(bars, ({ ta, close }) => ta.lowest(close, 3))).toEqual([NaN_, NaN_, 1, 1, 1, 1, 2]);
  });

  it("change：本根减 length 根之前，length 缺省 1", () => {
    const bars = closeBars([10, 12, 9, 15]);
    expect(run(bars, ({ ta, close }) => ta.change(close))).toEqual([NaN_, 2, -3, 6]);
    expect(run(bars, ({ ta, close }) => ta.change(close, 2))).toEqual([NaN_, NaN_, -1, 3]);
  });

  it("窗口里有 NaN（指标套指标的前几根）：NaN，直到窗口滑过去", () => {
    // sma(2) = NaN, 1.5, 2.5, 3.5, 4.5 → highest(…, 2) = NaN, NaN, 2.5, 3.5, 4.5
    const bars = closeBars([1, 2, 3, 4, 5]);
    expect(run(bars, ({ ta, close }) => ta.highest(ta.sma(close, 2), 2))).toEqual([
      NaN_,
      NaN_,
      2.5,
      3.5,
      4.5,
    ]);
  });
});

describe("stdev / bb", () => {
  // 经典例子：2 4 4 4 5 5 7 9，均值 5，离差平方和 32 → 总体方差 4、标准差 2；样本 √(32/7)
  const bars = closeBars([2, 4, 4, 4, 5, 5, 7, 9]);

  it("stdev：缺省总体（÷ N）；biased = false 为样本（÷ N − 1）", () => {
    expect(run(bars, ({ ta, close }) => ta.stdev(close, 8)).at(-1)).toBe(2);
    expect(run(bars, ({ ta, close }) => ta.stdev(close, 8, false)).at(-1)).toBeCloseTo(
      Math.sqrt(32 / 7),
      12,
    );
    expect(
      run(bars, ({ ta, close }) => ta.stdev(close, 8))
        .slice(0, 7)
        .every(Number.isNaN),
    ).toBe(true);
  });

  it("bb：中轨 = sma（逐位相同），上下轨 = 中轨 ± mult × 总体标准差", () => {
    const out = run(bars, ({ ta, close }) => ({
      bands: ta.bb(close, 4, 2),
      sma: ta.sma(close, 4),
    }));
    // 窗口 [2,4,4,4]：均值 3.5，离差平方和 3 → σ = √0.75；窗口 [5,5,7,9]：均值 6.5，离差平方和 11 → σ = √2.75
    expect(out[3]?.bands[0]).toBe(3.5);
    expect(out[3]?.bands[1]).toBeCloseTo(3.5 + 2 * Math.sqrt(0.75), 12);
    expect(out[3]?.bands[2]).toBeCloseTo(3.5 - 2 * Math.sqrt(0.75), 12);
    expect(out[7]?.bands[1]).toBeCloseTo(6.5 + 2 * Math.sqrt(2.75), 12);
    expect(out[7]?.bands[2]).toBeCloseTo(6.5 - 2 * Math.sqrt(2.75), 12);
    for (const bar of out) expect(Object.is(bar.bands[0], bar.sma)).toBe(true);
  });
});

describe("rma / tr / atr", () => {
  it("rma：α = 1/length，首个满窗 SMA 作种子", () => {
    // 种子 (1+2+3)/3 = 2；4/3 + 2·2/3 = 8/3；5/3 + (8/3)·2/3 = 31/9
    expectClose(
      run(closeBars([1, 2, 3, 4, 5]), ({ ta, close }) => ta.rma(close, 3)),
      [NaN_, NaN_, 2, 8 / 3, 31 / 9],
    );
  });

  // (high, low, close)：第 3 根跳空高开，真实波幅取 |high − 前收|。
  const ohlc: SignalBar[] = [
    [10, 8, 9],
    [11, 9.5, 10],
    [10.5, 7, 8],
    [12, 11, 11.5],
  ].map(([high = 0, low = 0, close = 0]) => ({ open: close, high, low, close, volume: 1 }));

  it("tr：max(high − low, |high − 前收|, |low − 前收|)；首根没有前收：缺省 NaN，handleNa = true 取 high − low", () => {
    // 第 2 根 max(1.5, 2, 0.5) = 2；第 3 根 max(3.5, 0.5, 3) = 3.5；第 4 根 max(1, 4, 3) = 4
    expect(run(ohlc, ({ ta }) => ta.tr())).toEqual([NaN_, 2, 3.5, 4]);
    expect(run(ohlc, ({ ta }) => ta.tr(true))).toEqual([2, 2, 3.5, 4]);
  });

  it("atr = rma(tr(true), length)", () => {
    // tr(true) = 2, 2, 3.5, 4 → 种子 7.5/3 = 2.5；4/3 + 2.5·2/3 = 3
    expectClose(
      run(ohlc, ({ ta }) => ta.atr(3)),
      [NaN_, NaN_, 2.5, 3],
    );
  });
});

describe("macd", () => {
  it("[ema(fast) − ema(slow), 它的 ema(signal), 两者之差]；信号线的种子取差的前 signal 个有效值", () => {
    // close 1 2 4 8 16 32，fast = 2（α = 2/3），slow = 3（α = 1/2），signal = 2
    // fast：1.5, 19/6, 115/18, 691/54, 4147/162；slow：7/3, 31/6, 127/12, 511/24
    // macd = 5/6, 11/9, 239/108, 2791/648；signal 种子 (5/6 + 11/9)/2 = 37/36，之后 589/324、6760/1944
    const out = run(closeBars([1, 2, 4, 8, 16, 32]), ({ ta, close }) => ({
      macd: ta.macd(close, 2, 3, 2),
      difference: ta.ema(close, 2) - ta.ema(close, 3),
    }));
    expectClose(
      out.map(({ macd }) => macd[0]),
      [NaN_, NaN_, 5 / 6, 11 / 9, 239 / 108, 2791 / 648],
    );
    expectClose(
      out.map(({ macd }) => macd[1]),
      [NaN_, NaN_, NaN_, 37 / 36, 589 / 324, 6760 / 1944],
    );
    expectClose(
      out.map(({ macd }) => macd[2]),
      [NaN_, NaN_, NaN_, 7 / 36, 128 / 324, 1613 / 1944],
    );
    for (const { macd, difference } of out) {
      expect(Object.is(macd[0], difference)).toBe(true);
    }
  });
});

describe("快照：模拟部署逐根推进时，两根之间存盘再恢复，结果与一口气跑完相同", () => {
  it("窗口类与 macd 的状态都能经 JSON 往返", () => {
    const script: CompiledScript = (dsl) => {
      const { ta, close, high } = dsl;
      const [middle] = ta.bb(close, 3, 2);
      const [line, signal] = ta.macd(close, 2, 3, 2);
      outputs.push([
        ta.highest(high, 3),
        ta.lowest(close, 2),
        ta.change(close, 2),
        ta.stdev(close, 3),
        ta.rma(close, 2),
        ta.atr(2),
        middle,
        line,
        signal,
      ]);
    };
    const bars = closeBars([5, 3, 8, 6, 9, 4, 7, 10]).map((bar, index) => ({
      ...bar,
      high: bar.close + (index % 3),
      low: bar.close - 1,
    }));
    let outputs: number[][] = [];

    const straight = createSignalRuntime(script, {});
    for (const bar of bars) straight.evaluate(bar);
    const expected = outputs;

    outputs = [];
    const first = createSignalRuntime(script, {});
    for (const bar of bars.slice(0, 4)) first.evaluate(bar);
    const stored = JSON.parse(JSON.stringify(first.snapshot())) as ReturnType<
      typeof first.snapshot
    >;
    const resumed = createSignalRuntime(script, {}, undefined, stored);
    for (const bar of bars.slice(4)) resumed.evaluate(bar);

    expect(outputs).toEqual(expected);
  });
});

describe("参数校验", () => {
  const bars = closeBars([1, 2, 3]);

  it("length 非正整数、biased / handleNa 不是布尔、mult 不是有限数：invalid_argument", () => {
    expect(() => run(bars, ({ ta, close }) => ta.highest(close, 0))).toThrow(
      /ta.highest: length must be an integer/,
    );
    expect(() => run(bars, ({ ta, close }) => ta.macd(close, 12, 26, 0))).toThrow(
      /ta.macd: length must be an integer/,
    );
    expect(() =>
      run(bars, ({ ta, close }) => ta.stdev(close, 2, "yes" as unknown as boolean)),
    ).toThrow(/ta.stdev: biased must be true or false/);
    expect(() => run(bars, ({ ta }) => ta.tr(1 as unknown as boolean))).toThrow(
      /ta.tr: handleNa must be true or false/,
    );
    expect(() => run(bars, ({ ta, close }) => ta.bb(close, 2, Number.NaN))).toThrow(
      /ta.bb: mult must be a finite number/,
    );
  });

  it("样本标准差的窗口只有 1 个值：NaN（÷ 0）", () => {
    expect(run(bars, ({ ta, close }) => ta.stdev(close, 1, false))).toEqual([NaN_, NaN_, NaN_]);
  });
});
