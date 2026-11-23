import type { Validator } from "./Staking";

/**
 * 验证人状态三档(用户可见文案留壳)。官方对 `isJailed` 的用户可见文案是 **Offline**(不是协议里的
 * jailed)——2026-09-06 实测官方表 250 行三档逐行对齐:isActive=false → Inactive;isActive && isJailed → Offline。
 */
export type ValidatorStatus = "active" | "inactive" | "offline";

export function validatorStatus(validator: Validator): ValidatorStatus {
  if (!validator.isActive) return "inactive";
  return validator.isJailed ? "offline" : "active";
}
