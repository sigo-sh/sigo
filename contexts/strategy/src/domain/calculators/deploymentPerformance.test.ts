import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { ClosedTrade } from "../ledger/records";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import { summarizeBacktest, type EquityPoint } from "./backtestSummary";
import {
  combinedRunCurve,
  dailyPnl,
  deploymentStats,
  modeRun,
  pnlDistribution,
  runTotals,
  todayPnl,
} from "./deploymentPerformance";

// 部署运行表现（SIGLA-2186）：统计指标与回测报告同一套口径；每日盈亏按 UTC 日；分布按 1 / 2 / 5 × 10ⁿ 的桶宽分桶；运行汇总
// 实盘 / 模拟分开合计。

const DAY = TIMEFRAME_MS["1d"];
const H4 = TIMEFRAME_MS["4h"];
const T0 = Date.UTC(2025, 0, 1);

function trade(netPnl: string, direction: "long" | "short" = "long"): ClosedTrade {
  return {
    entryId: "L",
    direction,
    size: "1",
    entryTime: 0,
    entryPrice: "100",
    exitTime: 1,
    exitPrice: "100",
    grossPnl: netPnl,
    hlFee: "0",
    builderFee: "0",
    funding: "0",
    forfeitedMargin: "0",
    netPnl,
    mae: "0",
    mfe: "0",
    maePct: "0",
    mfePct: "0",
    entryReason: null,
    exitOrderId: "L",
    exitTrigger: "market",
    exitReason: null,
  };
}

const point = (time: number, equity: string): EquityPoint => ({ time, equity, buyAndHold: "1000" });

/** 日线：第 i 个点是第 i 天收盘（= 次日 00:00）。 */
const daily = (equities: readonly string[]): EquityPoint[] =>
  equities.map((equity, index) => point(T0 + (index + 1) * DAY, equity));

describe("deploymentStats", () => {
  // 40 天的日线，起伏交替；交易多空都有、有赢有亏
  const curve = daily(
    Array.from({ length: 40 }, (_, day) => String(1000 + (day % 3 === 0 ? -15 : 25) * (day % 7))),
  );
  const trades = ["120", "-40", "75.5", "-12.25", "0", "300"].map((pnl, index) =>
    trade(pnl, index % 2 === 0 ? "long" : "short"),
  );
  const equity = curve.at(-1)?.equity ?? "1000";

  it("同一组成交与权益曲线：交易统计、回撤、年化、Sharpe、Sortino、Calmar 与回测报告逐项相同", () => {
    const stats = deploymentStats({
      initialCapital: "1000",
      equity,
      startedAt: T0,
      asOf: T0 + 40 * DAY,
      trades,
      curve,
    });
    const backtest = summarizeBacktest({
      initialCapital: new BigNumber(1000),
      finalEquity: new BigNumber(equity),
      periodMs: 40 * DAY,
      trades,
      curve,
      fees: { hl: new BigNumber(0), builder: new BigNumber(0) },
      funding: new BigNumber(0),
    });
    expect(stats).toEqual({
      initialCapital: backtest.initialCapital,
      equity: backtest.finalEquity,
      totalReturnPct: backtest.totalReturnPct,
      maxDrawdownPct: backtest.maxDrawdownPct,
      tradeCount: backtest.tradeCount,
      winningTrades: backtest.winningTrades,
      losingTrades: backtest.losingTrades,
      winRatePct: backtest.winRatePct,
      payoffRatio: backtest.payoffRatio,
      profitFactor: backtest.profitFactor,
      netPnl: backtest.netPnl,
      annualizedReturnPct: backtest.annualizedReturnPct,
      sharpeRatio: backtest.sharpeRatio,
      sortinoRatio: backtest.sortinoRatio,
      calmarRatio: backtest.calmarRatio,
      long: backtest.long,
      short: backtest.short,
    });
    expect(stats.sharpeRatio).not.toBeNull();
  });

  it("跑了不满 30 天：年化收益、Sharpe、Sortino、Calmar 为 null，其余照算", () => {
    const stats = deploymentStats({
      initialCapital: "1000",
      equity,
      startedAt: T0,
      asOf: T0 + 30 * DAY - 1,
      trades,
      curve,
    });
    expect(stats).toMatchObject({
      annualizedReturnPct: null,
      sharpeRatio: null,
      sortinoRatio: null,
      calmarRatio: null,
      tradeCount: 6,
    });
    expect(stats.maxDrawdownPct).not.toBe("0.0000");
  });

  it("还没有平仓的交易：胜率等为 null，收益按当前权益", () => {
    expect(
      deploymentStats({
        initialCapital: "1000",
        equity: "1012.5",
        startedAt: T0,
        asOf: T0 + DAY,
        trades: [],
        curve: [point(T0 + H4, "1012.5")],
      }),
    ).toMatchObject({
      equity: "1012.5",
      totalReturnPct: "1.2500",
      tradeCount: 0,
      winRatePct: null,
      payoffRatio: null,
      profitFactor: null,
    });
  });
});

