import type { ToolNetwork } from "@sigla/agent-tooling";

// 实盘部署名册（ADR-0320 §6，SIG-90）：所有者在手机上批过的「开实盘」授权。`strategy_deployment` 来源的写只认名册里 `live` 的部署——
// strategy / bot 自己说「这是某个部署」不作数，名册对照的是所有者批过的那一次。

/** 批准后多久之内 strategy 必须带着授权来绑部署（10 分钟）：过了作废，要开得重新批。 */
export const LIVE_GRANT_TTL_MS = 10 * 60_000;

export type LiveGrantStatus = "granted" | "live" | "retired";

/** 退役原因：到期没绑 / 部署停止 / 启动没成 / 所有者撤销。 */
export type LiveRetireReason = "expired" | "stopped" | "start_failed" | "revoked";

export interface LiveDeploymentGrant {
  /** 授权 id（= 批它的那张 `live_deployment` 审批的 id；App 直开时是执行环境另发的 id）。 */
  readonly grantId: string;
  /** 绑定的部署（`granted` 时为 null）。 */
  readonly deploymentId: string | null;
  readonly network: ToolNetwork;
  readonly coin: string;
  /** 批的那个策略版本（审计用；来源是照模拟部署另建时为 null）。 */
  readonly scriptVersion: string | null;
  readonly status: LiveGrantStatus;
  readonly grantedAt: string;
  /** `granted` 的作废时刻（epoch ms）。 */
  readonly expiresAt: number;
  readonly boundAt: string | null;
  readonly retiredAt: string | null;
  readonly retireReason: LiveRetireReason | null;
}
