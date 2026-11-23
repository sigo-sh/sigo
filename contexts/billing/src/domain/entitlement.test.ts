import { describe, expect, it } from "vitest";

import type { EntitlementGrantSnapshot, PlanSubscriptionSnapshot } from "./billing.types";
import { resolveEntitlement } from "./entitlement";

const NOW = "2026-11-03T00:00:00.000Z";
const PLANS = [
  { planKey: "free", rank: 0 },
  { planKey: "pro", rank: 10 },
  { planKey: "max", rank: 20 },
];

const sub = (over: Partial<PlanSubscriptionSnapshot>): PlanSubscriptionSnapshot => ({
  subscriptionId: "sub-1",
  planKey: "pro",
  status: "active",
  accessUntil: "2026-12-01T00:00:00.000Z",
  endedAt: null,
  ...over,
});
const grant = (over: Partial<EntitlementGrantSnapshot>): EntitlementGrantSnapshot => ({
  grantId: "grant-1",
  planKey: "pro",
  startsAt: "2026-11-01T00:00:00.000Z",
  endsAt: null,
  revokedAt: null,
  ...over,
});

describe("resolveEntitlement：从付费订阅与运维授予重算当前权益，没有就是 free（null）", () => {
  it("什么都没有 → free", () => {
    expect(resolveEntitlement([], [], PLANS, NOW)).toBeNull();
  });

  it("仍在访问期的付费订阅给出它的档位与截止", () => {
    expect(resolveEntitlement([sub({})], [], PLANS, NOW)).toEqual({
      planKey: "pro",
      source: "subscription",
      sourceId: "sub-1",
      accessUntil: "2026-12-01T00:00:00.000Z",
    });
  });

  it("宽限 / 扣款重试中仍给访问；已过期、已撤销、已结束或截止已过的都不算", () => {
    expect(resolveEntitlement([sub({ status: "grace" })], [], PLANS, NOW)?.planKey).toBe("pro");
    expect(resolveEntitlement([sub({ status: "past_due" })], [], PLANS, NOW)?.planKey).toBe("pro");
    expect(resolveEntitlement([sub({ status: "expired" })], [], PLANS, NOW)).toBeNull();
    expect(resolveEntitlement([sub({ status: "revoked" })], [], PLANS, NOW)).toBeNull();
    expect(resolveEntitlement([sub({ endedAt: NOW })], [], PLANS, NOW)).toBeNull();
    expect(resolveEntitlement([sub({ accessUntil: NOW })], [], PLANS, NOW)).toBeNull();
  });

  it("授予只在 [starts_at, ends_at) 且未撤销时生效；不限期的授予截止为 null", () => {
    expect(resolveEntitlement([], [grant({})], PLANS, NOW)).toEqual({
      planKey: "pro",
      source: "grant",
      sourceId: "grant-1",
      accessUntil: null,
    });
    expect(
      resolveEntitlement([], [grant({ startsAt: "2026-11-04T00:00:00.000Z" })], PLANS, NOW),
    ).toBeNull();
    expect(resolveEntitlement([], [grant({ endsAt: NOW })], PLANS, NOW)).toBeNull();
    expect(
      resolveEntitlement([], [grant({ revokedAt: "2026-11-02T00:00:00.000Z" })], PLANS, NOW),
    ).toBeNull();
  });

  it("多通道同时有效取 rank 最高的档位", () => {
    const resolved = resolveEntitlement(
      [sub({ subscriptionId: "crypto-pro" }), sub({ subscriptionId: "apple-max", planKey: "max" })],
      [grant({ planKey: "pro" })],
      PLANS,
      NOW,
    );
    expect(resolved?.sourceId).toBe("apple-max");
  });

  it("同档并存时取截止更晚的一个，不限期的授予最晚", () => {
    const later = sub({ subscriptionId: "later", accessUntil: "2027-01-01T00:00:00.000Z" });
    expect(resolveEntitlement([sub({}), later], [], PLANS, NOW)?.sourceId).toBe("later");
    expect(resolveEntitlement([later], [grant({})], PLANS, NOW)?.sourceId).toBe("grant-1");
  });

  it("档位不在目录里是数据错误，直接抛", () => {
    expect(() => resolveEntitlement([sub({ planKey: "team" })], [], PLANS, NOW)).toThrow(/team/);
  });
});
