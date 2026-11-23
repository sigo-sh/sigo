import type { Deployment, DeploymentAccount } from "../entities/deployment";
import type { Direction } from "../signal/dsl";

// 交易页上的实盘部署（SIGLA-2055，spec §11.5 / §11.9）：该币有实盘部署在跑时提示「手动交易会干扰策略」（不拦截下单）；mobile
// 交易页的 Strategy (n) 在算法单之后列出名下的实盘部署。「在跑」= 运行中 + 暂停中：暂停时仓位与离场单还在 HL 上，手动交易同样
// 造成仓位偏差（2026-11-11 大佬裁决，同策略列表 Running 含暂停中）。

/** 部署列表的一项里交易页要用的部分。 */
export interface LiveDeploymentListInput {
  readonly deployment: Pick<Deployment, "id" | "mode" | "status" | "scriptId"> & {
    readonly config: Pick<Deployment["config"], "coin">;
  };
  readonly account: Pick<DeploymentAccount, "position">;
  readonly scriptName: string;
  readonly versionNumber: number;
}

export interface ActiveLiveDeployment {
  readonly deploymentId: string;
  readonly scriptId: string;
  readonly coin: string;
  /** 持仓方向；空仓为 null。 */
  readonly direction: Direction | null;
  readonly scriptName: string;
  readonly versionNumber: number;
}

/** 活跃（运行中 + 暂停中）的实盘部署，保持列表顺序（新启动的在前）。 */
export function activeLiveDeployments(
  items: readonly LiveDeploymentListInput[],
): ActiveLiveDeployment[] {
  return items
    .filter(({ deployment }) => deployment.mode === "live" && deployment.status !== "stopped")
    .map(({ deployment, account, scriptName, versionNumber }) => ({
      deploymentId: deployment.id,
      scriptId: deployment.scriptId,
      coin: deployment.config.coin,
      direction: account.position?.direction ?? null,
      scriptName,
      versionNumber,
    }));
}

/** 这个币上在跑的实盘部署（主账户同币只能有一个实盘部署）；没有为 null。 */
export function liveDeploymentOn(
  deployments: readonly ActiveLiveDeployment[],
  coin: string,
): ActiveLiveDeployment | null {
  return deployments.find((deployment) => deployment.coin === coin) ?? null;
}
