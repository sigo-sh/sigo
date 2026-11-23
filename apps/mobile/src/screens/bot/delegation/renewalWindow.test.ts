import { describe, expect, it } from "vitest";

import type { CurrentDelegation } from "@sigla/trade-execution";

import { renewalDaysLeft } from "./renewalWindow";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

function active(daysLeft: number): CurrentDelegation {
  return {
    phase: "active",
    delegation: { validUntil: NOW + daysLeft * DAY } as CurrentDelegation["delegation"],
    expiringSoon: daysLeft <= 7,
    turningOff: false,
  };
}

describe("renewalDaysLeft", () => {
  it("剩 14 天及以上不出现", () => {
    expect(renewalDaysLeft(active(14), NOW)).toBeUndefined();
    expect(renewalDaysLeft(active(60), NOW)).toBeUndefined();
  });

  it("不到 14 天出现，按向上取整的整天数", () => {
    expect(renewalDaysLeft(active(13.2), NOW)).toBe(14);
    expect(renewalDaysLeft(active(6), NOW)).toBe(6);
    expect(renewalDaysLeft(active(0.2), NOW)).toBe(1);
  });

  it("非 active 阶段不出现", () => {
    const none: CurrentDelegation = {
      phase: "none",
      delegation: null,
      expiringSoon: false,
      turningOff: false,
    };
    expect(renewalDaysLeft(none, NOW)).toBeUndefined();
    expect(renewalDaysLeft({ ...active(3), phase: "confirming" }, NOW)).toBeUndefined();
  });
});
