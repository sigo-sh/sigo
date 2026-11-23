import { describe, expect, it } from "vitest";

import {
  communityDirectoryEligible,
  compareGroupSearchRows,
  GROUP_DIRECTORY_COMMUNITY_MIN_AGE_MS,
  GROUP_DIRECTORY_COMMUNITY_MIN_MEMBERS,
  groupSearchMatches,
  groupSearchQueryTooShort,
  groupSymbolKeyOf,
  liveMessages24h,
  normalizeGroupSearchText,
  type GroupSearchCandidate,
} from "./groupDiscovery";

const NOW = Date.parse("2026-11-11T12:00:00.000Z");

function candidate(overrides: Partial<GroupSearchCandidate> = {}): GroupSearchCandidate {
  return {
    groupId: "grp_00000000000000000000000000",
    name: "BTC",
    origin: "asset",
    official: true,
    scam: false,
    impersonation: false,
    memberCount: 10,
    messages24h: 0,
    createdAt: "2026-11-01T00:00:00.000Z",
    lastActiveAt: "2026-11-11T11:00:00.000Z",
    groupKey: "asset:BTC",
    joined: false,
    nameKey: "btc",
    symbolKey: "btc",
    ...overrides,
  };
}

describe("群搜索规则", () => {
  it("规范化：NFKC + 小写 + 空白折叠", () => {
    expect(normalizeGroupSearchText("  ＢＴＣ   Traders  ")).toBe("btc traders");
  });

  it("少于 2 个字符不搜（按码点）", () => {
    expect(groupSearchQueryTooShort("b")).toBe(true);
    expect(groupSearchQueryTooShort(" b ")).toBe(true);
    expect(groupSearchQueryTooShort("bt")).toBe(false);
    expect(groupSearchQueryTooShort("🚀")).toBe(true);
  });

  it("整名前缀与每个词的前缀都命中，中间词前缀也命中", () => {
    const row = candidate({ nameKey: "btc traders", symbolKey: "btc" });
    expect(groupSearchMatches(row, "btc")).toBe(true);
    expect(groupSearchMatches(row, "tra")).toBe(true);
    expect(groupSearchMatches(row, "btc tra")).toBe(false);
    expect(groupSearchMatches(row, "zec")).toBe(false);
  });

  it("自动群群键派生绑定符号：主 dex / HIP-3 去前缀 / spot 不派生", () => {
    expect(groupSymbolKeyOf("asset:BTC")).toBe("btc");
    expect(groupSymbolKeyOf("asset:hip3:xyz:TSLA")).toBe("tsla xyz:tsla");
    expect(groupSymbolKeyOf("asset:spot:0x8f254b963e8468305d409b33aa137c67")).toBe("");
    expect(groupSymbolKeyOf("outcome:question:12")).toBe("");
    expect(groupSymbolKeyOf(null)).toBe("");
  });

  it("排序：完全相等 → official → messages24h → 成员数", () => {
    const exact = candidate({
      groupId: "grp_exact",
      nameKey: "bt",
      symbolKey: "bt",
      messages24h: 0,
      official: false,
    });
    const official = candidate({
      groupId: "grp_official",
      nameKey: "btc traders",
      symbolKey: "",
      official: true,
    });
    const busy = candidate({
      groupId: "grp_busy",
      nameKey: "btc talk",
      symbolKey: "",
      official: false,
      messages24h: 9,
    });
    const popular = candidate({
      groupId: "grp_popular",
      nameKey: "btc lounge",
      symbolKey: "",
      official: false,
      messages24h: 1,
      memberCount: 500,
    });
    const rows = [popular, busy, official, exact].sort((left, right) =>
      compareGroupSearchRows(left, right, "bt"),
    );
    expect(rows.map((row) => row.groupId)).toEqual([
      "grp_exact",
      "grp_official",
      "grp_busy",
      "grp_popular",
    ]);
  });

  it("读侧老化：最后活跃超过 24 小时的消息数按 0 参与排序", () => {
    expect(liveMessages24h({ messages24h: 5, lastActiveAt: "2026-11-11T11:00:00.000Z" }, NOW)).toBe(
      5,
    );
    expect(liveMessages24h({ messages24h: 5, lastActiveAt: "2026-11-10T11:00:00.000Z" }, NOW)).toBe(
      0,
    );
  });
});

describe("社区分区门槛", () => {
  const base = {
    origin: "user" as const,
    official: false,
    scam: false,
    impersonation: false,
    memberCount: GROUP_DIRECTORY_COMMUNITY_MIN_MEMBERS,
    createdAt: new Date(NOW - GROUP_DIRECTORY_COMMUNITY_MIN_AGE_MS).toISOString(),
  };

  it("成员 ≥ 10、满 24 小时、无标识的用户群进目录", () => {
    expect(communityDirectoryEligible(base, NOW)).toBe(true);
  });

  it("成员不足 / 不到 24 小时 / 有任何标识 / 自动群都不进", () => {
    expect(communityDirectoryEligible({ ...base, memberCount: 9 }, NOW)).toBe(false);
    expect(
      communityDirectoryEligible(
        {
          ...base,
          createdAt: new Date(NOW - GROUP_DIRECTORY_COMMUNITY_MIN_AGE_MS + 1).toISOString(),
        },
        NOW,
      ),
    ).toBe(false);
    expect(communityDirectoryEligible({ ...base, official: true }, NOW)).toBe(false);
    expect(communityDirectoryEligible({ ...base, scam: true }, NOW)).toBe(false);
    expect(communityDirectoryEligible({ ...base, impersonation: true }, NOW)).toBe(false);
    expect(communityDirectoryEligible({ ...base, origin: "asset" }, NOW)).toBe(false);
  });
});
