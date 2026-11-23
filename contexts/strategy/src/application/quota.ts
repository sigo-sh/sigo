import { MAX_ACTIVE_DEPLOYMENTS } from "../domain/deployment/lifecycle";
import { backtestQuota, type BacktestQuota } from "./backtests";
import type { DeploymentRepository, StrategyRepository } from "./ports";

// 配额（SIGLA-1976）：页面在发起回测、启动部署前提示还剩多少。判定仍在各自的用例里（发起回测 / 启动部署），这里只读同一份数。

export interface QuotaUsage {
  readonly backtests: BacktestQuota;
  readonly deployments: {
    /** 运行中 + 暂停中。 */
    readonly active: number;
    readonly limit: number;
  };
  /** 实盘开关（`STRATEGY_LIVE_ENABLED`）：关着时 App 不露开实盘入口（spec §11.9，SIGLA-2053）。 */
  readonly liveEnabled: boolean;
}

export function quotaUsage(deps: {
  readonly repository: StrategyRepository;
  readonly deployments: DeploymentRepository;
  readonly now: () => number;
  readonly live?: { readonly enabled: boolean } | undefined;
}): QuotaUsage {
  return {
    backtests: backtestQuota(deps.repository, deps.now()),
    deployments: { active: deps.deployments.listActive().length, limit: MAX_ACTIVE_DEPLOYMENTS },
    liveEnabled: deps.live?.enabled === true,
  };
}
