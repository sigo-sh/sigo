import type { ToolNetwork } from "@sigla/agent-tooling";

import type { LiveDeploymentGrant } from "../../entities/liveDeploymentGrant";

/** 名册闸的拒因（只有一个：这个部署没有一份有效的、对得上的授权）。 */
export const LIVE_DEPLOYMENT_DENIAL = "deployment_not_granted";

export type LiveDeploymentVerdict =
  | { readonly kind: "allow" }
  /** 首笔：带着没用过的授权来，绑上部署、转 `live` 后放行。 */
  | { readonly kind: "bind"; readonly grantId: string }
  | { readonly kind: "deny"; readonly reason: typeof LIVE_DEPLOYMENT_DENIAL };

const DENY: LiveDeploymentVerdict = { kind: "deny", reason: LIVE_DEPLOYMENT_DENIAL };

/**
 * 名册闸（SIG-90，ADR-0320 §6）：`strategy_deployment` 来源的写先过这一道，只减仓的写也一样（ADR-0285 §5 的只减仓免额度只给名册里
 * 的部署）。名册里已绑定的部署：必须 `live`，币与网络都对得上；名册外的：只有带着没用过、没过期、币与网络对得上的授权才放行（绑定）。
 * 纯函数，名册读取与绑定的副作用归调用方。
 */
export function liveDeploymentVerdict(input: {
  readonly byDeployment: LiveDeploymentGrant | null;
  readonly byGrant: LiveDeploymentGrant | null;
  readonly coin: string;
  readonly network: ToolNetwork;
  readonly nowMs: number;
}): LiveDeploymentVerdict {
  const { byDeployment, byGrant, coin, network, nowMs } = input;
  const matches = (grant: LiveDeploymentGrant) =>
    grant.coin.toUpperCase() === coin.toUpperCase() && grant.network === network;
  if (byDeployment !== null)
    return byDeployment.status === "live" && matches(byDeployment) ? { kind: "allow" } : DENY;
  if (byGrant === null) return DENY;
  return byGrant.status === "granted" && byGrant.expiresAt > nowMs && matches(byGrant)
    ? { kind: "bind", grantId: byGrant.grantId }
    : DENY;
}
