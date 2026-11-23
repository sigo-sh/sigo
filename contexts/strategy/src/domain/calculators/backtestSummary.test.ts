import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { ClosedTrade } from "../ledger/records";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import { maxDrawdownPct, summarizeBacktest, type EquityPoint } from "./backtestSummary";

// 回测摘要（spec §4）。期望值手算：交易统计按定义逐项加；Sharpe / Sortino / 年化 / Calmar 按 2026-11-01 定的口径
// （UTC 日收益率、√365 年化、无风险利率 0、样本标准差；年化收益 = 几何年化 CAGR）用 Python decimal 逐步算出后取 4 位小数。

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

/** 日线：第 i 个点是第 i 天收盘（= 次日 00:00）。买入持有一律 1000（这里不关心）。 */
const daily = (equities: readonly string[]): EquityPoint[] =>
  equities.map((equity, index) => ({ time: T0 + (index + 1) * DAY, equity, buyAndHold: "1000" }));

function summarize(overrides: {
  readonly trades?: readonly ClosedTrade[];
  readonly curve?: readonly EquityPoint[];
  readonly finalEquity?: string;
  /** 数据段长度；缺省 = 曲线点数 × 1 天（日线）。 */
  readonly periodMs?: number;
}) {
  const curve = overrides.curve ?? [];
  return summarizeBacktest({
    initialCapital: new BigNumber(1000),
    finalEquity: new BigNumber(overrides.finalEquity ?? curve.at(-1)?.equity ?? "1000"),
    periodMs: overrides.periodMs ?? curve.length * DAY,
    trades: overrides.trades ?? [],
    curve,
    fees: { hl: new BigNumber("1.5"), builder: new BigNumber("2.25") },
    funding: new BigNumber("-0.4"),
  });
}

describe("交易统计", () => {
  it("胜率、盈亏比（平均盈利 ÷ 平均亏损）、盈利因子（总盈利 ÷ 总亏损）、净盈亏合计", () => {
    const summary = summarize({
      trades: ["100", "200", "300", "-50"].map((pnl) => trade(pnl)),
      finalEquity: "1550",
    });
    // 赢 3 笔共 600（均 200），亏 1 笔 50：盈亏比 200 / 50 = 4，盈利因子 600 / 50 = 12
    expect(summary).toMatchObject({
      totalReturnPct: "55.0000",
      tradeCount: 4,
      winningTrades: 3,
      losingTrades: 1,
      winRatePct: "75.0000",
      payoffRatio: "4.0000",
      profitFactor: "12.0000",
      netPnl: "550",
    });
  });

  it("没有交易：胜率 / 盈亏比 / 盈利因子都是 null；只有盈利：盈亏比与盈利因子为 null", () => {
    const none = summarize({});
    expect([none.winRatePct, none.payoffRatio, none.profitFactor]).toEqual([null, null, null]);
    const allWins = summarize({ trades: [trade("10")], finalEquity: "1010" });
    expect([allWins.winRatePct, allWins.payoffRatio, allWins.profitFactor]).toEqual([
      "100.0000",
      null,
      null,
    ]);
  });

  it("多空分开统计", () => {
    const summary = summarize({
      trades: [
        trade("100"),
        trade("-40"),
        trade("30", "short"),
        trade("-10", "short"),
        trade("-20", "short"),
      ],
      finalEquity: "1060",
    });
    expect(summary.long).toEqual({
      tradeCount: 2,
      winningTrades: 1,
      losingTrades: 1,
      winRatePct: "50.0000",
      payoffRatio: "2.5000",
      profitFactor: "2.5000",
      netPnl: "60",
    });
    // 空头：赢 30，亏 10 + 20（均 15）：盈亏比 30 / 15 = 2，盈利因子 30 / 30 = 1
    expect(summary.short).toEqual({
      tradeCount: 3,
      winningTrades: 1,
      losingTrades: 2,
      winRatePct: "33.3333",
      payoffRatio: "2.0000",
      profitFactor: "1.0000",
      netPnl: "0",
    });
  });

  it("手续费明细（builder fee 单列）与合计、资金费净收付、买入持有取曲线末点", () => {
    const summary = summarize({
      curve: [{ time: T0 + DAY, equity: "1000", buyAndHold: "1105.5" }],
    });
    expect(summary.fees).toEqual({ hl: "1.5", builder: "2.25", total: "3.75" });
    expect(summary.funding).toBe("-0.4");
    expect(summary.buyAndHold).toEqual({ finalEquity: "1105.5", returnPct: "10.5500" });
  });
});

