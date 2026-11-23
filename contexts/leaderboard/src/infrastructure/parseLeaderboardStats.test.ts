import { describe, expect, it } from "vitest";

import { parseLeaderboardStats } from "./parseLeaderboardStats";

const ADDRESS = "0xc64cc00b46101bd40aa1c3121195e85c0b0918d8";
const WINDOWS = [
  ["day", { pnl: "1", roi: "0.1", vlm: "10" }],
  ["week", { pnl: "2", roi: "0.2", vlm: "20" }],
  ["month", { pnl: "3", roi: "0.3", vlm: "30" }],
  ["allTime", { pnl: "4", roi: "0.4", vlm: "40" }],
] as const;

function payload(overrides: Record<string, unknown> = {}) {
  return {
    leaderboardRows: [
      {
        ethAddress: ADDRESS,
        accountValue: "27388370.3797090016",
        windowPerformances: WINDOWS,
        prize: 0,
        displayName: null,
        ...overrides,
      },
    ],
  };
}

describe("parseLeaderboardStats", () => {
  it("把完整 wire row 原子归一化为 BigNumber-safe published row", () => {
    const [row] = parseLeaderboardStats(payload());

    expect(row?.address).toBe(ADDRESS);
    expect(row?.traderLabel).toBe("0xc64c...18d8");
    expect(row?.sourceIndex).toBe(0);
    expect(row?.accountValue.toFixed()).toBe("27388370.3797090016");
    expect(row?.performances.allTime.volume.toFixed()).toBe("40");
  });

  it.each([
    ["非空昵称", "  Lao Gan Ma  ", "Lao Gan Ma", "Lao Gan Ma"],
    ["null", null, null, "0xc64c...18d8"],
    ["缺失", undefined, null, "0xc64c...18d8"],
    ["空串", "", null, "0xc64c...18d8"],
    ["仅空白", "   ", null, "0xc64c...18d8"],
  ])("%s displayName 归一化后生成 Trader 标签", (_name, displayName, expectedName, label) => {
    const wire = payload({ displayName });
    const [row] = parseLeaderboardStats(wire);

    expect(row?.displayName).toBe(expectedName);
    expect(row?.traderLabel).toBe(label);
    expect(row?.address).toBe(ADDRESS);
  });

  it.each([
    ["错误顶层", []],
    ["非法地址", payload({ ethAddress: "0x123" })],
    ["不可解析金融值", payload({ accountValue: "abc" })],
    ["NaN", payload({ accountValue: "NaN" })],
    ["Infinity", payload({ accountValue: "Infinity" })],
    ["缺失 window", payload({ windowPerformances: WINDOWS.slice(0, 3) })],
    ["重复 window", payload({ windowPerformances: [...WINDOWS.slice(0, 3), WINDOWS[0]] })],
    [
      "未知 window",
      payload({ windowPerformances: [...WINDOWS.slice(0, 3), ["year", WINDOWS[3][1]]] }),
    ],
  ])("拒绝%s且不返回部分 rows", (_name, wire) => {
    expect(() => parseLeaderboardStats(wire)).toThrow("Invalid leaderboard stats response");
  });
});
