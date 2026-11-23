import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import { bucketStart } from "../archive/aggregation";
import type { FillFees } from "../ledger/fills";
import type { ClosedTrade } from "../ledger/records";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import { pow } from "./bigMath";

// 回测摘要（spec §4）：总收益、最大回撤、交易统计（全部 / 多 / 空）、风险调整收益、买入持有对比、手续费明细（builder fee
// 单列）、资金费净收付、被强平次数。BigNumber 全程；百分比与比率出 4 位小数，金额原样。
//
// 风险调整收益（SIGLA-1875，口径 2026-11-01 大佬定）：权益曲线按 UTC 日取样——每天最后一个点（00:00 收盘的那根算前一天），
// 最后不完整的一天也取，起点是初始资金；日收益率 r。
// - Sharpe = mean(r) ÷ sd(r) × √365（样本标准差，无风险利率 0；加密货币全年交易）
// - Sortino = mean(r) ÷ 下行偏差 × √365，下行偏差 = √(Σ min(r, 0)² ÷ n)
// - 年化收益 = 几何年化（CAGR）=（期末权益 ÷ 初始资金）^(365 ÷ 数据段天数) − 1，权益归零为 −100%（2026-11-01 大佬定；
//   BigNumber 没有小数次幂，用 `bigMath.ts` 的 ln / exp）；Calmar = CAGR ÷ 最大回撤
// 样本不足两天、或分母为 0 → null；权益归零之后的日子不算收益率（0 → 0 没有收益率）。

export interface EquityPoint {
  /** K 线收盘时刻（ms）。 */
  readonly time: number;
  readonly equity: string;
  /** 同一时刻「买入持有」的权益：首根开盘用全部初始资金 1 倍买入，不计费用。 */
  readonly buyAndHold: string;
}

/** 一组已平仓交易的统计（期末未平的仓位不计）。 */
export interface TradeStats {
  readonly tradeCount: number;
  readonly winningTrades: number;
  readonly losingTrades: number;
  /** 净盈亏 > 0 记为盈利。没有交易 → null。 */
  readonly winRatePct: string | null;
  /** 盈亏比 = 平均盈利 ÷ 平均亏损（绝对值）。缺盈利或缺亏损 → null。 */
  readonly payoffRatio: string | null;
  /** 盈利因子 = 总盈利 ÷ 总亏损（绝对值）。没有亏损 → null。 */
  readonly profitFactor: string | null;
  /** 净盈亏合计。 */
  readonly netPnl: string;
}

export interface BacktestSummary extends TradeStats {
  readonly initialCapital: string;
  readonly finalEquity: string;
  readonly totalReturnPct: string;
  /** 权益曲线自峰值的最大回撤（含初始资金作为起始峰值）。 */
  readonly maxDrawdownPct: string;
  readonly annualizedReturnPct: string | null;
  readonly sharpeRatio: string | null;
  readonly sortinoRatio: string | null;
  readonly calmarRatio: string | null;
  readonly long: TradeStats;
  readonly short: TradeStats;
  readonly buyAndHold: { readonly finalEquity: string; readonly returnPct: string };
  readonly fees: { readonly hl: string; readonly builder: string; readonly total: string };
  /** 资金费净收付（含期末未平仓位已结的部分）：正 = 收到，负 = 付出。 */
  readonly funding: string;
  /** 被强平次数。 */
  readonly liquidations: number;
}

export interface SummaryInput {
  readonly initialCapital: BigNumber;
  readonly finalEquity: BigNumber;
  /** 数据段长度（首根开盘 → 末根收盘，ms）：几何年化的「天数」。 */
  readonly periodMs: number;
  readonly trades: readonly ClosedTrade[];
  readonly curve: readonly EquityPoint[];
  readonly fees: FillFees;
  readonly funding: BigNumber;
}

const RATIO_DECIMALS = 4;
const DAYS_PER_YEAR = 365;
const ZERO = new BigNumber(0);

function percent(numerator: BigNumber, denominator: BigNumber): string {
  return numerator.div(denominator).times(100).toFixed(RATIO_DECIMALS);
}

const sum = (values: readonly BigNumber[]) =>
  values.reduce((total, value) => total.plus(value), new BigNumber(0));

function maxDrawdown(initialCapital: BigNumber, curve: readonly EquityPoint[]): BigNumber {
  let peak = initialCapital;
  let worst = new BigNumber(0);
  for (const point of curve) {
    const equity = safeBN(point.equity);
    if (equity.gt(peak)) peak = equity;
    if (peak.lte(0)) continue;
    const drawdown = peak.minus(equity).div(peak);
    if (drawdown.gt(worst)) worst = drawdown;
  }
  return worst;
}

export function maxDrawdownPct(initialCapital: BigNumber, curve: readonly EquityPoint[]): string {
  return maxDrawdown(initialCapital, curve).times(100).toFixed(RATIO_DECIMALS);
}

