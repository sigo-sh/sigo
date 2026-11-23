import type { EquityPoint } from "../../domain/calculators/backtestSummary";
import {
  deploymentPerformance,
  modeRun,
  RUN_CURVE_POINTS,
  runTotals,
  type DeploymentPerformance,
  type DeploymentRunInput,
  type ModeRun,
  type RunTotals,
} from "../../domain/calculators/deploymentPerformance";
import { sampleEquityCurve } from "../../domain/calculators/equitySample";
import { MAX_ACTIVE_DEPLOYMENTS } from "../../domain/deployment/lifecycle";
import { deploymentAccount, type Deployment } from "../../domain/entities/deployment";
import { strategyBotOf, type StrategyBot } from "../../domain/entities/strategy";
import type { DeploymentRepository } from "../ports";
import { scriptDetail, type ScriptDetail, type UseCaseDeps } from "../strategyScripts";
import { settledTradesOf } from "./live/liveSettlements";

// 部署运行表现的查询（SIGLA-2186）：部署页的统计 / 分布 / 每日盈亏，策略列表与策略详情的 Live / Paper 运行汇总。公式全在
// `domain/calculators/deploymentPerformance.ts`，这里只取数。真钱（实盘）和模拟资金分开合计，不相加；已停止的部署不进合计，
// 只在策略详情里列出。

/** 策略详情里最多列出这么多个已停止的部署（新启动的在前）。 */
export const RECENT_STOPPED_DEPLOYMENTS = 10;

export interface PerformanceDeps {
  readonly deployments: DeploymentRepository;
  now(): number;
}

/** 一个策略在跑的部署按模式分开的合计；没有该模式的活跃部署为 null。 */
export interface RunPerformance {
  readonly live: ModeRun | null;
  readonly paper: ModeRun | null;
}

/** 策略详情里的一个部署：部署 + 收益 + 迷你权益曲线。 */
export interface DeploymentRun {
  readonly deployment: Deployment;
  /** 当前权益（现金 + 按最近收盘价的未实现盈亏）。 */
  readonly equity: string;
  readonly netPnl: string;
  readonly returnPct: string;
  /** 已停止的为 "0"。 */
  readonly todayPnl: string;
  /** 降采样的权益曲线（时间升序）。 */
  readonly curve: readonly EquityPoint[];
}

/** 策略列表里的一个活跃部署：部署 + 收益（不带曲线；列表的迷你曲线用 `RunPerformance` 的合计曲线）。 */
export type ActiveRun = Omit<DeploymentRun, "curve">;

export interface StrategyRuns {
  readonly performance: RunPerformance;
  /** 活跃部署 + 最近停止的至多 10 个，新启动的在前。 */
  readonly deploymentRuns: readonly DeploymentRun[];
  /** 这个策略已停止的部署总数（`deploymentRuns` 里至多列 10 个）。 */
  readonly stoppedDeployments: number;
}

/** 策略列表顶部的汇总：名下全部活跃部署。 */
export interface StrategyListSummary {
  /** 运行中 + 暂停中。 */
  readonly activeDeployments: number;
  readonly pausedDeployments: number;
  readonly live: RunTotals | null;
  readonly paper: RunTotals | null;
}

/** 汇总一个部署要的东西：初始资金、当前权益、权益曲线。 */
function runInputOf(deps: PerformanceDeps, deployment: Deployment): DeploymentRunInput {
  const snapshot = deps.deployments.snapshot(deployment.id);
  // 部署行与快照同一条 INSERT 写下：读不到只能是存储坏了。
  if (snapshot === null) throw new Error("deployment snapshot missing");
  return {
    initialCapital: deployment.config.initialCapital,
    equity: deploymentAccount(snapshot.ledger, deployment.lastClose).equity,
    startedAt: deployment.startedAt,
    curve: deps.deployments.equityCurve(deployment.id),
  };
}

/** 已停止的算到停止那一刻。 */
const asOfFor = (deployment: Deployment, now: number) => deployment.stoppedAt ?? now;

function runPerformanceOf(
  runs: readonly { readonly deployment: Deployment; readonly input: DeploymentRunInput }[],
  now: number,
): RunPerformance {
  const inputsOf = (mode: Deployment["mode"]) =>
    runs.filter((run) => run.deployment.mode === mode).map((run) => run.input);
  return { live: modeRun(inputsOf("live"), now), paper: modeRun(inputsOf("paper"), now) };
}

