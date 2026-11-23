import { describe, expect, it } from "vitest";

import { dormancyCheck, nextLifecycleTickAt, purgeAtFrom, purgePhase } from "./ownerLifecycle";

const NOW = new Date("2026-10-25T00:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

describe("dormancyCheck", () => {
  it("30 天没连上即休眠，不必问推送订阅", () => {
    expect(dormancyCheck({ lastConnectedAt: daysAgo(30), createdAt: daysAgo(60) }, NOW)).toBe(
      "dormant",
    );
  });

  it("7~30 天没连上：要看推送订阅数", () => {
    expect(dormancyCheck({ lastConnectedAt: daysAgo(7), createdAt: daysAgo(60) }, NOW)).toBe(
      "needs_subscriptions",
    );
    expect(dormancyCheck({ lastConnectedAt: daysAgo(29), createdAt: daysAgo(60) }, NOW)).toBe(
      "needs_subscriptions",
    );
  });

  it("7 天内连上过：活跃", () => {
    expect(dormancyCheck({ lastConnectedAt: daysAgo(6.9), createdAt: daysAgo(60) }, NOW)).toBe(
      "active",
    );
  });

  it("从没连上过：按建行时刻算", () => {
    expect(dormancyCheck({ lastConnectedAt: null, createdAt: daysAgo(31) }, NOW)).toBe("dormant");
    expect(dormancyCheck({ lastConnectedAt: null, createdAt: daysAgo(1) }, NOW)).toBe("active");
  });
});

describe("purge 时刻", () => {
  it("非活跃起 + 180 天", () => {
    expect(purgeAtFrom(new Date("2026-01-01T00:00:00.000Z"))).toBe("2026-06-30T00:00:00.000Z");
  });

  it("预告窗口 = 到期前 7 天；到期即删", () => {
    const purgeAt = "2026-11-01T00:00:00.000Z";
    expect(purgePhase(purgeAt, new Date("2026-10-24T23:59:59.999Z"))).toBe("waiting");
    expect(purgePhase(purgeAt, new Date("2026-10-25T00:00:00.000Z"))).toBe("notice");
    expect(purgePhase(purgeAt, new Date("2026-10-31T23:59:59.999Z"))).toBe("notice");
    expect(purgePhase(purgeAt, new Date("2026-11-01T00:00:00.000Z"))).toBe("purge");
  });
});

describe("nextLifecycleTickAt", () => {
  it("活跃：一天后", () => {
    expect(nextLifecycleTickAt(null, NOW)).toBe("2026-10-26T00:00:00.000Z");
  });

  it("非活跃：一天后与预告 / 到期时刻取最早的未来时刻", () => {
    expect(nextLifecycleTickAt("2026-11-01T06:00:00.000Z", NOW)).toBe("2026-10-25T06:00:00.000Z");
    expect(nextLifecycleTickAt("2026-10-25T12:00:00.000Z", NOW)).toBe("2026-10-25T12:00:00.000Z");
    expect(nextLifecycleTickAt("2027-01-01T00:00:00.000Z", NOW)).toBe("2026-10-26T00:00:00.000Z");
  });
});
