import { describe, expect, it } from "vitest";

import {
  GROUP_NEW_MEMBER_ACCOUNT_AGE_MS,
  GROUP_TRUST_TIER_TTL_MS,
  groupTrustTierOf,
  groupTrustTierOfStored,
  groupTrustTierSnapshotStale,
} from "./groupTrustTier";

const NOW = Date.parse("2026-11-11T12:00:00.000Z");

describe("信任档（ADR-0282 §3）", () => {
  it("有过成交 = verified（注册当天也算）", () => {
    expect(groupTrustTierOf({ registeredAtMs: NOW, hasTraded: true, nowMs: NOW })).toBe("verified");
    expect(
      groupTrustTierOf({ registeredAtMs: NOW - 400 * 86_400_000, hasTraded: true, nowMs: NOW }),
    ).toBe("verified");
  });

  it("没成交：注册未满 7 天 = new，满 7 天 = standard", () => {
    expect(
      groupTrustTierOf({ registeredAtMs: NOW - 86_400_000, hasTraded: false, nowMs: NOW }),
    ).toBe("new");
    expect(
      groupTrustTierOf({
        registeredAtMs: NOW - GROUP_NEW_MEMBER_ACCOUNT_AGE_MS,
        hasTraded: false,
        nowMs: NOW,
      }),
    ).toBe("standard");
  });

  it("读不到注册时刻按 new（fail closed）", () => {
    expect(groupTrustTierOf({ registeredAtMs: null, hasTraded: false, nowMs: NOW })).toBe("new");
    expect(groupTrustTierOf({ registeredAtMs: NaN, hasTraded: false, nowMs: NOW })).toBe("new");
  });

  it("快照 24 小时有效", () => {
    expect(groupTrustTierSnapshotStale(null, NOW)).toBe(true);
    expect(groupTrustTierSnapshotStale(NOW - 1_000, NOW)).toBe(false);
    expect(groupTrustTierSnapshotStale(NOW - GROUP_TRUST_TIER_TTL_MS, NOW)).toBe(true);
  });

  it("库里的坏值按 new 读", () => {
    expect(groupTrustTierOfStored("verified")).toBe("verified");
    expect(groupTrustTierOfStored("bogus")).toBe("new");
    expect(groupTrustTierOfStored(null)).toBe("new");
  });
});
