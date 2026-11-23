import { describe, expect, it } from "vitest";

import type { CompiledScript } from "../signal/dsl";
import type { ArchiveCandle } from "../value-objects/marketData";
import { RunConfigSchema } from "../value-objects/runConfig";
import { runBacktest } from "./backtest";

const H4 = 4 * 60 * 60 * 1000;
const T0 = Date.UTC(2025, 0, 1);
const BTC = {
  coin: "BTC",
  szDecimals: 5,
  maxLeverage: 40,
  marginTiers: [
    { lowerBound: "0", maxLeverage: 40 },
    { lowerBound: "150000000", maxLeverage: 20 },
  ],
};

function candle(index: number, open: string, close: string): ArchiveCandle {
  const high = String(Math.max(Number(open), Number(close)));
  const low = String(Math.min(Number(open), Number(close)));
  return { time: T0 + index * H4, open, high, low, close, volume: "1" };
}

const config = RunConfigSchema.parse({
  coin: "BTC",
  interval: "4h",
  leverage: 1,
  costs: { slippageBps: 0 },
});

/** 第 0 根收盘开多 0.1，第 2 根收盘平仓。 */
const scripted: CompiledScript = ({ strategy, close }) => {
  if (close.at(0) === 100)
    strategy.entry("L", "long", { qty: 0.1, qty_type: "fixed", reason: "in" });
  if (close.at(0) === 120) strategy.close("L", { reason: "out" });
};

const candles = [
  candle(0, "90", "100"),
  candle(1, "110", "115"),
  candle(2, "118", "120"),
  candle(3, "130", "125"),
];

