import { describe, expect, it } from "vitest";

import { classifySetReferrerError } from "./referralErrors";

describe("classifySetReferrerError", () => {
  it.each([
    ["Cannot self-refer", "selfRefer"],
    ["Referrer already set", "referrerAlreadySet"],
    ["Referral code not registered", "codeNotRegistered"],
    ["Referral code not registered.", "codeNotRegistered"],
    ["Something else", "unknown"],
  ] as const)("%s → %s", (message, kind) => {
    expect(classifySetReferrerError(message)).toBe(kind);
  });
});
