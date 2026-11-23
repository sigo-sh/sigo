import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import { bucketStart } from "../archive/aggregation";
import type { ClosedTrade } from "../ledger/records";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import {
  maxDrawdownPct,
  riskAdjustedReturns,
  tradeStats,
  type EquityPoint,
  type RiskRatios,
  type TradeStats,
} from "./backtestSummary";
import { sampleEquityCurve } from "./equitySample";

// 部署的运行表现（SIGLA-2186）：策略列表、策略详情、部署页的收益数字都从这里出，两壳只做格式化。
// - 统计指标和回测报告同一套口径（`tradeStats` / `riskAdjustedReturns`），算在部署已平仓的交易与权益曲线上；部署跑了不满 30
//   天，年化类指标（年化收益、Sharpe、Sortino、Calmar）一律 null——样本太短，年化出来的数没有意义。
// - 每日盈亏按 UTC 日：当天最后一个权益点 − 前一天最后一个权益点（00:00 收盘的那根算前一天，同回测的日收益率），启动前一天
//   视作初始资金；没有权益点的日子沿用前一天，记 0。权益点含未平仓位的浮动盈亏。
// - 每笔盈亏分布：按净盈亏分桶，桶宽取 1 / 2 / 5 × 10ⁿ，0 一定落在桶边上（盈利、亏损不混在一个桶里）。
// - 运行汇总：只算运行中 + 暂停中的部署；实盘（真钱）和模拟（模拟资金）分开合计，不相加。
// 金额全程 BigNumber，百分比出 4 位小数，金额原样。

/** 部署跑满这么多天才给年化类指标。 */
export const ANNUALIZED_MIN_DAYS = 30;

/** 每日盈亏最多给最近这么多个 UTC 日（含今天）。 */
export const DAILY_PNL_DAYS = 30;

/** 迷你曲线最多的点数（同回测卡）。 */
export const RUN_CURVE_POINTS = 60;

/** 分布图大约分成正负各这么多个桶（桶宽按最大的那笔取整后，实际桶数在 1 ~ 8 之间）。 */
const BUCKETS_PER_SIDE = 3;

const RATIO_DECIMALS = 4;
const DAY_MS = TIMEFRAME_MS["1d"];

export interface DeploymentStats extends TradeStats, RiskRatios {
  readonly initialCapital: string;
  /** 当前权益（现金 + 按最近收盘价的未实现盈亏）。 */
  readonly equity: string;
  readonly totalReturnPct: string;
  /** 权益曲线自峰值的最大回撤（含初始资金作为起始峰值）。 */
  readonly maxDrawdownPct: string;
  readonly long: TradeStats;
  readonly short: TradeStats;
}

/** 每笔净盈亏落在 `[from, to)` 里的交易数。 */
export interface PnlBucket {
  readonly from: string;
  readonly to: string;
  readonly count: number;
}

export interface DailyPnl {
  /** UTC 日的 00:00（ms）。 */
  readonly day: number;
  readonly pnl: string;
}

export interface DeploymentPerformance {
  readonly stats: DeploymentStats;
  /** 每笔净盈亏的分桶（从亏到赚）；没有平仓的交易为空。 */
  readonly distribution: readonly PnlBucket[];
  /** 最近 30 个 UTC 日（不早于启动那天）的每日盈亏，按日升序。 */
  readonly daily: readonly DailyPnl[];
}

export interface DeploymentPerformanceInput {
  readonly initialCapital: string;
  /** 当前权益（`deploymentAccount` 的 equity）。 */
  readonly equity: string;
  readonly startedAt: number;
  /** 算到哪一刻：已停止的取停止时刻，其余取现在。 */
  readonly asOf: number;
  readonly trades: readonly ClosedTrade[];
  /** 权益曲线（时间升序）。 */
  readonly curve: readonly EquityPoint[];
}

function percent(numerator: BigNumber, denominator: BigNumber): string {
  return numerator.div(denominator).times(100).toFixed(RATIO_DECIMALS);
}

const NO_RATIOS: RiskRatios = {
  annualizedReturnPct: null,
  sharpeRatio: null,
  sortinoRatio: null,
  calmarRatio: null,
};

