import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { RawReferralResponse } from "../application/referralMappers";
import { ReferralInfoRepository, type ReferralInfoClient } from "./ReferralInfoRepository";

const USER = "0x1111111111111111111111111111111111111111" as Address;

const RESPONSE: RawReferralResponse = {
  referredBy: null,
  cumVlm: "0",
  unclaimedRewards: "0",
  claimedRewards: "0",
  referrerState: { stage: "needToCreateCode" },
  rewardHistory: [],
};

describe("ReferralInfoRepository", () => {
  it("passes the user through to the injected client's referral() call", async () => {
    const referral = vi.fn().mockResolvedValue(RESPONSE);
    const client: ReferralInfoClient = { referral };
    const repository = new ReferralInfoRepository(client);

    const result = await repository.getReferral(USER);

    expect(referral).toHaveBeenCalledWith({ user: USER });
    expect(result).toBe(RESPONSE);
  });
});