/** 部署页的运行表现；部署不存在 → null。 */
export function deploymentPerformanceView(
  deps: PerformanceDeps,
  deploymentId: string,
): DeploymentPerformance | null {
  const deployment = deps.deployments.get(deploymentId);
  if (deployment === null) return null;
  return deploymentPerformance({
    ...runInputOf(deps, deployment),
    asOf: asOfFor(deployment, deps.now()),
    // 实盘的平仓回执按 HL 实收修正（SIGLA-2054）
    trades: settledTradesOf(deps.deployments, deployment),
  });
}

/** 一个部署的收益（截到 `asOf`）；已停止的今日收益为 "0"。 */
function runOf(deployment: Deployment, input: DeploymentRunInput, now: number): ActiveRun {
  const totals = runTotals([input], asOfFor(deployment, now));
  // 一个部署的合计不会是 null；这里只为收窄类型
  if (totals === null) throw new Error("deployment totals missing");
  return {
    deployment,
    equity: totals.equity,
    netPnl: totals.netPnl,
    returnPct: totals.returnPct,
    todayPnl: deployment.status === "stopped" ? "0" : totals.todayPnl,
  };
}

/**
 * 名下活跃部署按策略分开的运行汇总与各部署的收益（新启动的在前），外加列表顶部的汇总；给了 `scriptIds` 只算这些策略的部署。
 */
export function activeRunPerformance(
  deps: PerformanceDeps,
  scriptIds?: ReadonlySet<string>,
): {
  readonly byScript: ReadonlyMap<string, RunPerformance>;
  readonly runsByScript: ReadonlyMap<string, readonly ActiveRun[]>;
  readonly summary: StrategyListSummary;
} {
  const now = deps.now();
  const runs = deps.deployments
    .listActive()
    .filter((deployment) => scriptIds?.has(deployment.scriptId) ?? true)
    .map((deployment) => ({ deployment, input: runInputOf(deps, deployment) }));
  const byScript = new Map<string, RunPerformance>();
  const runsByScript = new Map<string, readonly ActiveRun[]>();
  for (const scriptId of new Set(runs.map((run) => run.deployment.scriptId))) {
    const ofScript = runs.filter((run) => run.deployment.scriptId === scriptId);
    byScript.set(scriptId, runPerformanceOf(ofScript, now));
    runsByScript.set(
      scriptId,
      [...ofScript]
        .sort((a, b) => b.deployment.startedAt - a.deployment.startedAt)
        .map(({ deployment, input }) => runOf(deployment, input, now)),
    );
  }
  const totalsOf = (mode: Deployment["mode"]) =>
    runTotals(
      runs.filter((run) => run.deployment.mode === mode).map((run) => run.input),
      now,
    );
  return {
    byScript,
    runsByScript,
    summary: {
      activeDeployments: runs.length,
      pausedDeployments: runs.filter((run) => run.deployment.status === "paused").length,
      live: totalsOf("live"),
      paper: totalsOf("paper"),
    },
  };
}

export const NO_RUNS: RunPerformance = { live: null, paper: null };

/** 一个策略的运行表现：活跃部署的合计 + 每个部署（含最近停止的）各自的收益与曲线。 */
export function strategyRuns(deps: PerformanceDeps, scriptId: string): StrategyRuns {
  const now = deps.now();
  const active = deps.deployments.list({
    scriptId,
    status: "active",
    limit: MAX_ACTIVE_DEPLOYMENTS,
  });
  const stopped = deps.deployments.list({
    scriptId,
    status: "stopped",
    limit: RECENT_STOPPED_DEPLOYMENTS,
  });
  const runs = [...active, ...stopped]
    .sort((a, b) => b.startedAt - a.startedAt)
    .map((deployment) => ({ deployment, input: runInputOf(deps, deployment) }));
  return {
    performance: runPerformanceOf(
      runs.filter((run) => run.deployment.status !== "stopped"),
      now,
    ),
    deploymentRuns: runs.map(({ deployment, input }) => ({
      ...runOf(deployment, input, now),
      curve: sampleEquityCurve(input.curve, RUN_CURVE_POINTS),
    })),
    stoppedDeployments: deps.deployments.count({ scriptId, status: "stopped" }),
  };
}

/** 策略详情（HTTP `GET /scripts/:scriptId`）：脚本、版本、运行配置，加上运行表现（SIGLA-2186）与归属 Bot（SIGLA-2187）。 */
export interface StrategyDetail extends ScriptDetail, StrategyRuns {
  /** 建这条策略（第一版）的 Bot 与对话；没有为 null。 */
  readonly bot: StrategyBot | null;
}

export function strategyDetail(
  deps: UseCaseDeps & PerformanceDeps,
  scriptId: string,
): StrategyDetail | null {
  const detail = scriptDetail(deps, scriptId);
  if (detail === null) return null;
  return { ...detail, bot: strategyBotOf(detail.versions), ...strategyRuns(deps, scriptId) };
}
