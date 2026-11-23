// 交易员行读模型（ADR-0251）：身份 / 隐私分层只在这里判一次。
import { describe, expect, it } from "vitest";

import type { TraderRecommendationRow, TraderSearchRow } from "../user.types";
import { traderRowOfRecommendation, traderRowOfSearch } from "./traderRow";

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

describe("traderRowOfSearch", () => {
  it("匿名地址：榜单名 / 短地址，展示 30D PnL 与账户价值", () => {
    expect(traderRowOfSearch(searchRow())).toMatchObject({
      userId: null,
      address: ADDRESS,
      label: "Whale Fund",
      username: null,
      walletAddress: null,
      pnl: "4200000",
      accountValue: "1200000",
      followerCount: null,
    });
  });

  it("公开交易表现的 Sigla 用户：保留地址与 PnL", () => {
    expect(
      traderRowOfSearch(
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
      ),
    ).toMatchObject({
      userId: "u1",
      address: ADDRESS,
      label: "Leo",
      walletAddress: ADDRESS,
      followerCount: null,
      pnl: "4200000",
    });
  });

  it("未公开交易表现的用户：不露地址 / PnL / 账户价值，只给粉丝数", () => {
    expect(
      traderRowOfSearch(
        searchRow({
          address: null,
          user: {
            userId: "u2",
            username: "mia",
            displayName: null,
            avatar: AVATAR,
            followerCount: 31,
          },
        }),
      ),
    ).toMatchObject({
      userId: "u2",
      address: null,
      label: "mia",
      walletAddress: null,
      followerCount: 31,
      pnl: null,
      accountValue: null,
    });
  });
});

describe("traderRowOfRecommendation", () => {
  it("公开用户保留地址与 30D ROI", () => {
    expect(
      traderRowOfRecommendation(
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
      ),
    ).toMatchObject({
      userId: "u3",
      address: ADDRESS,
      label: "Hyena",
      roi: "0.124",
    });
  });

  it("未公开交易表现的用户不从榜单回填地址", () => {
    expect(
      traderRowOfRecommendation(
        recommendationRow({
          user: {
            userId: "u4",
            username: "mia",
            displayName: null,
            avatar: AVATAR,
            followerCount: 7,
          },
        }),
      ),
    ).toMatchObject({ userId: "u4", address: null, followerCount: 7 });
  });
});
