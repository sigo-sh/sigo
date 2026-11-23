// 搜索空态头像条（SIGLA-2105 / SIGLA-2107）：收藏交易员最前（★），然后关注、最近看过；同一个人只出现一次。
import { describe, expect, it } from "vitest";

import type { RecentTrader } from "@sigla/unified-search";

import type { FollowItem, UserAvatar } from "../user.types";
import { composeTraderStrip, shortTraderAddress } from "./traderDiscovery";

const AVATAR: UserAvatar = { kind: "preset", id: "default" };
const ADDRESS_A = "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09";
const ADDRESS_B = "0x3b58a1d9000000000000000000000000000000a1";

function followed(userId: string, username: string, displayName: string | null = null): FollowItem {
  return {
    user: {
      userId,
      username,
      displayName,
      avatar: AVATAR,
      followerCount: 1,
      followingCount: 1,
    },
    followedAt: "2026-11-08T00:00:00.000Z",
  };
}

function recent(overrides: Partial<RecentTrader>): RecentTrader {
  return {
    userId: null,
    address: null,
    username: null,
    displayName: null,
    leaderboardName: null,
    avatar: null,
    ...overrides,
  };
}

describe("composeTraderStrip", () => {
  it("关注的人在前，最近看过在后；同 userId 只出现一次", () => {
    const entries = composeTraderStrip(
      [followed("u1", "leo", "Leo")],
      [
        recent({ userId: "u1", username: "leo", avatar: AVATAR }),
        recent({ address: ADDRESS_A, leaderboardName: "Whale Fund" }),
      ],
    );
    expect(entries.map((entry) => entry.key)).toEqual(["user:u1", `address:${ADDRESS_A}`]);
    expect(entries[0]?.label).toBe("Leo");
    expect(entries[1]?.label).toBe("Whale Fund");
    expect(entries.map((entry) => entry.source)).toEqual(["following", "recent"]);
  });

  it("最近看过同地址只留最新一条（合并已由存储负责，这里再兜底）", () => {
    const entries = composeTraderStrip(
      [],
      [
        recent({ address: ADDRESS_A, leaderboardName: "first" }),
        recent({ address: ADDRESS_A, leaderboardName: "second" }),
      ],
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.label).toBe("first");
  });

  it("匿名地址没有榜单名时回落短地址；无头像回落默认头像", () => {
    const entries = composeTraderStrip([], [recent({ address: ADDRESS_B })]);
    expect(entries[0]?.label).toBe("0x3b58…00a1");
    expect(entries[0]?.avatar).toEqual(AVATAR);
  });

  it("最近看过带 Sigla 身份时按 userId 去重，并保留地址用于打开交易员页", () => {
    const entries = composeTraderStrip(
      [],
      [recent({ userId: "u2", address: ADDRESS_B, username: "mia", avatar: AVATAR })],
    );
    expect(entries).toEqual([
      {
        key: "user:u2",
        userId: "u2",
        address: ADDRESS_B,
        label: "mia",
        avatar: AVATAR,
        username: "mia",
        watched: false,
        source: "recent",
      },
    ]);
  });

  it("收藏交易员在最前并带 ★ 标记；标签沿用最近看过的名字，没看过时回落短地址", () => {
    const entries = composeTraderStrip(
      [followed("u1", "leo", "Leo")],
      [recent({ address: ADDRESS_A, leaderboardName: "Whale Fund" })],
      [ADDRESS_A, ADDRESS_B],
    );
    expect(entries.map((entry) => entry.key)).toEqual([
      `address:${ADDRESS_A}`,
      `address:${ADDRESS_B}`,
      "user:u1",
    ]);
    expect(entries[0]).toMatchObject({ label: "Whale Fund", watched: true, source: "watched" });
    expect(entries[1]).toMatchObject({ label: "0x3b58…00a1", watched: true });
    expect(entries[2]?.watched).toBe(false);
  });

  it("收藏的交易员也出现在最近看过时只留最前一条；非法地址跳过", () => {
    const entries = composeTraderStrip(
      [],
      [recent({ address: ADDRESS_A, leaderboardName: "Whale Fund" })],
      [ADDRESS_A, "0x9893"],
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ key: `address:${ADDRESS_A}`, watched: true });
  });
});

describe("shortTraderAddress", () => {
  it("只缩写完整 0x 地址，片段与空值返回空串", () => {
    expect(shortTraderAddress(ADDRESS_B)).toBe("0x3b58…00a1");
    expect(shortTraderAddress(ADDRESS_B.toUpperCase())).toBe("0x3B58…00A1");
    expect(shortTraderAddress("0x9893")).toBe("");
    expect(shortTraderAddress(null)).toBe("");
    expect(shortTraderAddress(undefined)).toBe("");
  });
});
