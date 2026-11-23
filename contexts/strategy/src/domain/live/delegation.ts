// Bot 代签用的委托 key（SIGLA-2050，spec §11.6）：90 天过期、过期即销毁，可被所有者撤销。key 只用来签名（「API wallets are
// only used to sign」），挂单归主账户；key 被注销或过期后不能再签（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets
// 的 pruning 一节），所以部署下单、撤单都要它。key 失效后交易所上已挂的离场单是否保留，文档没写，按「挂单归主账户」处理，
// 留给 staging testnet 链路验收（SIGLA-2046）实测。

/** 到期前多久还没续期就暂停实盘部署（趁 key 还能用先撤未成交的开仓单）。 */
const RENEW_BEFORE_MS = 24 * 3_600_000;

/** Bot 报的委托状态（`readiness`）：`rotating` = 正在轮换 key，写照常可用。 */
export interface LiveDelegationState {
  readonly status: "active" | "inactive" | "rotating";
  /** 到期时刻；null = 没有到期时间。 */
  readonly validUntil: number | null;
}

/** 委托现在怎么样：`valid` 能用；`expiring` 离到期不到 24 小时还没续期；`revoked` 已经不能签了（被撤销，或过了到期时间）。 */
export type DelegationHealth = "valid" | "expiring" | "revoked";

/** 启动、恢复被委托挡住的原因：不在有效状态（含轮换中、已失效）、离到期不到 24 小时。 */
export type NewRiskBlock = "delegation_inactive" | "delegation_expiring";

export function delegationHealth(delegation: LiveDelegationState, now: number): DelegationHealth {
  const { status, validUntil } = delegation;
  if (status === "inactive" || (validUntil !== null && validUntil <= now)) return "revoked";
  if (validUntil !== null && validUntil - now <= RENEW_BEFORE_MS) return "expiring";
  return "valid";
}

/**
 * 启动、恢复实盘部署（产生新风险，spec §11.6）要求委托更稳：必须是 `active`（轮换 key 中也不行），且离到期超过 24 小时——
 * 不然一启动 / 恢复就会被暂停。返回挡住的原因，没挡为 null。
 */
export function newRiskBlockedBy(
  delegation: LiveDelegationState,
  now: number,
): NewRiskBlock | null {
  const health = delegationHealth(delegation, now);
  if (delegation.status !== "active" || health === "revoked") return "delegation_inactive";
  return health === "expiring" ? "delegation_expiring" : null;
}
