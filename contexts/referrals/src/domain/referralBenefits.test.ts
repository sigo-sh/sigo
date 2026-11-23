import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { ReferrerState } from "./Referral";
import { DEFAULT_REFERRAL_BENEFITS, resolveReferralBenefits } from "./referralBenefits";

describe("resolveReferralBenefits", () => {
  it("needToCreateCode 回落官方默认 10% / 4%", () => {
    const benefits = resolveReferralBenefits({ stage: "needToCreateCode" });
    expect(benefits.referrerKeepPercent.toString()).toBe("10");
    expect(benefits.referralDiscountPercent.toString()).toBe("4");
  });

  it("ready 无 benefits 回落默认", () => {
    const state: ReferrerState = { stage: "ready", code: "A", nReferrals: 0, rows: [] };
    expect(resolveReferralBenefits(state)).toBe(DEFAULT_REFERRAL_BENEFITS);
  });

  it("ready 有 benefits 取 wire 值", () => {
    const state: ReferrerState = {
      stage: "ready",
      code: "A",
      nReferrals: 0,
      rows: [],
      benefits: {
        referrerKeepPercent: new BigNumber(15),
        referralDiscountPercent: new BigNumber(5),
      },
    };
    expect(resolveReferralBenefits(state).referrerKeepPercent.toString()).toBe("15");
  });
});
