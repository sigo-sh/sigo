import { describe, expect, it } from "vitest";

import { parseLeaderboardStats } from "@sigla/leaderboard/server";
import { parseSearchIntent } from "@sigla/unified-search";
import { UserError, type TraderSearchUser } from "@sigla/users/server";

import { searchTraders } from "./traderSearch";

const ADDRESS = "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09";
const OTHER = "0x3b58a1d9c0c9efb6c0c9efb6c0c9efb6c0c9efb6";

function leaderboardRow({
  address,
  displayName,
  accountValue = "1000000",
  pnl = "4200000",
}: {
  readonly address: string;
  readonly displayName: string | null;
  readonly accountValue?: string;
  readonly pnl?: string;
}) {
  const windows = ["day", "week", "month", "allTime"].map((window) => [
    window,
    { pnl, roi: "0.1", vlm: "1000" },
  ]);
  return parseLeaderboardStats({
    leaderboardRows: [
      {
        ethAddress: address,
        displayName,
        accountValue,
        windowPerformances: windows,
      },
    ],
  })[0]!;
}

const user = (
  overrides: Partial<TraderSearchUser> & Pick<TraderSearchUser, "userId">,
): TraderSearchUser => ({
  username: overrides.userId,
  displayName: null,
  avatar: { kind: "preset", id: "default" },
  followerCount: 0,
  ...overrides,
});

describe("searchTraders", () => {
  it("合并同地址的用户与榜单为一条，并带上 30D 快照", async () => {
    const result = await searchTraders(parseSearchIntent("hyena"), {
      searchUsers: async () => [
        {
          address: ADDRESS,
          user: user({
            userId: "u1",
            username: "hyena",
            displayName: "Hyena",
            walletAddress: ADDRESS,
            followerCount: 12,
          }),
        },
      ],
      findUserByAddress: async () => null,
      findIndiscoverableAddresses: async () => new Set(),
      readLeaderboard: async () => [
        leaderboardRow({ address: ADDRESS, displayName: "hyena-whale" }),
      ],
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      address: ADDRESS,
      leaderboardName: "hyena-whale",
      accountValue: "1000000",
      monthPnl: "4200000",
      user: { userId: "u1", username: "hyena", followerCount: 12 },
    });
  });

  it("未公开交易表现的 Sigla 用户不出地址与任何榜单金额", async () => {
    const result = await searchTraders(parseSearchIntent("@hyun"), {
      searchUsers: async () => [
        { address: OTHER, user: user({ userId: "u2", username: "hyun", followerCount: 312 }) },
      ],
      findUserByAddress: async () => null,
      findIndiscoverableAddresses: async () => new Set(),
      readLeaderboard: async () => [],
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toEqual({
      address: null,
      user: {
        userId: "u2",
        username: "hyun",
        displayName: null,
        avatar: { kind: "preset", id: "default" },
        followerCount: 312,
      },
      leaderboardName: null,
      accountValue: null,
      monthPnl: null,
    });
  });

  it("榜单名命中的匿名地址也返回，且与用户地址去重", async () => {
    const result = await searchTraders(parseSearchIntent("hy"), {
      searchUsers: async () => [],
      findUserByAddress: async () => null,
      findIndiscoverableAddresses: async () => new Set(),
      readLeaderboard: async () => [
        leaderboardRow({ address: ADDRESS, displayName: "Hyena" }),
        leaderboardRow({ address: OTHER, displayName: "hyperdegen" }),
      ],
    });
    expect(result.items.map((item) => item.address)).toEqual([ADDRESS, OTHER]);
    expect(result.items.every((item) => item.user === null)).toBe(true);
  });

  it("discoverable=0 的用户不能从榜单名绕回：其地址的匿名行也被过滤", async () => {
    const result = await searchTraders(parseSearchIntent("hiddena"), {
      searchUsers: async () => [],
      findUserByAddress: async () => null,
      findIndiscoverableAddresses: async () => new Set([OTHER]),
      readLeaderboard: async () => [
        leaderboardRow({ address: OTHER, displayName: "hiddena-whale" }),
      ],
    });
    expect(result.items).toEqual([]);
  });

  it("未公开交易表现的用户与自己地址的榜单行合并成一条，不另出匿名行", async () => {
    const result = await searchTraders(parseSearchIntent("hyena"), {
      searchUsers: async () => [
        { address: ADDRESS, user: user({ userId: "u1", username: "hyena", followerCount: 3 }) },
      ],
      findUserByAddress: async () => null,
      findIndiscoverableAddresses: async () => new Set(),
      readLeaderboard: async () => [leaderboardRow({ address: ADDRESS, displayName: "hyena" })],
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      address: null,
      leaderboardName: null,
      accountValue: null,
      monthPnl: null,
      user: { userId: "u1" },
    });
  });

  it("榜单读失败时降级为只返回 Sigla 用户", async () => {
    const result = await searchTraders(parseSearchIntent("hyena"), {
      searchUsers: async () => [
        { address: ADDRESS, user: user({ userId: "u1", username: "hyena" }) },
      ],
      findUserByAddress: async () => null,
      findIndiscoverableAddresses: async () => new Set(),
      readLeaderboard: async () => null,
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.accountValue).toBeNull();
  });

  it("完整地址直达：即使不是 Sigla 用户、也不在榜单，也给一张卡", async () => {
    const result = await searchTraders(parseSearchIntent(ADDRESS), {
      searchUsers: async () => [],
      findUserByAddress: async () => null,
      findIndiscoverableAddresses: async () => new Set(),
      readLeaderboard: async () => [],
    });
    expect(result.items).toEqual([
      { address: ADDRESS, user: null, leaderboardName: null, accountValue: null, monthPnl: null },
    ]);
  });

  it("短查询被拒；`@` 后为空同样被拒", async () => {
    for (const query of ["h", " @h "]) {
      await expect(
        searchTraders(parseSearchIntent(query), {
          searchUsers: async () => [],
          findUserByAddress: async () => null,
          findIndiscoverableAddresses: async () => new Set(),
          readLeaderboard: async () => [],
        }),
      ).rejects.toBeInstanceOf(UserError);
    }
  });
});
