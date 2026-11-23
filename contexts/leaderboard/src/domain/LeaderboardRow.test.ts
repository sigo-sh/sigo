import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { LeaderboardRow, type LeaderboardPerformance } from "./LeaderboardRow";

const ADDRESS = asAddress("0xc64cc00b46101bd40aa1c3121195e85c0b0918d8");
const PERFORMANCE: LeaderboardPerformance = {
  pnl: new BigNumber(0),
  roi: new BigNumber(0),
  volume: new BigNumber(0),
};

function row(displayName: string | null): LeaderboardRow {
  return new LeaderboardRow({
    sourceIndex: 0,
    address: ADDRESS,
    displayName,
    accountValue: new BigNumber(0),
    performances: {
      day: PERFORMANCE,
      week: PERFORMANCE,
      month: PERFORMANCE,
      allTime: PERFORMANCE,
    },
  });
}

describe("LeaderboardRow", () => {
  it.each([
    ["  Lao Gan Ma  ", "Lao Gan Ma", "Lao Gan Ma"],
    ["", null, "0xc64c...18d8"],
    ["   ", null, "0xc64c...18d8"],
    [null, null, "0xc64c...18d8"],
  ])("在构造边界归一化 displayName", (displayName, expectedName, expectedLabel) => {
    const result = row(displayName);

    expect(result.displayName).toBe(expectedName);
    expect(result.traderLabel).toBe(expectedLabel);
    expect(result.address).toBe(ADDRESS);
  });
});
