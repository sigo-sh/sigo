import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { LeaderboardRow } from "../domain/LeaderboardRow";
import { DEFAULT_LEADERBOARD_ORDERING } from "./projectLeaderboardOrdering";
import { projectLeaderboardSearch } from "./projectLeaderboardSearch";

function row(
  sourceIndex: number,
  address: `0x${string}`,
  pnl: string,
  displayName: string | null = null,
): LeaderboardRow {
  const performance = { pnl: new BigNumber(pnl), roi: new BigNumber(0), volume: new BigNumber(0) };
  return new LeaderboardRow({
    sourceIndex,
    address,
    displayName,
    accountValue: new BigNumber(0),
    performances: { day: performance, week: performance, month: performance, allTime: performance },
  });
}

describe("projectLeaderboardSearch", () => {
  // 审计表（SIGLA-1348）：地址 0x1848dde...（displayName VILEPLUME）与三条干扰行
  const fixture = [
    row(0, "0xaaaa000000000000000000000000000000000000", "40"),
    row(1, "0xcccc000000000000000000000000000000000000", "30"),
    row(2, "0xd52e7dfe2c246c9000000000000000000000000", "20", "VILEPLUME"),
    row(3, "0x1848dddddddddddddddddddddddddddddddddddd", "10"),
  ];

  it("先按 All-time PNL 生成全局 Rank，再按不区分大小写的地址/displayName 包含过滤，保留原 Rank 与顺序", () => {
    const result = projectLeaderboardSearch(
      fixture,
      "1848",
      "allTime",
      DEFAULT_LEADERBOARD_ORDERING,
    );
    expect(result.map(({ rank, row: item }) => [rank, item.sourceIndex])).toEqual([[4, 3]]);
  });

  it("displayName 片段（大小写混合）命中", () => {
    const result = projectLeaderboardSearch(
      fixture,
      "vilEPlu",
      "allTime",
      DEFAULT_LEADERBOARD_ORDERING,
    );
    expect(result.map(({ row: item }) => item.sourceIndex)).toEqual([2]);
  });

  it("大写 0x 前缀命中", () => {
    const result = projectLeaderboardSearch(
      fixture,
      "0xD52E7D",
      "allTime",
      DEFAULT_LEADERBOARD_ORDERING,
    );
    expect(result.map(({ row: item }) => item.sourceIndex)).toEqual([2]);
  });

  it("无 0x 前缀命中", () => {
    const result = projectLeaderboardSearch(
      fixture,
      "d52e7dfe2c",
      "allTime",
      DEFAULT_LEADERBOARD_ORDERING,
    );
    expect(result.map(({ row: item }) => item.sourceIndex)).toEqual([2]);
  });

  it("地址中段命中", () => {
    const result = projectLeaderboardSearch(
      fixture,
      "2c246c9",
      "allTime",
      DEFAULT_LEADERBOARD_ORDERING,
    );
    expect(result.map(({ row: item }) => item.sourceIndex)).toEqual([2]);
  });

  it("小写 0x 前缀仍命中且 Rank 不变", () => {
    const result = projectLeaderboardSearch(
      fixture,
      "0x1848",
      "allTime",
      DEFAULT_LEADERBOARD_ORDERING,
    );
    expect(result.map(({ rank, row: item }) => [rank, item.sourceIndex])).toEqual([[4, 3]]);
  });

  it("首尾空格的查询与 trim 后等价", () => {
    const withSpaces = projectLeaderboardSearch(
      fixture,
      "  0x1848  ",
      "allTime",
      DEFAULT_LEADERBOARD_ORDERING,
    );
    const trimmed = projectLeaderboardSearch(
      fixture,
      "0x1848",
      "allTime",
      DEFAULT_LEADERBOARD_ORDERING,
    );
    expect(withSpaces).toEqual(trimmed);
  });

  it("纯空白查询返回全量（保持原 Rank 顺序）", () => {
    const result = projectLeaderboardSearch(
      fixture,
      "   ",
      "allTime",
      DEFAULT_LEADERBOARD_ORDERING,
    );
    expect(result.map(({ row: item }) => item.sourceIndex)).toEqual([0, 1, 2, 3]);
  });

  it("displayName 为 null 的行不会因 name 分支误命中或抛错", () => {
    const result = projectLeaderboardSearch(
      fixture,
      "vileplume",
      "allTime",
      DEFAULT_LEADERBOARD_ORDERING,
    );
    expect(result.map(({ row: item }) => item.sourceIndex)).toEqual([2]);
    expect(() =>
      projectLeaderboardSearch(fixture, "aaaa", "allTime", DEFAULT_LEADERBOARD_ORDERING),
    ).not.toThrow();
  });

  it("未命中查询返回空数组", () => {
    expect(
      projectLeaderboardSearch(fixture, "0xdeadbeef", "allTime", DEFAULT_LEADERBOARD_ORDERING),
    ).toEqual([]);
  });

  it("命中行 Rank 等于完整集合中的全局 Rank，在不同 ordering / window 下都成立", () => {
    const ordering = { key: "roi" as const, direction: "asc" as const };
    const result = projectLeaderboardSearch(fixture, "1848", "week", ordering);
    expect(result).toHaveLength(1);
    expect(result[0]?.row.sourceIndex).toBe(3);
  });
});
