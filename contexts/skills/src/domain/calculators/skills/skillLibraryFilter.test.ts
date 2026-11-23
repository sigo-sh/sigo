import { describe, expect, it } from "vitest";

import {
  SKILL_STALE_AFTER_MS,
  skillIsStale,
  skillMatchesLibraryFilter,
} from "./skillLibraryFilter";

const NOW = Date.parse("2026-11-17T00:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

describe("skillIsStale（库页「久未使用」，两壳同一份）", () => {
  it("最近加载超过 30 天算久未使用；没加载过按创建时刻算", () => {
    expect(SKILL_STALE_AFTER_MS).toBe(30 * DAY);
    expect(
      skillIsStale({ lastLoadedAt: iso(NOW - 31 * DAY), createdAt: iso(NOW - 90 * DAY) }, NOW),
    ).toBe(true);
    expect(
      skillIsStale({ lastLoadedAt: iso(NOW - 29 * DAY), createdAt: iso(NOW - 90 * DAY) }, NOW),
    ).toBe(false);
    expect(skillIsStale({ lastLoadedAt: null, createdAt: iso(NOW - 31 * DAY) }, NOW)).toBe(true);
    expect(skillIsStale({ lastLoadedAt: null, createdAt: iso(NOW - 2 * DAY) }, NOW)).toBe(false);
  });
});

describe("skillMatchesLibraryFilter（所有者 skill 与官方条目同一份口径）", () => {
  const owned = {
    enabled: true,
    trust: "untrusted" as const,
    lastLoadedAt: null,
    createdAt: iso(NOW - 40 * DAY),
  };
  // 官方条目没有 trust：恒可信
  const official = { enabled: false, lastLoadedAt: iso(NOW - DAY), createdAt: iso(NOW - 40 * DAY) };

  it("all / on / off / unverified / stale", () => {
    expect(skillMatchesLibraryFilter(owned, "all", NOW)).toBe(true);
    expect(skillMatchesLibraryFilter(owned, "on", NOW)).toBe(true);
    expect(skillMatchesLibraryFilter(owned, "off", NOW)).toBe(false);
    expect(skillMatchesLibraryFilter(owned, "unverified", NOW)).toBe(true);
    expect(skillMatchesLibraryFilter(owned, "stale", NOW)).toBe(true);
  });

  it("官方条目：恒可信（不进 unverified），按启停与最近加载过滤", () => {
    expect(skillMatchesLibraryFilter(official, "off", NOW)).toBe(true);
    expect(skillMatchesLibraryFilter(official, "unverified", NOW)).toBe(false);
    expect(skillMatchesLibraryFilter(official, "stale", NOW)).toBe(false);
  });
});
