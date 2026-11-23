import { describe, expect, it } from "vitest";

import type { StakingRewardEntry } from "./Staking";
import { totalDelegationRewardsHype } from "./stakingRewardTotals";

const reward = (source: StakingRewardEntry["source"], amountHype: string): StakingRewardEntry => ({
  timeMs: 1,
  source,
  amountHype,
});

describe("totalDelegationRewardsHype", () => {
  it("只累 delegation，commission 被剔除", () => {
    const total = totalDelegationRewardsHype([
      reward("delegation", "1.5"),
      reward("commission", "100"),
      reward("delegation", "0.25"),
    ]);
    expect(total.toFixed()).toBe("1.75");
  });

  it("无记录 = 0", () => {
    expect(totalDelegationRewardsHype([]).toFixed()).toBe("0");
  });
});