describe("引擎执行语义（spec §3）", () => {
  it("收盘求值，市价单按下一根开盘价成交；费用分 HL 与 builder 两项", () => {
    const outcome = runBacktest({ script: scripted, config, market: BTC, candles, funding: [] });
    if (!outcome.ok) throw new Error(outcome.error.message);
    const { result } = outcome;
    expect(result.fills.map(({ time, side, price }) => ({ time, side, price }))).toEqual([
      { time: T0 + H4, side: "buy", price: "110" },
      { time: T0 + 3 * H4, side: "sell", price: "130" },
    ]);
    // 价差 (130 − 110) × 0.1 = 2；HL 费 (11 + 13) × 0.00045 = 0.0108；builder (11 + 13) × 0.0005 = 0.012
    expect(result.trades).toEqual([
      expect.objectContaining({
        grossPnl: "2",
        hlFee: "0.0108",
        builderFee: "0.012",
        netPnl: "1.9772",
        entryReason: "in",
        exitReason: "out",
      }),
    ]);
    expect(result.summary).toMatchObject({
      initialCapital: "10000",
      finalEquity: "10001.9772",
      totalReturnPct: "0.0198",
      tradeCount: 1,
      winningTrades: 1,
      winRatePct: "100.0000",
      payoffRatio: null,
      profitFactor: null,
      fees: { hl: "0.0108", builder: "0.012" },
    });
    // 权益曲线按每根收盘：开仓那根（115 收）浮盈 0.5、扣开仓费 0.01045
    expect(result.equityCurve.map((point) => point.equity)).toEqual([
      "10000",
      "10000.48955",
      "10000.98955",
      "10001.9772",
    ]);
    expect(result.period).toEqual({ from: T0, to: T0 + 4 * H4, bars: 4 });
  });

  it("最后一根收盘发出的单子没有下一根，不成交；期末持仓以末根收盘价计未实现盈亏", () => {
    const enterOnLast: CompiledScript = ({ strategy, close }) => {
      if (close.at(0) === 115) strategy.entry("L", "long", { qty: 0.1, qty_type: "fixed" });
      if (close.at(0) === 125) strategy.close("L");
    };
    const outcome = runBacktest({ script: enterOnLast, config, market: BTC, candles, funding: [] });
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.result.trades).toEqual([]);
    expect(outcome.result.openPosition).toMatchObject({ entryPrice: "118", unrealizedPnl: "0.7" });
  });

  it("脚本出错：返回错误码、原因和出错那根 K 线", () => {
    const broken: CompiledScript = ({ close }) => {
      if (close.at(0) === 115) throw new TypeError("boom");
    };
    const outcome = runBacktest({ script: broken, config, market: BTC, candles, funding: [] });
    expect(outcome).toEqual({
      ok: false,
      error: {
        code: "runtime_error",
        message: "TypeError: boom",
        barTime: T0 + H4,
        location: null,
      },
    });
  });

  it("脚本出错：外壳给了定位钩子就带回源码位置（SIGLA-1870）", () => {
    const broken: CompiledScript = ({ strategy, close }) => {
      if (close.at(0) === 115) strategy.entry("L", "long", { qty: -1, qty_type: "fixed" });
    };
    const outcome = runBacktest({
      script: broken,
      config,
      market: BTC,
      candles,
      funding: [],
      locateError: (error) =>
        error instanceof Error && error.message.includes("qty") ? { line: 7, column: 3 } : null,
    });
    expect(outcome.ok ? null : outcome.error).toEqual({
      code: "invalid_order",
      message: 'strategy.entry("L"): qty must be a positive number',
      barTime: T0 + H4,
      location: { line: 7, column: 3 },
    });
  });

  describe("state（SIGLA-1870）", () => {
    it("跨 K 线保留：第三根收盘才开仓", () => {
      const counting: CompiledScript = ({ strategy, state }) => {
        const bars = state["bars"];
        state["bars"] = typeof bars === "number" ? bars + 1 : 1;
        if (state["bars"] === 3) strategy.entry("L", "long", { qty: 0.1, qty_type: "fixed" });
      };
      const outcome = runBacktest({ script: counting, config, market: BTC, candles, funding: [] });
      if (!outcome.ok) throw new Error(outcome.error.message);
      expect(outcome.result.fills[0]?.time).toBe(T0 + 3 * H4);
    });

    it("每根之间按 JSON 往返：NaN 变成 null、函数被丢掉", () => {
      const seen: unknown[] = [];
      const roundTrip: CompiledScript = ({ state }) => {
        seen.push({ ...state });
        state["missing"] = Number.NaN;
        state["fn"] = () => 1;
      };
      runBacktest({
        script: roundTrip,
        config,
        market: BTC,
        candles: candles.slice(0, 2),
        funding: [],
      });
      expect(seen).toEqual([{}, { missing: null }]);
    });

    it("序列化后超过 64 KB：这根求值出错", () => {
      const hoarding: CompiledScript = ({ close, state }) => {
        if (close.at(0) === 115) state["blob"] = "x".repeat(64 * 1024);
      };
      const outcome = runBacktest({ script: hoarding, config, market: BTC, candles, funding: [] });
      expect(outcome.ok ? null : outcome.error).toEqual({
        code: "state_too_large",
        message: "state is 65547 bytes after this bar; the limit is 65536 bytes",
        barTime: T0 + H4,
        location: null,
      });
    });

    it("平台注入的对象是冻结的：不能往 ta / strategy / 序列上挂数据绕过 state 的上限与 JSON 往返", () => {
      const hoarding: CompiledScript = ({ ta }) => {
        (ta as unknown as { buf?: number[] }).buf = [];
      };
      const outcome = runBacktest({ script: hoarding, config, market: BTC, candles, funding: [] });
      expect(outcome.ok ? null : outcome.error.message).toMatch(/^TypeError: /);
    });

    it("脚本捕获到的 ScriptError 也是冻结的：同一个 isolate 里不能借它的原型跨调用、跨版本存东西", () => {
      const stashing: CompiledScript = ({ close }) => {
        try {
          close.at(-1);
        } catch (error) {
          (Object.getPrototypeOf(error) as { stash?: number }).stash = 1;
        }
      };
      const outcome = runBacktest({ script: stashing, config, market: BTC, candles, funding: [] });
      expect(outcome.ok ? null : outcome.error.message).toMatch(/^TypeError: /);
    });

    it("不能序列化（循环引用）：invalid_state", () => {
      const cyclic: CompiledScript = ({ state }) => {
        state["self"] = state;
      };
      const outcome = runBacktest({ script: cyclic, config, market: BTC, candles, funding: [] });
      expect(outcome.ok ? null : outcome.error.code).toBe("invalid_state");
    });
  });

  it("运行配置里有脚本没声明的参数：invalid_param", () => {
    const outcome = runBacktest({
      script: ({ input }) => void input.int("Length", 14),
      config: { ...config, params: { Lenght: 10 } },
      market: BTC,
      candles,
      funding: [],
    });
    expect(outcome.ok ? null : outcome.error.code).toBe("invalid_param");
  });

  it("杠杆超过该资产上限、或区间里没有 K 线：不跑", () => {
    const tooHigh = runBacktest({
      script: scripted,
      config: { ...config, leverage: 41 },
      market: BTC,
      candles,
      funding: [],
    });
    expect(tooHigh.ok ? null : tooHigh.error.code).toBe("leverage_exceeds_market");
    const empty = runBacktest({ script: scripted, config, market: BTC, candles: [], funding: [] });
    expect(empty.ok ? null : empty.error.code).toBe("no_data");
  });
});
