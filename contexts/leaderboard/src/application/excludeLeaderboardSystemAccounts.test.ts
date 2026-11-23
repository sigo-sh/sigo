import { describe, expect, it } from "vitest";

import { parseLeaderboardStats } from "../infrastructure/parseLeaderboardStats";
import { parseLeaderboardVaultsStats } from "../infrastructure/parseLeaderboardVaultsStats";
import {
  excludeLeaderboardSystemAccounts,
  leaderboardExcludedAddresses,
} from "./excludeLeaderboardSystemAccounts";
import { DEFAULT_LEADERBOARD_ORDERING } from "./projectLeaderboardOrdering";
import { projectLeaderboardPagination } from "./projectLeaderboardPagination";
import { projectLeaderboardSearch } from "./projectLeaderboardSearch";

const ADDRESS = "0xa15099a30bbf2e68942d6f4c43d70d04faeab0a0";
const USER = "0x1111111111111111111111111111111111111111";

describe("leaderboard 系统账户排除", () => {
  it.each([
    ["child", "任意名称"],
    ["parent", "Hyperliquidity Provider (HLP)"],
    ["normal", "Liquidator"],
  ])("%s / %s 的 vault 地址按小写排除", (type, name) => {
    const vaults = parseLeaderboardVaultsStats([
      {
        summary: {
          vaultAddress: ADDRESS.toUpperCase().replace("0X", "0x"),
          name,
          relationship: { type },
        },
      },
    ]);

    expect(leaderboardExcludedAddresses(vaults, "testnet").has(ADDRESS)).toBe(true);
  });

  it("普通 vault 和仅名称相似的非 child vault 保留", () => {
    const vaults = parseLeaderboardVaultsStats([
      { summary: { vaultAddress: USER, name: "HLP User Vault", relationship: { type: "normal" } } },
    ]);

    expect(leaderboardExcludedAddresses(vaults, "testnet").has(USER)).toBe(false);
  });

  it("没有 vault 快照也排除 0xff、treasury 和 extraTreasury，网络集合互不混用", () => {
    const testnet = leaderboardExcludedAddresses([], "testnet");
    const mainnet = leaderboardExcludedAddresses([], "mainnet");

    expect(testnet.size).toBe(10);
    expect(testnet.has("0xffffffffffffffffffffffffffffffffffffffff")).toBe(true);
    expect(testnet.has("0x8ac07902383196b25a8a48efeb5a59e317da789e")).toBe(true);
    expect(testnet.has("0xf3b6be5fb66f4e1a7f74454e9579985f038579bc")).toBe(true);
    expect(testnet.has("0x1c498a93b145e7a73d69691e9023f6f308e1cc3f")).toBe(false);
    expect(mainnet.has("0x1c498a93b145e7a73d69691e9023f6f308e1cc3f")).toBe(true);
    expect(mainnet.has("0x8ac07902383196b25a8a48efeb5a59e317da789e")).toBe(false);
  });

  it("排除先于排名、搜索、分页和计数，保留 source identity", () => {
    const rows = parseLeaderboardStats({
      leaderboardRows: [ADDRESS, USER, "0x2222222222222222222222222222222222222222"].map(
        (ethAddress, index) => ({
          ethAddress,
          accountValue: "10",
          displayName: index === 0 ? "excluded" : "trader",
          windowPerformances: ["day", "week", "month", "allTime"].map((window) => [
            window,
            { pnl: String(3 - index), roi: "0", vlm: "1" },
          ]),
        }),
      ),
    });
    const filtered = excludeLeaderboardSystemAccounts(rows, new Set([ADDRESS.toUpperCase()]));
    const ranked = projectLeaderboardSearch(
      filtered,
      "trader",
      "allTime",
      DEFAULT_LEADERBOARD_ORDERING,
    );
    const page = projectLeaderboardPagination(ranked, 1, 5);

    expect(filtered).toEqual(rows.slice(1));
    expect(filtered[0]).toBe(rows[1]);
    expect(ranked.map(({ rank }) => rank)).toEqual([1, 2]);
    expect(page).toMatchObject({ total: 2, pageIndex: 0, from: 1, to: 2 });
    expect(page.items.map(({ rank }) => rank)).toEqual([1, 2]);
    expect(
      projectLeaderboardSearch(filtered, "excluded", "allTime", DEFAULT_LEADERBOARD_ORDERING),
    ).toEqual([]);
    expect(rows).toHaveLength(3);
  });
});