export function deploymentStats(input: DeploymentPerformanceInput): DeploymentStats {
  const initialCapital = safeBN(input.initialCapital);
  const equity = safeBN(input.equity);
  const { trades, curve } = input;
  const longEnough = input.asOf - input.startedAt >= ANNUALIZED_MIN_DAYS * DAY_MS;
  return {
    initialCapital: initialCapital.toFixed(),
    equity: equity.toFixed(),
    totalReturnPct: percent(equity.minus(initialCapital), initialCapital),
    maxDrawdownPct: maxDrawdownPct(initialCapital, curve),
    ...tradeStats(trades),
    // 数据段 = 启动 → 最后一个权益点（同回测「首根开盘 → 末根收盘」）
    ...(longEnough
      ? riskAdjustedReturns({
          initialCapital,
          finalEquity: equity,
          curve,
          periodMs: (curve.at(-1)?.time ?? input.startedAt) - input.startedAt,
        })
      : NO_RATIOS),
    long: tradeStats(trades.filter((trade) => trade.direction === "long")),
    short: tradeStats(trades.filter((trade) => trade.direction === "short")),
  };
}

/** UTC 日的 00:00；00:00 收盘的权益点属于前一天（`time - 1`）。 */
const dayOfPoint = (time: number) => bucketStart(time - 1, "1d");

/**
 * 每日盈亏：`[from, to]` 两个 UTC 日之间（含两端）每天的权益变化。`from` 之前最后一个权益点（没有就是初始资金）是第一天的
 * 起点。
 */
function dailyPnlBetween(
  initialCapital: BigNumber,
  curve: readonly EquityPoint[],
  from: number,
  to: number,
): DailyPnl[] {
  const closes = new Map<number, BigNumber>();
  let previous = initialCapital;
  for (const point of curve) {
    const day = dayOfPoint(point.time);
    if (day < from) previous = safeBN(point.equity);
    else closes.set(day, safeBN(point.equity));
  }
  const days: DailyPnl[] = [];
  for (let day = from; day <= to; day += DAY_MS) {
    const close = closes.get(day) ?? previous;
    days.push({ day, pnl: close.minus(previous).toFixed() });
    previous = close;
  }
  return days;
}

/** 最近 30 个 UTC 日（不早于启动那天、截到 `asOf` 那天）的每日盈亏。 */
export function dailyPnl(
  input: Pick<DeploymentPerformanceInput, "initialCapital" | "startedAt" | "asOf" | "curve">,
): DailyPnl[] {
  const last = bucketStart(input.asOf, "1d");
  const first = Math.max(bucketStart(input.startedAt, "1d"), last - (DAILY_PNL_DAYS - 1) * DAY_MS);
  if (first > last) return [];
  return dailyPnlBetween(safeBN(input.initialCapital), input.curve, first, last);
}

/** `asOf` 那个 UTC 日的盈亏（今日收益）。 */
export function todayPnl(
  input: Pick<DeploymentPerformanceInput, "initialCapital" | "startedAt" | "asOf" | "curve">,
): string {
  const today = bucketStart(input.asOf, "1d");
  if (today < bucketStart(input.startedAt, "1d")) return "0";
  const [day] = dailyPnlBetween(safeBN(input.initialCapital), input.curve, today, today);
  return day?.pnl ?? "0";
}

/** 不小于 `value` 的 1 / 2 / 5 × 10ⁿ（`value` > 0）。 */
function niceStep(value: BigNumber): BigNumber {
  // `e` 是十进制指数：value = m × 10^e，1 ≤ m < 10
  const magnitude = new BigNumber(10).pow(value.e ?? 0);
  const mantissa = value.div(magnitude);
  const nice = [1, 2, 5].find((step) => mantissa.lte(step)) ?? 10;
  return magnitude.times(nice);
}

