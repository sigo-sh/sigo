/**
 * 部署页 / 开实盘 / 删 Bot 确认的数字（SIGLA-1882 / 1884 / 2053 / 2190，两壳共用，经 `/shell`）：入参还没到（null / undefined）
 * 时给 null 的投影，壳拿算好的值只做格式化。公式留在 `domain/calculators` 与 `application`（ADR-0009）。
 */
import { nextCandleClose } from "../../domain/calculators/candleClock";
import type { DailyPnl } from "../../domain/calculators/deploymentPerformance";
import {
  dailyPnlSummary,
  deploymentStanding,
  resumeGate,
  signedPosition,
  type DailyPnlSummary,
  type DeploymentStanding,
  type DeploymentStandingInput,
  type ResumeGate,
} from "../../domain/calculators/deploymentStanding";
import { totalFees } from "../../domain/calculators/strategyFigures";
import type { Deployment } from "../../domain/entities/deployment";
import type { Timeframe } from "../../domain/value-objects/timeframe";
import { botRunningDeployments, type BotRunningDeployments, type StrategyList } from "../authoring";

/** 部署页顶部的收益 / 回撤 / 回撤占上限；部署未到（入参 null）为 null。 */
export function deploymentStandingOf(input: DeploymentStandingInput): DeploymentStanding;
export function deploymentStandingOf(
  input: DeploymentStandingInput | null,
): DeploymentStanding | null;
export function deploymentStandingOf(
  input: DeploymentStandingInput | null,
): DeploymentStanding | null {
  return input === null ? null : deploymentStanding(input);
}

/** 能不能直接恢复（暂停原因决定）；部署未到为 null。 */
export function resumeGateOf(
  deployment: Pick<Deployment, "status" | "pauseReason"> | undefined,
): ResumeGate | null {
  return deployment === undefined ? null : resumeGate(deployment);
}

/** 每日盈亏摘要：最好 / 最差的一天、上涨天数；业绩未到为 null。 */
export function dailyPnlSummaryOf(daily: readonly DailyPnl[]): DailyPnlSummary;
export function dailyPnlSummaryOf(daily: readonly DailyPnl[] | undefined): DailyPnlSummary | null;
export function dailyPnlSummaryOf(daily: readonly DailyPnl[] | undefined): DailyPnlSummary | null {
  return daily === undefined ? null : dailyPnlSummary(daily);
}

export type SignedPosition = ReturnType<typeof signedPosition>;

/** 有符号数量（多正空负）→ 方向与数量；0 = 没有仓位（方向为 null）。入参为 null 时为 null。 */
export function signedPositionOf(signed: string | null): SignedPosition | null {
  return signed === null ? null : signedPosition(signed);
}

/** 下一根 K 线收盘的时刻（UTC）；周期或时刻为 null 时为 null。 */
export function nextCandleCloseOf(interval: Timeframe, at: number): number;
export function nextCandleCloseOf(interval: Timeframe | null, at: number | null): number | null;
export function nextCandleCloseOf(interval: Timeframe | null, at: number | null): number | null {
  return interval === null || at === null ? null : nextCandleClose(interval, at);
}

interface FeeParts {
  readonly hlFee: string;
  readonly builderFee: string;
}

/** 带手续费合计的成交 / 交易行（表格逐行展示用）；`feesOf` 指出每行的两项费用。 */
export function withTotalFees<T>(
  rows: readonly T[],
  feesOf: (row: T) => FeeParts,
): ReadonlyArray<T & { readonly totalFee: string }> {
  return rows.map((row) => {
    const { hlFee, builderFee } = feesOf(row);
    return { ...row, totalFee: totalFees(hlFee, builderFee) };
  });
}

const NO_SCRIPTS: Pick<StrategyList, "scripts"> = { scripts: [] };

/** 列表里在跑的部署与计数（删 Bot 确认）；列表还没拉到时为空。 */
export function botRunningDeploymentsOf(
  list: Pick<StrategyList, "scripts"> | undefined,
): BotRunningDeployments {
  return botRunningDeployments(list ?? NO_SCRIPTS);
}
