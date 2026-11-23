import type { Network } from "@sigla/shared-kernel";

/** 共用同步所有权（`spotWritePending`）的现货写动作。 */
export type SpotPendingAction = "cancel" | "twapCancel" | "stablecoinSwap" | "portfolioMarginRepay";

/**
 * 现货写动作的在途互斥键：同网络 × 同账户 × 同动作（× 同标的 / 同单）只放行一发。
 *
 * 各段按模板字符串语义转字符串（缺账户 / 缺标的写出 `undefined`），与收敛前四处手拼的键逐字节一致；
 * 键只在进程内做互斥，不出网。
 */
export function spotWritePendingKey(
  network: Network,
  account: string | undefined,
  action: SpotPendingAction,
  ...scope: readonly (string | number | undefined)[]
): string {
  return [network, account, action, ...scope].map(String).join(":");
}