describe("dailyPnl / todayPnl", () => {
  const started = T0 + 2 * H4; // 01-01 08:00 启动
  const curve = [
    point(T0 + 3 * H4, "1010"), // 01-01 12:00
    point(T0 + DAY, "1030"), // 01-02 00:00 收盘：算 01-01
    point(T0 + DAY + H4, "1025"), // 01-02 04:00
    // 01-03 一个点都没有（沿用前一天，记 0）
    point(T0 + 3 * DAY + 2 * H4, "990"), // 01-04 08:00
  ];
  const input = { initialCapital: "1000", startedAt: started, curve };

  it("每天 = 当天最后一个点 − 前一天最后一个点；00:00 收盘的点算前一天；启动前一天视作初始资金", () => {
    expect(dailyPnl({ ...input, asOf: T0 + 3 * DAY + 3 * H4 })).toEqual([
      { day: T0, pnl: "30" },
      { day: T0 + DAY, pnl: "-5" },
      { day: T0 + 2 * DAY, pnl: "0" },
      { day: T0 + 3 * DAY, pnl: "-35" },
    ]);
  });

  it("最多最近 30 个 UTC 日，截到 asOf 那天", () => {
    const days = dailyPnl({ ...input, asOf: T0 + 40 * DAY });
    expect(days).toHaveLength(30);
    expect(days[0]?.day).toBe(T0 + 11 * DAY);
    expect(days.at(-1)).toEqual({ day: T0 + 40 * DAY, pnl: "0" });
    expect(days.every((day) => day.pnl === "0")).toBe(true);
  });

  it("今日收益 = asOf 那天的变化；当天启动的从初始资金算", () => {
    expect(todayPnl({ ...input, asOf: T0 + DAY + 2 * H4 })).toBe("-5");
    expect(todayPnl({ ...input, asOf: T0 + 5 * H4 })).toBe("30");
    expect(todayPnl({ ...input, asOf: T0 + 2 * DAY + H4 })).toBe("0");
  });
});

describe("pnlDistribution", () => {
  it("桶宽 = 最大那笔 ÷ 3 向上取到 1 / 2 / 5 × 10ⁿ；0 在桶边上；只留首尾有交易的那一段", () => {
    // 最大 |−130| → 43.3 → 桶宽 50；从 floor(−130 / 50) = −3 到 floor(95 / 50) = 1
    const buckets = pnlDistribution(
      ["-130", "-20", "-0.5", "0", "12", "49.99", "95"].map((pnl) => trade(pnl)),
    );
    expect(buckets).toEqual([
      { from: "-150", to: "-100", count: 1 },
      { from: "-100", to: "-50", count: 0 },
      { from: "-50", to: "0", count: 2 },
      { from: "0", to: "50", count: 3 },
      { from: "50", to: "100", count: 1 },
    ]);
  });

  it("小额也按十的幂取整；全是 0 的只有一个桶；没有交易为空", () => {
    expect(pnlDistribution(["0.12", "0.3"].map((pnl) => trade(pnl)))).toEqual([
      { from: "0.1", to: "0.2", count: 1 },
      { from: "0.2", to: "0.3", count: 0 },
      { from: "0.3", to: "0.4", count: 1 },
    ]);
    expect(pnlDistribution([trade("0"), trade("0")])).toEqual([{ from: "0", to: "0", count: 2 }]);
    expect(pnlDistribution([])).toEqual([]);
  });
});

describe("运行汇总", () => {
  const now = T0 + DAY + 3 * H4; // 01-02 12:00
  const a = {
    initialCapital: "1000",
    equity: "1050",
    startedAt: T0,
    curve: [point(T0 + H4, "1020"), point(T0 + DAY, "1040"), point(T0 + DAY + 2 * H4, "1050")],
  };
  const b = {
    initialCapital: "500",
    equity: "490",
    startedAt: T0 + DAY + H4,
    curve: [point(T0 + DAY + 2 * H4, "490")],
  };

  it("合计：资金、权益、净收益、收益率、今日收益（各部署的今日收益相加）", () => {
    expect(runTotals([a, b], now)).toEqual({
      deployments: 2,
      capital: "1500",
      equity: "1540",
      netPnl: "40",
      returnPct: "2.6667",
      todayPnl: "0", // a 今天 +10，b 今天启动 −10
    });
    expect(runTotals([], now)).toBeNull();
  });

  it("合计曲线：各部署沿用自己最近的一点（还没有点的按初始资金）再相加，同一时刻合成一点", () => {
    expect(combinedRunCurve([a, b])).toEqual([
      { time: T0 + H4, equity: "1520" },
      { time: T0 + DAY, equity: "1540" },
      { time: T0 + DAY + 2 * H4, equity: "1540" },
    ]);
    expect(modeRun([a, b], now)?.curve).toHaveLength(3);
    expect(modeRun([], now)).toBeNull();
  });

  it("合计曲线降采样到至多 60 点，首尾保留", () => {
    const long = {
      ...a,
      curve: Array.from({ length: 200 }, (_, index) =>
        point(T0 + (index + 1) * H4, String(1000 + index)),
      ),
    };
    const sampled = combinedRunCurve([long]);
    expect(sampled).toHaveLength(60);
    expect(sampled[0]).toEqual({ time: T0 + H4, equity: "1000" });
    expect(sampled.at(-1)).toEqual({ time: T0 + 200 * H4, equity: "1199" });
  });
});
