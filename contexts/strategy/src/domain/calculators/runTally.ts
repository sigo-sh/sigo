import type { Deployment, DeploymentMode } from "../entities/deployment";

// 一组部署的运行计数（2026-11-18 策略 UI 评审后从两壳收进来，两壳共用）：策略列表的状态句（Running / Paused / 1 running · 1 paused）
// 与模式徽标、详情页 Running performance 的计数、版本行的在跑数、底栏要不要给 Go live。「活跃」= 运行中 + 暂停中（暂停时仓位与
// 离场单还在，同 `strategyListFilters` 的 Running）；已停止的只在详情页的部署列表里出现，不计入任何一项。

/** 部署里计数要用的部分（列表的 `ActiveRun`、详情的 `DeploymentRun` 都满足）。 */
interface RunShape {
  readonly deployment: Pick<Deployment, "mode" | "status" | "versionId">;
}

/** 只数其中一部分：某个模式、某个版本（不传 = 全部）。 */
export interface RunScope {
  readonly mode?: DeploymentMode;
  readonly versionId?: string;
}

export interface RunTally {
  /** 运行中。 */
  readonly running: number;
  /** 暂停中。 */
  readonly paused: number;
  /** 活跃 = 运行中 + 暂停中。 */
  readonly active: number;
  /** 有活跃的实盘部署。 */
  readonly live: boolean;
  /** 有活跃的模拟部署。 */
  readonly paper: boolean;
}

export function runTally(runs: readonly RunShape[], scope: RunScope = {}): RunTally {
  const inScope = runs
    .map((run) => run.deployment)
    .filter(
      (deployment) =>
        (scope.mode === undefined || deployment.mode === scope.mode) &&
        (scope.versionId === undefined || deployment.versionId === scope.versionId),
    );
  const active = inScope.filter((deployment) => deployment.status !== "stopped");
  const running = active.filter((deployment) => deployment.status === "running").length;
  return {
    running,
    paused: active.length - running,
    active: active.length,
    live: active.some((deployment) => deployment.mode === "live"),
    paper: active.some((deployment) => deployment.mode === "paper"),
  };
}