/** 每笔净盈亏分桶：桶宽 = 最大的那笔绝对值 ÷ 3 向上取到 1 / 2 / 5 × 10ⁿ，只留首尾有交易的那一段。 */
export function pnlDistribution(trades: readonly ClosedTrade[]): PnlBucket[] {
  const pnls = trades.map((trade) => safeBN(trade.netPnl));
  if (pnls.length === 0) return [];
  const low = BigNumber.min(...pnls);
  const high = BigNumber.max(...pnls);
  const largest = BigNumber.max(low.abs(), high.abs());
  if (largest.isZero()) return [{ from: "0", to: "0", count: pnls.length }];
  const step = niceStep(largest.div(BUCKETS_PER_SIDE));
  const first = low.div(step).integerValue(BigNumber.ROUND_FLOOR);
  const last = high.div(step).integerValue(BigNumber.ROUND_FLOOR);
  const counts = new Map<string, number>();
  for (const pnl of pnls) {
    const slot = pnl.div(step).integerValue(BigNumber.ROUND_FLOOR).toFixed();
    counts.set(slot, (counts.get(slot) ?? 0) + 1);
  }
  const buckets: PnlBucket[] = [];
  for (let slot = first; slot.lte(last); slot = slot.plus(1)) {
    buckets.push({
      from: slot.times(step).toFixed(),
      to: slot.plus(1).times(step).toFixed(),
      count: counts.get(slot.toFixed()) ?? 0,
    });
  }
  return buckets;
}

export function deploymentPerformance(input: DeploymentPerformanceInput): DeploymentPerformance {
  return {
    stats: deploymentStats(input),
    distribution: pnlDistribution(input.trades),
    daily: dailyPnl(input),
  };
}

// —— 运行汇总（策略列表 / 策略详情）——

/** 汇总一个部署要的东西。 */
export interface DeploymentRunInput {
  readonly initialCapital: string;
  readonly equity: string;
  readonly startedAt: number;
  readonly curve: readonly EquityPoint[];
}

/** 一组部署（同一模式）的合计。 */
export interface RunTotals {
  /** 计入的部署数。 */
  readonly deployments: number;
  /** 初始资金合计。 */
  readonly capital: string;
  readonly equity: string;
  /** 净收益 = 权益 − 初始资金（含手续费、资金费与浮动盈亏）。 */
  readonly netPnl: string;
  readonly returnPct: string;
  readonly todayPnl: string;
}

/** 迷你曲线上的一点：这一刻这组部署的权益合计。 */
export interface RunCurvePoint {
  readonly time: number;
  readonly equity: string;
}

export interface ModeRun extends RunTotals {
  /** 合计权益的迷你曲线（降采样，时间升序）；起点 = `capital`。 */
  readonly curve: readonly RunCurvePoint[];
}

export function runTotals(runs: readonly DeploymentRunInput[], asOf: number): RunTotals | null {
  if (runs.length === 0) return null;
  let capital = new BigNumber(0);
  let equity = new BigNumber(0);
  let today = new BigNumber(0);
  for (const run of runs) {
    capital = capital.plus(safeBN(run.initialCapital));
    equity = equity.plus(safeBN(run.equity));
    today = today.plus(safeBN(todayPnl({ ...run, asOf })));
  }
  const netPnl = equity.minus(capital);
  return {
    deployments: runs.length,
    capital: capital.toFixed(),
    equity: equity.toFixed(),
    netPnl: netPnl.toFixed(),
    returnPct: capital.isZero() ? "0.0000" : percent(netPnl, capital),
    todayPnl: today.toFixed(),
  };
}

/**
 * 合计权益曲线：各部署的权益在每个时刻沿用自己最近的一点（还没有权益点的按初始资金），加起来。部署多了的时刻不会凭空跳一截。
 */
export function combinedRunCurve(
  runs: readonly DeploymentRunInput[],
  maxPoints: number = RUN_CURVE_POINTS,
): RunCurvePoint[] {
  const latest = runs.map((run) => safeBN(run.initialCapital));
  const events = runs
    .flatMap((run, index) => run.curve.map((point) => ({ index, point })))
    .sort((a, b) => a.point.time - b.point.time);
  const combined: RunCurvePoint[] = [];
  for (const [position, { index, point }] of events.entries()) {
    latest[index] = safeBN(point.equity);
    // 同一时刻的几点合成一点
    if (events[position + 1]?.point.time === point.time) continue;
    const total = latest.reduce((sum, value) => sum.plus(value), new BigNumber(0));
    combined.push({ time: point.time, equity: total.toFixed() });
  }
  return sampleEquityCurve(combined, maxPoints);
}

export function modeRun(runs: readonly DeploymentRunInput[], asOf: number): ModeRun | null {
  const totals = runTotals(runs, asOf);
  return totals === null ? null : { ...totals, curve: combinedRunCurve(runs) };
}
