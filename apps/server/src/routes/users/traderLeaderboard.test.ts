import { describe, expect, it, vi } from "vitest";

import { parseLeaderboardStats, type LeaderboardRow } from "@sigla/leaderboard/server";

import { createTraderLeaderboardCache } from "./traderLeaderboard";

function row(address: string): LeaderboardRow {
  const windows = ["day", "week", "month", "allTime"].map((window) => [
    window,
    { pnl: "1", roi: "0.1", vlm: "1" },
  ]);
  return parseLeaderboardStats({
    leaderboardRows: [
      {
        ethAddress: address,
        displayName: "trader",
        accountValue: "1",
        windowPerformances: windows,
      },
    ],
  })[0]!;
}

describe("createTraderLeaderboardCache", () => {
  it("同一网络在 TTL 内只读一次，过期后重读", async () => {
    const load = vi.fn(async () => [row("0x" + "ab".repeat(20))]);
    const cache = createTraderLeaderboardCache(load, 1_000);
    expect(await cache.read("testnet", 0)).toHaveLength(1);
    expect(await cache.read("testnet", 999)).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(1);
    expect(await cache.read("testnet", 1_000)).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("网络各自一份缓存", async () => {
    const load = vi.fn(async (_network: "mainnet" | "testnet") => [row("0x" + "ab".repeat(20))]);
    const cache = createTraderLeaderboardCache(load, 1_000);
    await cache.read("testnet", 0);
    await cache.read("mainnet", 0);
    expect(load.mock.calls.map(([network]) => network)).toEqual(["testnet", "mainnet"]);
  });

  it("读失败返回 null 且不缓存失败结果", async () => {
    const load = vi
      .fn<() => Promise<readonly LeaderboardRow[]>>()
      .mockRejectedValueOnce(new Error("upstream"))
      .mockResolvedValueOnce([row("0x" + "ab".repeat(20))]);
    const cache = createTraderLeaderboardCache(load, 1_000);
    expect(await cache.read("testnet", 0)).toBeNull();
    expect(await cache.read("testnet", 0)).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
