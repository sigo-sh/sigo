import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { LeaderboardRow } from "../domain/LeaderboardRow";
import type { LeaderboardWindow } from "../domain/LeaderboardWindow";
import { projectLeaderboardWindow } from "./projectLeaderboardWindow";

function row(sourceIndex: number): LeaderboardRow {
  const performance = (value: string) => ({
    pnl: new BigNumber(value),
    roi: new BigNumber(value),
    volume: new BigNumber(value),
  });
  return new LeaderboardRow({
    sourceIndex,
    address: `0x${String(sourceIndex).padStart(40, "0")}`,
    displayName: `Trader ${sourceIndex}`,
    accountValue: new BigNumber(`${sourceIndex}.123456789012345678`),
    performances: {
      day: performance(`${sourceIndex}1.123456789012345678`),
      week: performance(`${sourceIndex}2.123456789012345678`),
      month: performance(`${sourceIndex}3.123456789012345678`),
      allTime: performance(`${sourceIndex}4.123456789012345678`),
    },
  });
}

describe("projectLeaderboardWindow", () => {
  it.each([
    ["day", "11.123456789012345678"],
    ["week", "12.123456789012345678"],
    ["month", "13.123456789012345678"],
    ["allTime", "14.123456789012345678"],
  ] satisfies ReadonlyArray<readonly [LeaderboardWindow, string]>)(
    "%s 仅选择对应 BigNumber performance",
    (window, expectedPnl) => {
      const sourceRow = row(1);
      const rankedRows = [{ rank: 7, row: sourceRow }] as const;

      const [projected] = projectLeaderboardWindow(rankedRows, window);

      expect(projected?.rank).toBe(7);
      expect(projected?.row).toBe(sourceRow);
      expect(projected?.row.accountValue.toFixed()).toBe("1.123456789012345678");
      expect(projected?.performance).toBe(sourceRow.performances[window]);
      expect(projected?.performance.pnl.toFixed()).toBe(expectedPnl);
    },
  );

  it("保持当前 Rank、行 identity 与相对顺序", () => {
    const first = row(1);
    const second = row(2);
    const rankedRows = [
      { rank: 9, row: first },
      { rank: 14, row: second },
    ] as const;

    const result = projectLeaderboardWindow(rankedRows, "day");

    expect(result.map(({ rank, row: item }) => [rank, item])).toEqual([
      [9, first],
      [14, second],
    ]);
  });
});
