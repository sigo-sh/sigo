import { describe, expect, it } from "vitest";

import type { EntitlementSnapshot } from "@sigla/agent-tooling";

import { hostedEntitlementOf } from "./hostedEntitlement";

const NOW = new Date("2026-11-04T12:00:00.000Z");

function snapshot(patch: Partial<EntitlementSnapshot> = {}): EntitlementSnapshot {
  return {
    planKey: "pro",
    accessUntil: "2026-12-01T00:00:00.000Z",
    version: 3,
    features: { "bot.platform_allowance_daily": 2_000_000, "bot.hosted_premium_model": 1 },
    ...patch,
  };
}

describe("hostedEntitlementOf", () => {
  it("从未带过会话 → free / standard，额度用缺省", () => {
    expect(hostedEntitlementOf(null, NOW)).toEqual({
      free: true,
      tier: "standard",
      dailyAllowanceMicroUsd: null,
    });
  });

  it("付费档带高档 flag → premium，额度取权益值", () => {
    expect(hostedEntitlementOf(snapshot(), NOW)).toEqual({
      free: false,
      tier: "premium",
      dailyAllowanceMicroUsd: "2000000",
    });
  });

  it("free 档快照：额度取种子值，flag 0 → standard", () => {
    expect(
      hostedEntitlementOf(
        snapshot({
          planKey: "free",
          accessUntil: null,
          version: 0,
          features: { "bot.platform_allowance_daily": 100_000, "bot.hosted_premium_model": 0 },
        }),
        NOW,
      ),
    ).toEqual({ free: true, tier: "standard", dailyAllowanceMicroUsd: "100000" });
  });

  it("accessUntil 已过 → 按 free（不让过期的付费档继续生效）", () => {
    expect(hostedEntitlementOf(snapshot({ accessUntil: NOW.toISOString() }), NOW)).toEqual({
      free: true,
      tier: "standard",
      dailyAllowanceMicroUsd: null,
    });
  });

  it("快照里没有托管权益键（定价票还没种）→ standard，额度 null", () => {
    expect(hostedEntitlementOf(snapshot({ features: {} }), NOW)).toEqual({
      free: false,
      tier: "standard",
      dailyAllowanceMicroUsd: null,
    });
  });
});
