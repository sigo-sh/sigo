import type { StakingAction, StakingRewardEntry } from "@sigla/staking";

export const rewards: StakingRewardEntry[] = Array.from({ length: 30 }, (_, i) => ({
  timeMs: 1_700_000_000_000 + i * 1000,
  source: i % 2 === 0 ? "delegation" : "commission",
  amountHype: `0.${String(i).padStart(3, "0")}`,
}));
export const actions: StakingAction[] = rewards.map((reward, i) => ({
  id: String(i),
  hash: String(i),
  timeMs: reward.timeMs,
  amountHype: reward.amountHype,
  kind: "deposit",
  validator: null,
  withdrawalPhase: null,
  completionMs: null,
  isSettled: false,
}));