export function tradeStats(trades: readonly ClosedTrade[]): TradeStats {
  const pnls = trades.map((trade) => safeBN(trade.netPnl));
  const wins = pnls.filter((pnl) => pnl.gt(0));
  const losses = pnls.filter((pnl) => pnl.lte(0));
  const grossWin = sum(wins);
  const grossLoss = sum(losses).abs();
  return {
    tradeCount: trades.length,
    winningTrades: wins.length,
    losingTrades: losses.length,
    winRatePct:
      trades.length === 0
        ? null
        : percent(new BigNumber(wins.length), new BigNumber(trades.length)),
    payoffRatio:
      wins.length === 0 || losses.length === 0 || grossLoss.isZero()
        ? null
        : grossWin.div(wins.length).div(grossLoss.div(losses.length)).toFixed(RATIO_DECIMALS),
    profitFactor: grossLoss.isZero() ? null : grossWin.div(grossLoss).toFixed(RATIO_DECIMALS),
    netPnl: sum(pnls).toFixed(),
  };
}

/** 日收益率序列：每个 UTC 日取最后一个点，前面接上初始资金；前一天权益 ≤ 0 的不算。 */
function dailyReturns(initialCapital: BigNumber, curve: readonly EquityPoint[]): BigNumber[] {
  const closes = new Map<number, BigNumber>();
  for (const point of curve) {
    // 00:00 收盘的那根属于前一天。
    closes.set(bucketStart(point.time - 1, "1d"), safeBN(point.equity));
  }
  const series = [initialCapital, ...closes.values()];
  const returns: BigNumber[] = [];
  for (let index = 1; index < series.length; index += 1) {
    const previous = series[index - 1];
    const current = series[index];
    if (previous === undefined || current === undefined || previous.lte(0)) continue;
    returns.push(current.div(previous).minus(1));
  }
  return returns;
}

export interface RiskRatios {
  readonly annualizedReturnPct: string | null;
  readonly sharpeRatio: string | null;
  readonly sortinoRatio: string | null;
  readonly calmarRatio: string | null;
}

/** 几何年化：(growth)^(365 ÷ 天数) − 1；权益归零（growth ≤ 0）为 −100%。 */
function compoundAnnualGrowth(growth: BigNumber, periodMs: number): BigNumber {
  if (growth.lte(0)) return new BigNumber(-1);
  const years = new BigNumber(periodMs).div(TIMEFRAME_MS["1d"]).div(DAYS_PER_YEAR);
  return pow(growth, new BigNumber(1).div(years)).minus(1);
}

function riskRatios(
  returns: readonly BigNumber[],
  drawdown: BigNumber,
  growth: BigNumber,
  periodMs: number,
): RiskRatios {
  const count = returns.length;
  if (count < 2 || periodMs <= 0) {
    return { annualizedReturnPct: null, sharpeRatio: null, sortinoRatio: null, calmarRatio: null };
  }
  const mean = sum(returns).div(count);
  const annualized = compoundAnnualGrowth(growth, periodMs);
  const rootYear = new BigNumber(DAYS_PER_YEAR).sqrt();
  const variance = sum(returns.map((r) => r.minus(mean).pow(2))).div(count - 1);
  const downside = sum(returns.map((r) => BigNumber.min(r, ZERO).pow(2)))
    .div(count)
    .sqrt();
  const ratio = (denominator: BigNumber) =>
    denominator.isZero() ? null : mean.div(denominator).times(rootYear).toFixed(RATIO_DECIMALS);
  return {
    annualizedReturnPct: annualized.times(100).toFixed(RATIO_DECIMALS),
    sharpeRatio: ratio(variance.sqrt()),
    sortinoRatio: ratio(downside),
    calmarRatio: drawdown.isZero() ? null : annualized.div(drawdown).toFixed(RATIO_DECIMALS),
  };
}

/** 权益曲线上的风险调整收益（年化、Sharpe、Sortino、Calmar）：回测报告与部署表现共用这一套口径（SIGLA-2186）。 */
export function riskAdjustedReturns(
  input: Pick<SummaryInput, "initialCapital" | "finalEquity" | "curve" | "periodMs">,
): RiskRatios {
  const { initialCapital, curve } = input;
  return riskRatios(
    dailyReturns(initialCapital, curve),
    maxDrawdown(initialCapital, curve),
    input.finalEquity.div(initialCapital),
    input.periodMs,
  );
}

export function summarizeBacktest(input: SummaryInput): BacktestSummary {
  const { initialCapital, finalEquity, trades, curve, fees } = input;
  const drawdown = maxDrawdown(initialCapital, curve);
  const buyAndHoldEquity = safeBN(curve.at(-1)?.buyAndHold ?? initialCapital);
  return {
    initialCapital: initialCapital.toFixed(),
    finalEquity: finalEquity.toFixed(),
    totalReturnPct: percent(finalEquity.minus(initialCapital), initialCapital),
    maxDrawdownPct: drawdown.times(100).toFixed(RATIO_DECIMALS),
    ...tradeStats(trades),
    ...riskAdjustedReturns(input),
    long: tradeStats(trades.filter((trade) => trade.direction === "long")),
    short: tradeStats(trades.filter((trade) => trade.direction === "short")),
    buyAndHold: {
      finalEquity: buyAndHoldEquity.toFixed(),
      returnPct: percent(buyAndHoldEquity.minus(initialCapital), initialCapital),
    },
    fees: {
      hl: fees.hl.toFixed(),
      builder: fees.builder.toFixed(),
      total: fees.hl.plus(fees.builder).toFixed(),
    },
    funding: input.funding.toFixed(),
    liquidations: trades.filter((trade) => trade.exitTrigger === "liquidation").length,
  };
}
