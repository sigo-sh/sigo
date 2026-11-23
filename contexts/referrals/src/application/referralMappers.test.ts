import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { mapReferralOverview, type RawReferralResponse } from "./referralMappers";

const USER = "0x2222222222222222222222222222222222222222" as Address;
const REFERRER = "0x1111111111111111111111111111111111111111" as Address;

function baseRaw(overrides: Partial<RawReferralResponse> = {}): RawReferralResponse {
  return {
    referredBy: null,
    cumVlm: "0",
    unclaimedRewards: "0",
    claimedRewards: "0",
    referrerState: { stage: "needToCreateCode" },
    rewardHistory: [],
    ...overrides,
  };
}

describe("mapReferralOverview", () => {
  it("maps needToCreateCode stage with zero traders referred", () => {
    const overview = mapReferralOverview(baseRaw());
    expect(overview.state).toEqual({ stage: "needToCreateCode" });
    expect(overview.stats.tradersReferred).toBe(0);
    expect(overview.enterCode).toEqual({ kind: "enterable" });
  });

  it("maps needToTrade stage with required volume as BigNumber", () => {
    const overview = mapReferralOverview(
      baseRaw({ referrerState: { stage: "needToTrade", data: { required: "5000" } } }),
    );
    expect(overview.state.stage).toBe("needToTrade");
    if (overview.state.stage === "needToTrade") {
      expect(overview.state.requiredVlm.toFixed()).toBe("5000");
    }
  });

  it("maps ready stage rows and nReferrals into tradersReferred", () => {
    const overview = mapReferralOverview(
      baseRaw({
        referrerState: {
          stage: "ready",
          data: {
            code: "SIGLA",
            nReferrals: 1,
            referralStates: [
              {
                user: USER,
                timeJoined: 1_700_000_000_000,
                cumVlm: "12345.6789",
                cumRewardedFeesSinceReferred: "12.34",
                cumFeesRewardedToReferrer: "30.85",
              },
            ],
          },
        },
      }),
    );
    expect(overview.stats.tradersReferred).toBe(1);
    expect(overview.state.stage).toBe("ready");
    if (overview.state.stage === "ready") {
      expect(overview.state.code).toBe("SIGLA");
      expect(overview.state.rows).toHaveLength(1);
      expect(overview.state.rows[0]?.user).toBe(USER);
      expect(overview.state.rows[0]?.cumVlm.toFixed()).toBe("12345.6789");
      expect(overview.state.rows[0]?.feesPaid.toFixed()).toBe("12.34");
      expect(overview.state.rows[0]?.yourRewards.toFixed()).toBe("30.85");
    }
  });

  it("derives rewardsEarned as claimed + unclaimed, and claimableRewards as unclaimed only", () => {
    const overview = mapReferralOverview(
      baseRaw({ unclaimedRewards: "40.5", claimedRewards: "100" }),
    );
    expect(overview.stats.rewardsEarned.toFixed()).toBe("140.5");
    expect(overview.stats.claimableRewards.toFixed()).toBe("40.5");
  });

  it("maps referredBy into a bound enterCode state, overriding volume lock", () => {
    const overview = mapReferralOverview(
      baseRaw({ referredBy: { referrer: REFERRER, code: "ABC123" }, cumVlm: "999999" }),
    );
    expect(overview.enterCode).toEqual({ kind: "bound", code: "ABC123" });
  });

  it("maps legacy reward history rows as BigNumber", () => {
    const overview = mapReferralOverview(
      baseRaw({
        rewardHistory: [
          { earned: "1.5", vlm: "1000", referralVlm: "200", time: 1_700_000_000_000 },
        ],
      }),
    );
    expect(overview.legacyRewardHistory).toHaveLength(1);
    expect(overview.legacyRewardHistory[0]?.totalRewardsEarned.toFixed()).toBe("1.5");
    expect(overview.legacyRewardHistory[0]?.yourVolume.toFixed()).toBe("1000");
    expect(overview.legacyRewardHistory[0]?.yourReferralVolume.toFixed()).toBe("200");
  });

  it("ready 阶段 benefits 小数换算成百分数（BigNumber）", () => {
    const overview = mapReferralOverview(
      baseRaw({
        referrerState: {
          stage: "ready",
          data: {
            code: "SIGLA",
            nReferrals: 0,
            referralStates: [],
            benefits: { referrerKeep: 0.1, referralDiscount: 0.04 },
          },
        },
      }),
    );
    if (overview.state.stage !== "ready") throw new Error("expected ready");
    expect(overview.state.benefits?.referrerKeepPercent.toFixed()).toBe("10");
    expect(overview.state.benefits?.referralDiscountPercent.toFixed()).toBe("4");
  });

  it("benefits 缺 referralDiscount 时折扣回落默认 4%", () => {
    const overview = mapReferralOverview(
      baseRaw({
        referrerState: {
          stage: "ready",
          data: {
            code: "SIGLA",
            nReferrals: 0,
            referralStates: [],
            benefits: { referrerKeep: "0.15" },
          },
        },
      }),
    );
    if (overview.state.stage !== "ready") throw new Error("expected ready");
    expect(overview.state.benefits?.referrerKeepPercent.toFixed()).toBe("15");
    expect(overview.state.benefits?.referralDiscountPercent.toFixed()).toBe("4");
  });
});
