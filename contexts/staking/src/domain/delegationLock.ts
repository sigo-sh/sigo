/**
 * undelegate 的 **1 天锁定**判定(domain 纯函数)。见 CONTEXT「unbonding / withdrawal」。
 *
 * 每笔委托各自带 `lockedUntilMs`;未到期时该 validator 不可解委托 —— Unstake 提交要拦下,
 * 否则协议会拒单。`now` 由调用方注入(壳里按秒推进),本函数保持纯。
 */
import type { Delegation } from "./Staking";

/** 按 validator 地址(大小写不敏感)定位用户的那笔委托;未选 validator / 无委托 → undefined。 */
export function findDelegation(
  delegations: readonly Delegation[],
  validator: string | null,
): Delegation | undefined {
  if (validator === null) return undefined;
  const key = validator.toLowerCase();
  return delegations.find((d) => d.validator.toLowerCase() === key);
}

/** 该笔委托是否仍在 1 天锁定期内(`lockedUntilMs > now`);无委托不算锁定。 */
export function isDelegationLocked(delegation: Delegation | undefined, nowMs: number): boolean {
  return delegation !== undefined && delegation.lockedUntilMs > nowMs;
}
