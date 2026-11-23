import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import type { BacktestResult } from "../engine/backtest";
import type { ClosedTrade } from "../ledger/records";
import { maxDrawdownPct, tradeStats, type EquityPoint, type TradeStats } from "./backtestSummary";

const IN_SAMPLE_PERCENT = 70;
const MIN_TRADES_PER_SAMPLE = 3;
const OUT_OF_SAMPLE_RETURN_FRACTION = 0.5;
const MIN_TRADES_PER_PARAMETER = 5;

export interface BacktestSampleMetrics extends Pick<
  TradeStats,
  "tradeCount" | "winRatePct" | "payoffRatio"
> {
  /** 段首权益非正时无法以它为基数计算收益率。 */
  readonly totalReturnPct: string | null;
  readonly maxDrawdownPct: string;
}

export interface BacktestSampleComparison {
  /** 实际数据段 70% 处的 Unix 毫秒时刻。 */
  readonly splitAt: number;
  readonly inSample: BacktestSampleMetrics;
  readonly outOfSample: BacktestSampleMetrics;
  readonly parameterCount: number;
  readonly warnings: {
    readonly outOfSampleDegradation: boolean;
    readonly tooManyParameters: boolean;
  };
}

function sampleMetrics(
  initialEquity: BigNumber,
  finalEquity: BigNumber,
  curve: readonly EquityPoint[],
  trades: readonly ClosedTrade[],
): BacktestSampleMetrics {
  const { tradeCount, winRatePct, payoffRatio } = tradeStats(trades);
  return {
    totalReturnPct: initialEquity.gt(0)
      ? finalEquity.minus(initialEquity).div(initialEquity).times(100).toFixed(4)
      : null,
    maxDrawdownPct: maxDrawdownPct(initialEquity, curve),
    winRatePct,
    payoffRatio,
    tradeCount,
  };
}

/** 在同一次回测输出上切分，承接切点的权益与持仓。 */
export function compareBacktestSamples(
  {
    period,
    summary,
    equityCurve,
    trades,
  }: Pick<BacktestResult, "period" | "summary" | "equityCurve" | "trades">,
  parameterCount: number,
): BacktestSampleComparison | null {
  const { from, to } = period;
  const splitAt = safeBN(to)
    .minus(from)
    .times(IN_SAMPLE_PERCENT)
    .dividedToIntegerBy(100)
    .plus(from)
    .toNumber();
  const outStart = equityCurve.findIndex((point) => point.time > splitAt);
  const splitPoint = equityCurve[outStart - 1];
  if (splitPoint === undefined) return null;

  // 切点的收盘权益属于前段，并作为后段的起始峰值；切点时平仓（如下一根开盘成交）计入后段。
  const inCurve = equityCurve.slice(0, outStart);
  const outCurve = equityCurve.slice(outStart);
  const initialEquity = safeBN(summary.initialCapital);
  const splitEquity = safeBN(splitPoint.equity);
  const finalEquity = safeBN(summary.finalEquity);
  const inSample = sampleMetrics(
    initialEquity,
    splitEquity,
    inCurve,
    trades.filter((trade) => trade.exitTime < splitAt),
  );
  const outOfSample = sampleMetrics(
    splitEquity,
    finalEquity,
    outCurve,
    trades.filter((trade) => trade.exitTime >= splitAt),
  );

  // 收益率按段长归一，交叉相乘保留阈值精度，避免展示用的四舍五入改变提示。
  const inGain = splitEquity.minus(initialEquity);
  const outGain = finalEquity.minus(splitEquity);
  const outOfSampleDegradation =
    inSample.tradeCount >= MIN_TRADES_PER_SAMPLE &&
    outOfSample.tradeCount >= MIN_TRADES_PER_SAMPLE &&
    inGain.gt(0) &&
    outGain
      .times(initialEquity)
      .times(splitAt - from)
      .lte(
        inGain
          .times(splitEquity)
          .times(to - splitAt)
          .times(OUT_OF_SAMPLE_RETURN_FRACTION),
      );

  return {
    splitAt,
    inSample,
    outOfSample,
    parameterCount,
    warnings: {
      outOfSampleDegradation,
      tooManyParameters: trades.length < parameterCount * MIN_TRADES_PER_PARAMETER,
    },
  };
}
