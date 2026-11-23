import BigNumber from "bignumber.js";

import type { Deployment } from "../entities/deployment";
import { TIMEFRAME_MS } from "../value-objects/timeframe";

// 模拟部署的生命周期规则（spec §5，SIGLA-1879）：配额、连续出错自动暂停、回撤上限、所有者休眠。

/** 每人最多这么多个活跃部署：运行中 + 暂停中（暂停的仍按根走账本、占着 alarm），已停止的不算。 */
export const MAX_ACTIVE_DEPLOYMENTS = 10;

/** 连续这么多根求值出错（含被沙箱掐掉）就自动暂停并通知；成功一根清零。 */
export const MAX_CONSECUTIVE_ERRORS = 3;

/** 所有者这么久没打开过 App（users 的最近活跃时间），名下运行中的部署自动暂停并通知。 */
export const DORMANT_AFTER_MS = 30 * TIMEFRAME_MS["1d"];

/** 最近活跃时间多久查一次（每次要经 service binding 问 server）。 */
export const DORMANCY_CHECK_INTERVAL_MS = TIMEFRAME_MS["1d"];

/** 新的最高权益。 */
export function nextPeakEquity(peak: string, equity: string): string {
  return BigNumber.max(peak, equity).toFixed();
}

/**
 * 是否触到回撤上限：(最高权益 − 当前权益) ÷ 最高权益 ≥ 上限%。最高权益不为正（已经亏光）时不判，另有强平兜底。
 */
export function drawdownBreached(peak: string, equity: string, maxDrawdownPct: string): boolean {
  const top = new BigNumber(peak);
  if (top.lte(0)) return false;
  return top.minus(equity).div(top).times(100).gte(maxDrawdownPct);
}

/** 所有者是否休眠：知道最近活跃时间且已超过 30 天。不知道（server 不可用）不算休眠。 */
export function isOwnerDormant(lastSeenAt: number | null, now: number): boolean {
  return lastSeenAt !== null && now - lastSeenAt >= DORMANT_AFTER_MS;
}

/**
 * 实盘部署数（调用方给活跃 = 运行中 + 暂停中的部署）：Bot 的委托续期提醒注明依赖它的部署数（SIGLA-2152）、Bot 资料页的策略计数共用。
 */
export function liveDeploymentCount(deployments: readonly Pick<Deployment, "mode">[]): number {
  return deployments.filter((deployment) => deployment.mode === "live").length;
}
