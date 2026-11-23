import type { CurrentDelegation } from "@sigla/trade-execution";

const DAY_MS = 24 * 60 * 60 * 1000;

export const RENEW_WINDOW_DAYS = 14;

/** 在用授权离到期的剩余整天数（向上取整，≥ 1）；不在续期窗口内（或不是 active）⇒ `undefined`。 */
export function renewalDaysLeft(current: CurrentDelegation, nowMs: number): number | undefined {
  if (current.phase !== "active" || current.delegation === null) return undefined;
  const left = current.delegation.validUntil - nowMs;
  if (left >= RENEW_WINDOW_DAYS * DAY_MS) return undefined;
  return Math.max(Math.ceil(left / DAY_MS), 1);
}
