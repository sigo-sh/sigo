import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { RawReferralResponse } from "./referralMappers";
import { loadReferralOverview, type ReferralOverviewReader } from "./referralReadProjection";

const USER = "0x1111111111111111111111111111111111111111" as Address;

function fakeReader(response: RawReferralResponse): ReferralOverviewReader {
  return {
    getReferral: (user) => Promise.resolve({ ...response, _user: user } as RawReferralResponse),
  };
}

describe("loadReferralOverview", () => {
  it("maps the reader's raw response into a ReferralOverview", async () => {
    const overview = await loadReferralOverview(
      fakeReader({
        referredBy: null,
        cumVlm: "100",
        unclaimedRewards: "5",
        claimedRewards: "1",
        referrerState: { stage: "needToCreateCode" },
        rewardHistory: [],
      }),
      USER,
    );
    expect(overview.cumVlm.toFixed()).toBe("100");
    expect(overview.stats.rewardsEarned.toFixed()).toBe("6");
    expect(overview.state).toEqual({ stage: "needToCreateCode" });
  });
});
