/**
 * 策略 / 版本 / 回测页的投影（SIGLA-1881 / 1882 / 2189，两壳共用，经 `/shell`）：版本对比、摘要、回测跨度与净收益；入参还没到时
 * 为 null。公式留在 `domain/calculators` 与 `application`（ADR-0009），壳只格式化与拼文案。
 */
import type { TimeRange } from "../../domain/archive/coverage";
import { backtestSpanDays, spanUnit } from "../../domain/calculators/backtestSpan";
import type { BacktestSummary } from "../../domain/calculators/backtestSummary";
import { sourceDiff, type SourceDiff } from "../../domain/calculators/sourceDiff";
import { backtestNetChange } from "../../domain/calculators/strategyFigures";
import type { BacktestRecord } from "../../domain/entities/strategy";
import type { StrategyDetail } from "../deployment/performance";
import { strategySummary, type StrategySummary } from "../deployment/strategySummary";

/** 两个版本的逐行对比（删旧行在前、加新行在后，改动外的长段未改行折叠）；旧版本未到为 null。 */
export function sourceDiffOf(base: string | undefined, target: string): SourceDiff | null {
  return base === undefined ? null : sourceDiff(base, target);
}

/** 对话里点策略卡看到的摘要；详情未到为 null。 */
export function strategySummaryOf(
  detail: Pick<StrategyDetail, "bot" | "versions" | "deploymentRuns"> | undefined,
  latestBacktest: Pick<BacktestRecord, "versionId"> | null,
  context: { readonly botId: string; readonly now: number },
): StrategySummary | null {
  return detail === undefined ? null : strategySummary(detail, latestBacktest, context);
}

/** 回测净收益 = 期末权益 − 初始资金（USDC）；没有摘要（回测没跑完）为 null。 */
export function backtestNetChangeOf(
  summary: Pick<BacktestSummary, "initialCapital" | "finalEquity"> | null,
): string | null {
  return summary === null ? null : backtestNetChange(summary);
}

/** 回测请求跨度的粗略读法：≥ 360 天按年、≥ 28 天按月，其余按天（「Last 6 months」这类文案）。 */
export function backtestSpanOf(range: TimeRange): {
  readonly unit: "year" | "month" | "day";
  readonly count: number;
} {
  return spanUnit(backtestSpanDays(range));
}