it("浮点漂移回归：手续费合计 0.1 + 0.2 得 0.3（Number 会得 0.30000000000000004）", () => {
  const summary = summarizeBacktest({
    initialCapital: new BigNumber(1000),
    finalEquity: new BigNumber(1000),
    periodMs: DAY,
    trades: [],
    curve: [],
    fees: { hl: new BigNumber("0.1"), builder: new BigNumber("0.2") },
    funding: new BigNumber(0),
  });
  expect(summary.fees.total).toBe("0.3");
  expect(summary.fees.total).not.toBe("0.30000000000000004");
});

describe("风险调整收益（UTC 日收益率，√365 年化，无风险利率 0）", () => {
  it("日线：日收益率 +10% / −10% / +10%", () => {
    const summary = summarize({ curve: daily(["1100", "990", "1089"]) });
    // 均值 1/30；样本标准差 0.11547；下行偏差 √(0.01 / 3) = 0.057735；最大回撤 10%；
    // 3 天涨 8.9% 的几何年化 1.089^(365 ÷ 3) − 1（短区间年化数字很大，口径如此）
    expect(summary).toMatchObject({
      annualizedReturnPct: "3199227.5338",
      sharpeRatio: "5.5151",
      sortinoRatio: "11.0303",
      calmarRatio: "319922.7534",
    });
  });

  it("日内周期按 UTC 日取每天最后一个点（00:00 收盘算前一天），最后不完整的一天也取", () => {
    const curve: EquityPoint[] = [
      { time: T0 + 4 * H4, equity: "1010", buyAndHold: "1000" },
      { time: T0 + 6 * H4, equity: "1020", buyAndHold: "1000" },
      { time: T0 + 7 * H4, equity: "1000", buyAndHold: "1000" },
      { time: T0 + 8 * H4, equity: "1030", buyAndHold: "1000" },
    ];
    // 日序列 1000 → 1020 → 1030：收益率 2%、0.98039%；没有下跌日 → Sortino 为 null。
    // 数据段 32 小时：几何年化 1.03^(365 ÷ (4/3)) − 1
    const summary = summarize({ curve, periodMs: 8 * H4 });
    expect(summary).toMatchObject({
      annualizedReturnPct: "326630.9406",
      sharpeRatio: "39.4886",
      sortinoRatio: null,
    });
  });

  it("样本不足两天 → Sharpe / Sortino 为 null；没有回撤 → Calmar 为 null", () => {
    const oneDay = summarize({ curve: daily(["1100"]) });
    expect([oneDay.sharpeRatio, oneDay.sortinoRatio, oneDay.calmarRatio]).toEqual([
      null,
      null,
      null,
    ]);
    expect(oneDay.annualizedReturnPct).toBeNull();
    expect(summarize({ curve: daily(["1100", "1210"]) }).calmarRatio).toBeNull();
  });

  it("权益归零之后的日子不算收益率（0 → 0 没有收益率）", () => {
    // 收益率只有 −50%、−100% 两个
    const summary = summarize({ curve: daily(["500", "0", "0", "0"]) });
    expect(summary.annualizedReturnPct).toBe("-100.0000");
    expect(summary.maxDrawdownPct).toBe("100.0000");
  });
});

it("最大回撤取权益曲线自峰值的最大跌幅，初始资金算起始峰值", () => {
  // 峰 1100 → 990 跌 10%；峰 1210 → 605 跌 50%
  expect(maxDrawdownPct(new BigNumber(1000), daily(["1100", "990", "1210", "605"]))).toBe(
    "50.0000",
  );
  expect(maxDrawdownPct(new BigNumber(1000), daily(["900", "950"]))).toBe("10.0000");
  expect(maxDrawdownPct(new BigNumber(1000), daily(["1000", "1200"]))).toBe("0.0000");
});
