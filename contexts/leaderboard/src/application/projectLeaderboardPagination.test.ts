import { describe, expect, it } from "vitest";

import {
  DEFAULT_LEADERBOARD_PAGE_SIZE,
  isLeaderboardPageSize,
  LEADERBOARD_PAGE_SIZES,
  projectLeaderboardPagination,
} from "./projectLeaderboardPagination";

describe("projectLeaderboardPagination projection", () => {
  it("空集合投影为 1-0 of 0 且双向不可翻页", () => {
    const page = projectLeaderboardPagination([], 0, 10);

    expect(page).toEqual({
      items: [],
      pageIndex: 0,
      pageSize: 10,
      pageCount: 1,
      total: 0,
      from: 1,
      to: 0,
      canPrevious: false,
      canNext: false,
    });
  });

  it("size 25 的第二页保留原集合第 26-50 项与全局编号", () => {
    const rankedItems = Array.from({ length: 53 }, (_, index) => ({ rank: index + 1 }));

    const page = projectLeaderboardPagination(rankedItems, 1, 25);

    expect(page.items.map(({ rank }) => rank)).toEqual(
      Array.from({ length: 25 }, (_, index) => index + 26),
    );
    expect(page).toMatchObject({
      pageIndex: 1,
      pageSize: 25,
      pageCount: 3,
      total: 53,
      from: 26,
      to: 50,
      canPrevious: true,
      canNext: true,
    });
  });

  it("非整除末页只返回余数并禁用 Next", () => {
    const page = projectLeaderboardPagination(
      Array.from({ length: 53 }, (_, index) => index),
      2,
      25,
    );

    expect(page.items).toEqual([50, 51, 52]);
    expect(page).toMatchObject({
      pageIndex: 2,
      pageCount: 3,
      from: 51,
      to: 53,
      canPrevious: true,
      canNext: false,
    });
  });

  it.each([
    [4, 5, 4],
    [5, 5, 5],
  ] as const)("total=%i、size=%i 时停留首页且范围为 1-%i", (total, pageSize, to) => {
    const page = projectLeaderboardPagination(Array.from({ length: total }), 0, pageSize);

    expect(page).toMatchObject({
      pageIndex: 0,
      pageCount: 1,
      from: 1,
      to,
      canPrevious: false,
      canNext: false,
    });
  });

  it("集合动态变小时把越界页夹到仍有效的末页", () => {
    const page = projectLeaderboardPagination(
      Array.from({ length: 12 }, (_, index) => index),
      5,
      10,
    );

    expect(page.items).toEqual([10, 11]);
    expect(page).toMatchObject({
      pageIndex: 1,
      pageCount: 2,
      from: 11,
      to: 12,
      canPrevious: true,
      canNext: false,
    });
  });

  it("page-size contract 只接受 5/10/25/50 且默认 10", () => {
    expect(LEADERBOARD_PAGE_SIZES).toEqual([5, 10, 25, 50]);
    expect(DEFAULT_LEADERBOARD_PAGE_SIZE).toBe(10);
    expect(LEADERBOARD_PAGE_SIZES.every(isLeaderboardPageSize)).toBe(true);
    expect(isLeaderboardPageSize(20)).toBe(false);
  });
});
