import { describe, expect, it } from "vitest";

import { DEFAULT_GROUP_RAID, groupRaidRestrictedOf, groupRaidShouldAutoEnable } from "./groupRaid";

describe("防突袭判据", () => {
  it("1 分钟 ≥ 100 且为前 1 小时均值 10 倍才自动开", () => {
    expect(
      groupRaidShouldAutoEnable({ joinsLastMinute: 100, joinsPriorHour: 0 }, DEFAULT_GROUP_RAID),
    ).toBe(true);
    expect(
      groupRaidShouldAutoEnable({ joinsLastMinute: 99, joinsPriorHour: 0 }, DEFAULT_GROUP_RAID),
    ).toBe(false);
    // 前 1 小时每分钟 20 人（共 1180）：100 不到 200，不开。
    expect(
      groupRaidShouldAutoEnable({ joinsLastMinute: 100, joinsPriorHour: 1180 }, DEFAULT_GROUP_RAID),
    ).toBe(false);
    expect(
      groupRaidShouldAutoEnable({ joinsLastMinute: 210, joinsPriorHour: 1180 }, DEFAULT_GROUP_RAID),
    ).toBe(true);
  });

  it("只限制开启之后加入的成员；到期后全部放行", () => {
    const now = 1_000_000;
    expect(
      groupRaidRestrictedOf({
        joinedAtMs: now - 1,
        raidStartedAtMs: now - 10_000,
        raidUntilMs: now + 10_000,
        nowMs: now,
      }),
    ).toBe(true);
    expect(
      groupRaidRestrictedOf({
        joinedAtMs: now - 20_000,
        raidStartedAtMs: now - 10_000,
        raidUntilMs: now + 10_000,
        nowMs: now,
      }),
    ).toBe(false);
    expect(
      groupRaidRestrictedOf({
        joinedAtMs: now - 1,
        raidStartedAtMs: now - 30_000,
        raidUntilMs: now - 1,
        nowMs: now,
      }),
    ).toBe(false);
  });
});
