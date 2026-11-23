// ⌘K 交易员行投影（SIGLA-2111）：身份 / 隐私分层与打开目标。
import { describe, expect, it } from "vitest";

import type { TraderRecommendationRow, TraderSearchRow, TraderStripEntry } from "@sigla/users";

import {
  commandTraderRowsForIntent,
  commandTraderTargetOf,
  discoveryTraderOf,
  recommendedTraderOf,
  searchTraderOf,
  type CommandTrader,
} from "./commandTraders";

const ADDRESS = "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09";
const AVATAR = { kind: "preset", id: "default" } as const;

function searchRow(overrides: Partial<TraderSearchRow> = {}): TraderSearchRow {
  return {
    address: ADDRESS,
    user: null,
    leaderboardName: "Whale Fund",
    accountValue: "1200000",
    monthPnl: "4200000",
    ...overrides,
  };
}

function recommendationRow(
  overrides: Partial<TraderRecommendationRow> = {},
): TraderRecommendationRow {
  return {
    address: ADDRESS,
    user: null,
    leaderboardName: "Whale Fund",
    monthPnl: "4200000",
    monthRoi: "0.124",
    ...overrides,
  };
}

function targetOf(trader: CommandTrader) {
  return commandTraderTargetOf(trader);
}

describe("searchTraderOf", () => {
  it("匿名地址：榜单名 / 短地址，右侧 30D PnL，打开交易员页", () => {
    const row = searchTraderOf(searchRow());
    expect(row).toMatchObject({
      key: `address:${ADDRESS}`,
      userId: null,
      address: ADDRESS,
      label: "Whale Fund",
      username: null,
      walletAddress: null,
      pnl: "4200000",
      followerCount: null,
      source: "search",
    });
    expect(targetOf(row)).toEqual({ address: ADDRESS });
  });

  it("公开交易表现的 Sigla 用户：按 userId 打开，保留地址与 PnL", () => {
    const row = searchTraderOf(
      searchRow({
        user: {
          userId: "u1",
          username: "leo",
          displayName: "Leo",
          avatar: AVATAR,
          followerCount: 12,
          walletAddress: ADDRESS,
        },
      }),
    );
    expect(row).toMatchObject({
      key: "user:u1",
      userId: "u1",
      address: ADDRESS,
      label: "Leo",
      username: "leo",
      walletAddress: ADDRESS,
      followerCount: null,
      pnl: "4200000",
    });
    expect(targetOf(row)).toEqual({ userId: "u1" });
  });

  it("未公开交易表现的 Sigla 用户：不露地址、不出交易数字，只给粉丝数", () => {
    const row = searchTraderOf(
      searchRow({
        address: null,
        monthPnl: "900000",
        accountValue: "1000000",
        user: {
          userId: "u2",
          username: "mia",
          displayName: null,
          avatar: AVATAR,
          followerCount: 31,
        },
      }),
    );
    expect(row).toMatchObject({
      key: "user:u2",
      userId: "u2",
      address: null,
      label: "mia",
      walletAddress: null,
      followerCount: 31,
      pnl: null,
    });
    expect(targetOf(row)).toEqual({ userId: "u2" });
  });
});

describe("recommendedTraderOf", () => {
  it("推荐行带 30D ROI；公开用户仍按 userId 打开", () => {
    const row = recommendedTraderOf(
      recommendationRow({
        user: {
          userId: "u3",
          username: "hyena",
          displayName: "Hyena",
          avatar: AVATAR,
          followerCount: 4,
          walletAddress: ADDRESS,
        },
      }),
    );
    expect(row).toMatchObject({
      key: "user:u3",
      userId: "u3",
      address: ADDRESS,
      label: "Hyena",
      pnl: "4200000",
      roi: "0.124",
      source: "recommendation",
    });
    expect(targetOf(row)).toEqual({ userId: "u3" });
  });

  it("未公开交易表现的用户：不把榜单地址回填到行上，仍按 userId 打开", () => {
    const row = recommendedTraderOf(
      recommendationRow({
        user: {
          userId: "u4",
          username: "mia",
          displayName: null,
          avatar: AVATAR,
          followerCount: 7,
        },
      }),
    );
    expect(row).toMatchObject({ key: "user:u4", userId: "u4", address: null });
    expect(targetOf(row)).toEqual({ userId: "u4" });
  });
});

describe("discoveryTraderOf", () => {
  it("收藏的匿名地址：带 ★ 与 Watching 注记", () => {
    const entry: TraderStripEntry = {
      key: `address:${ADDRESS}`,
      userId: null,
      address: ADDRESS,
      label: "Whale Fund",
      avatar: AVATAR,
      username: null,
      watched: true,
      source: "watched",
    };
    expect(discoveryTraderOf(entry)).toMatchObject({
      label: "Whale Fund",
      watched: true,
      source: "watched",
      pnl: null,
      followerCount: null,
    });
  });
});

describe("commandTraderTargetOf", () => {
  it("无效地址不产生打开目标", () => {
    const row = searchTraderOf(searchRow({ address: "0x5117", leaderboardName: null }));
    expect(targetOf(row)).toBeNull();
  });
});

describe("commandTraderRowsForIntent", () => {
  it("地址意图裁掉 keepPreviousData 留下的旧结果，只留粘贴的那条地址", () => {
    const matching = searchTraderOf(searchRow());
    const stale = searchTraderOf(
      searchRow({
        address: "0x3b58a1d9000000000000000000000000000000a1",
        leaderboardName: "Hyena",
      }),
    );
    const rows = commandTraderRowsForIntent({ kind: "address", address: ADDRESS }, [
      stale,
      matching,
    ]);
    expect(rows).toEqual([matching]);
  });

  it("文本 / `@` / 空态不裁", () => {
    const row = searchTraderOf(searchRow());
    expect(commandTraderRowsForIntent({ kind: "text", query: "hy" }, [row])).toEqual([row]);
    expect(commandTraderRowsForIntent({ kind: "users", query: "hy" }, [row])).toEqual([row]);
    expect(commandTraderRowsForIntent({ kind: "empty" }, [row])).toEqual([row]);
  });
});
