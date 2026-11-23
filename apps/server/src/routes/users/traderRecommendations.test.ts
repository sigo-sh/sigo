// 推荐交易员（SIGLA-2105）：门槛、排序、身份叠加与隐私过滤。纯逻辑单测，榜单与地址反查都是替身。
import { describe, expect, it, vi } from "vitest";

import { parseLeaderboardStats, type LeaderboardRow } from "@sigla/leaderboard/server";
import type { TraderSearchUser } from "@sigla/users/server";

import {
  recommendTraders,
  TRADER_RECOMMENDATION_LIMIT,
  TRADER_RECOMMENDATION_MIN_ACCOUNT_VALUE,
} from "./traderRecommendations";

function row({
  address,
  name = null,
  accountValue = "100000",
  pnl = "1000",
  roi = "0.1",
}: {
  readonly address: string;
  readonly name?: string | null;
  readonly accountValue?: string;
  readonly pnl?: string;
  readonly roi?: string;
}): LeaderboardRow {
  const windows = ["day", "week", "month", "allTime"].map((window) => [
    window,
    { pnl, roi, vlm: "1000" },
  ]);
  return parseLeaderboardStats({
    leaderboardRows: [
      {
        ethAddress: address,
        displayName: name,
        accountValue,
        windowPerformances: windows,
      },
    ],
  })[0]!;
}

const USER: TraderSearchUser = {
  userId: "user-1",
  username: "whale",
  displayName: "Whale",
  avatar: { kind: "preset", id: "default" },
  followerCount: 12,
  walletAddress: "0x" + "ab".repeat(20),
};

function deps(
  rows: readonly LeaderboardRow[] | null,
  lookup: {
    readonly users?: ReadonlyMap<string, TraderSearchUser>;
    readonly hidden?: ReadonlySet<string>;
  } = {},
) {
  return {
    readLeaderboard: vi.fn(async () => rows),
    lookupAddresses: vi.fn(async () => ({
      users: lookup.users ?? new Map<string, TraderSearchUser>(),
      hidden: lookup.hidden ?? new Set<string>(),
    })),
  };
}

describe("recommendTraders（SIGLA-2105）", () => {
  it("筛掉账户价值低于门槛与 ROI ≤ 0 的地址", async () => {
    const rows = [
      row({ address: "0x" + "01".repeat(20), accountValue: "9999.99" }),
      row({
        address: "0x" + "02".repeat(20),
        accountValue: TRADER_RECOMMENDATION_MIN_ACCOUNT_VALUE,
      }),
      row({ address: "0x" + "03".repeat(20), roi: "0" }),
      row({ address: "0x" + "04".repeat(20), roi: "-0.2" }),
    ];
    const { items } = await recommendTraders(deps(rows));
    expect(items.map((item) => item.address)).toEqual(["0x" + "02".repeat(20)]);
  });

  it("按 30D PnL 降序；同等 PnL 下公开交易表现的 Sigla 用户靠前并叠身份", async () => {
    const siglaAddress = "0x" + "ab".repeat(20);
    const rows = [
      row({ address: "0x" + "01".repeat(20), name: "first", pnl: "3000" }),
      row({ address: siglaAddress, name: "sigla", pnl: "2000" }),
      row({ address: "0x" + "02".repeat(20), name: "second", pnl: "2000" }),
      row({ address: "0x" + "03".repeat(20), name: "third", pnl: "1000" }),
    ];
    const { items } = await recommendTraders(
      deps(rows, { users: new Map([[siglaAddress, USER]]) }),
    );
    expect(items.map((item) => item.address)).toEqual([
      "0x" + "01".repeat(20),
      siglaAddress,
      "0x" + "02".repeat(20),
      "0x" + "03".repeat(20),
    ]);
    expect(items[1]?.user).toEqual(USER);
    expect(items[0]?.user).toBeNull();
    expect(items[0]).toMatchObject({
      leaderboardName: "first",
      monthPnl: "3000",
      monthRoi: "0.1",
    });
  });

  it("discoverable = 0 的地址整行不出，即使它在榜单上", async () => {
    const hiddenAddress = "0x" + "ab".repeat(20);
    const rows = [
      row({ address: hiddenAddress, pnl: "5000" }),
      row({ address: "0x" + "02".repeat(20), pnl: "4000" }),
    ];
    const { items } = await recommendTraders(deps(rows, { hidden: new Set([hiddenAddress]) }));
    expect(items.map((item) => item.address)).toEqual(["0x" + "02".repeat(20)]);
  });

  it(`最多返回 ${TRADER_RECOMMENDATION_LIMIT} 条`, async () => {
    const rows = Array.from({ length: 15 }, (_, index) =>
      row({
        address: "0x" + (index + 1).toString(16).padStart(2, "0").repeat(20),
        pnl: String(1500 - index),
      }),
    );
    const { items } = await recommendTraders(deps(rows));
    expect(items).toHaveLength(TRADER_RECOMMENDATION_LIMIT);
    expect(items[0]?.monthPnl).toBe("1500");
  });

  it("榜单读失败时降级为空列表，不抛错", async () => {
    const { items } = await recommendTraders(deps(null));
    expect(items).toEqual([]);
  });
});
