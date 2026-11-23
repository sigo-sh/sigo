import { describe, expect, it } from "vitest";

import { GROUP_NEW_MEMBER_ACCOUNT_AGE_MS, type GroupTrustTier } from "../group/groupTrustTier";
import {
  gateTrustTier,
  memberSnapshotFrom,
  observedTrustTier,
  type HlTradingFact,
  type SocialStanding,
} from "./socialStanding";

const NOW = Date.parse("2026-11-17T00:00:00.000Z");
const FRESH = NOW - GROUP_NEW_MEMBER_ACCOUNT_AGE_MS + 1; // 注册未满 7 天
const SEASONED = NOW - GROUP_NEW_MEMBER_ACCOUNT_AGE_MS; // 刚满 7 天

describe("gateTrustTier / observedTrustTier", () => {
  // 注册年龄 × 成交事实 的全表：gate 下 unknown 与 never 同档，observed 下 unknown 如实返回。
  const table: ReadonlyArray<
    readonly [string, number | null, HlTradingFact, GroupTrustTier, GroupTrustTier | "unknown"]
  > = [
    ["未满 7 天", FRESH, "traded", "verified", "verified"],
    ["未满 7 天", FRESH, "never", "new", "new"],
    ["未满 7 天", FRESH, "unknown", "new", "unknown"],
    ["满 7 天", SEASONED, "traded", "verified", "verified"],
    ["满 7 天", SEASONED, "never", "standard", "standard"],
    ["满 7 天", SEASONED, "unknown", "standard", "unknown"],
    ["无用户行", null, "traded", "verified", "verified"],
    ["无用户行", null, "never", "new", "new"],
    ["无用户行", null, "unknown", "new", "unknown"],
  ];

  it.each(table)(
    "%s · %s ⇒ gate %s / observed %s",
    (_, registeredAtMs, trading, gate, observed) => {
      expect(gateTrustTier({ registeredAtMs, trading, nowMs: NOW })).toBe(gate);
      expect(observedTrustTier({ registeredAtMs, trading, nowMs: NOW })).toBe(observed);
    },
  );

  it("三档都能出现在 gate 结果里", () => {
    const tiers = new Set(
      table.map(([, registeredAtMs, trading]) =>
        gateTrustTier({ registeredAtMs, trading, nowMs: NOW }),
      ),
    );
    expect([...tiers].sort()).toEqual(["new", "standard", "verified"]);
  });
});

describe("memberSnapshotFrom", () => {
  const standing: SocialStanding = {
    userId: "u1",
    registeredAtMs: SEASONED,
    usernameAcquiredAt: "2026-11-01T00:00:00.000Z",
    suspended: true,
    suspendedUntil: "2026-12-01T00:00:00.000Z",
    termsAccepted: true,
    officialAccount: true,
  };

  it("信任档走 gate 语义，撤权 / 同意 / 官方账号原样带过", () => {
    expect(memberSnapshotFrom(standing, "unknown", NOW)).toEqual({
      trustTier: "standard",
      snapshotAtMs: NOW,
      suspended: true,
      suspendedUntil: "2026-12-01T00:00:00.000Z",
      termsAccepted: true,
      operator: true,
    });
  });

  it("非官方账号 ⇒ operator false", () => {
    expect(
      memberSnapshotFrom({ ...standing, officialAccount: false }, "traded", NOW),
    ).toMatchObject({ trustTier: "verified", operator: false });
  });
});
