import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { LeaderboardRow } from "../domain/LeaderboardRow";
import type { LeaderboardWindow } from "../domain/LeaderboardWindow";
import {
  DEFAULT_LEADERBOARD_ORDERING,
  nextLeaderboardOrdering,
  projectLeaderboardOrdering,
  type LeaderboardSortKey,
} from "./projectLeaderboardOrdering";

interface FinancialValues {
  readonly accountValue: string;
  readonly pnl: string;
  readonly roi: string;
  readonly volume: string;
}

function row(sourceIndex: number, values: FinancialValues): LeaderboardRow {
  const performance = {
    pnl: new BigNumber(values.pnl),
    roi: new BigNumber(values.roi),
    volume: new BigNumber(values.volume),
  };
  return new LeaderboardRow({
    sourceIndex,
    address: `0x${String(sourceIndex).padStart(40, "0")}`,
    displayName: null,
    accountValue: new BigNumber(values.accountValue),
    performances: { day: performance, week: performance, month: performance, allTime: performance },
  });
}

const SORT_CASES = [
  ["accountValue", "accountValue"],
  ["pnl", "pnl"],
  ["roi", "roi"],
  ["volume", "volume"],
] as const satisfies readonly (readonly [LeaderboardSortKey, keyof FinancialValues])[];

describe("projectLeaderboardOrdering", () => {
  it.each(SORT_CASES)("按 %s 的底层 BigNumber 值稳定升降序且不修改 source", (key, field) => {
    const values = ["0", "-1e100", "1e100", "0.000000000000000001", "0"];
    const source = values.map((value, sourceIndex) =>
      row(sourceIndex, {
        accountValue: field === "accountValue" ? value : "0",
        pnl: field === "pnl" ? value : "0",
        roi: field === "roi" ? value : "0",
        volume: field === "volume" ? value : "0",
      }),
    );
    const sourceOrder = source.map(({ sourceIndex }) => sourceIndex);

    const ascending = projectLeaderboardOrdering(source, "allTime", { key, direction: "asc" });
    const descending = projectLeaderboardOrdering(source, "allTime", { key, direction: "desc" });

    expect(ascending.map(({ rank, row: item }) => [rank, item.sourceIndex])).toEqual([
      [5, 1],
      [3, 0],
      [4, 4],
      [2, 3],
      [1, 2],
    ]);
    expect(descending.map(({ rank, row: item }) => [rank, item.sourceIndex])).toEqual([
      [1, 2],
      [2, 3],
      [3, 0],
      [4, 4],
      [5, 1],
    ]);
    expect(source.map(({ sourceIndex }) => sourceIndex)).toEqual(sourceOrder);
    expect(projectLeaderboardOrdering(source, "allTime", { key, direction: "asc" })).toBe(
      ascending,
    );
  });

  it.each(["pnl", "roi", "volume"] as const)(
    "用全部窗口重排 %s 并重算 Rank，Account Value 与窗口无关",
    (key) => {
      const first = row(0, { accountValue: "2", pnl: "0", roi: "0", volume: "0" });
      const second = row(1, { accountValue: "1", pnl: "0", roi: "0", volume: "0" });
      const performance = (value: string) => ({
        pnl: new BigNumber(key === "pnl" ? value : "0"),
        roi: new BigNumber(key === "roi" ? value : "0"),
        volume: new BigNumber(key === "volume" ? value : "0"),
      });
      const windows: readonly LeaderboardWindow[] = ["day", "week", "month", "allTime"];
      const rows = [
        new LeaderboardRow({
          sourceIndex: first.sourceIndex,
          address: first.address,
          displayName: null,
          accountValue: first.accountValue,
          performances: {
            day: performance("1"),
            week: performance("4"),
            month: performance("1"),
            allTime: performance("4"),
          },
        }),
        new LeaderboardRow({
          sourceIndex: second.sourceIndex,
          address: second.address,
          displayName: null,
          accountValue: second.accountValue,
          performances: {
            day: performance("2"),
            week: performance("3"),
            month: performance("2"),
            allTime: performance("3"),
          },
        }),
      ];

      expect(
        windows.map((window) =>
          projectLeaderboardOrdering(rows, window, { key, direction: "desc" }).map(
            ({ row: item }) => item.sourceIndex,
          ),
        ),
      ).toEqual([
        [1, 0],
        [0, 1],
        [1, 0],
        [0, 1],
      ]);
      expect(
        windows.map((window) =>
          projectLeaderboardOrdering(rows, window, {
            key: "accountValue",
            direction: "desc",
          }).map(({ row: item }) => item.sourceIndex),
        ),
      ).toEqual([
        [0, 1],
        [0, 1],
        [0, 1],
        [0, 1],
      ]);
    },
  );

  it("完整集合先生成 Rank，升序分页到第二页不会重新编号", () => {
    const rows = Array.from({ length: 12 }, (_, sourceIndex) =>
      row(sourceIndex, {
        accountValue: String(sourceIndex),
        pnl: "0",
        roi: "0",
        volume: "0",
      }),
    );

    const secondPage = projectLeaderboardOrdering(rows, "allTime", {
      key: "accountValue",
      direction: "asc",
    }).slice(10);

    expect(secondPage.map(({ rank }) => rank)).toEqual([2, 1]);
  });
});

describe("nextLeaderboardOrdering", () => {
  it("默认 PNL 降序；新列首击升序，当前列只在两态间切换", () => {
    expect(DEFAULT_LEADERBOARD_ORDERING).toEqual({ key: "pnl", direction: "desc" });
    const first = nextLeaderboardOrdering(DEFAULT_LEADERBOARD_ORDERING, "accountValue");
    const second = nextLeaderboardOrdering(first, "accountValue");
    const third = nextLeaderboardOrdering(second, "accountValue");

    expect(first).toEqual({ key: "accountValue", direction: "asc" });
    expect(second).toEqual({ key: "accountValue", direction: "desc" });
    expect(third).toEqual({ key: "accountValue", direction: "asc" });
  });
});
