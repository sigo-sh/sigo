import { describe, expect, it } from "vitest";

import { screenWithdrawDestination } from "./withdrawDestinationScreening";

describe("screenWithdrawDestination（ADR-0160 制裁闸，fail closed）", () => {
  it("未受制裁 ⇒ clear", () => {
    expect(screenWithdrawDestination({ isSanctioned: false })).toBe("clear");
  });

  it("受制裁 ⇒ sanctioned", () => {
    expect(screenWithdrawDestination({ isSanctioned: true })).toBe("sanctioned");
  });

  it("读不到结论 ⇒ unavailable（同样不可提交，不当作放行）", () => {
    expect(screenWithdrawDestination(null)).toBe("unavailable");
  });
});
