import { describe, expect, it } from "vitest";

import type { VaultDetail, VaultFollowerState, VaultPortfolioSnapshot } from "../Vault";
import { projectVaultPerformance, projectVaultPersonalPerformance } from "./vaultPerformance";

const snapshot: VaultPortfolioSnapshot = {
  range: "month",
  accountValueHistory: [
    { timestamp: 99, value: "10" },
    { timestamp: 1, value: "100" },
    { timestamp: 3, value: "80" },
  ],
  pnlHistory: [
    { timestamp: 1, value: "100" },
    { timestamp: 2, value: "10" },
    { timestamp: 3, value: "0" },
  ],
  volumeUsd: "123.45",
};
const follower: VaultFollowerState = {
  user: "user",
  vaultEquityUsd: "12",
  pnlUsd: "0.1",
  allTimePnlUsd: "0.3",
  daysFollowing: 1,
  vaultEntryTime: 2,
  lockupUntil: 3,
};
const detail: Pick<VaultDetail, "portfolio" | "followerState"> = {
  portfolio: [snapshot],
  followerState: follower,
};

describe("Vault Performance 读投影", () => {
  it("只认当前档，PNL为末减首、回撤用同档原索引", () => {
    expect(projectVaultPerformance(detail, "month")).toEqual({
      pnlUsd: "-100",
      maxDrawdownPct: "1000",
      volumeUsd: "123.45",
    });
    expect(projectVaultPerformance(detail, "day")).toEqual({
      pnlUsd: null,
      maxDrawdownPct: null,
      volumeUsd: null,
    });
  });
  it("空history保持未知，不伪造零；真实平线回撤为零", () => {
    expect(
      projectVaultPerformance(
        { portfolio: [{ ...snapshot, pnlHistory: [], accountValueHistory: [] }] },
        "month",
      ).maxDrawdownPct,
    ).toBeNull();
    expect(
      projectVaultPerformance(
        { portfolio: [{ ...snapshot, pnlHistory: [{ timestamp: 1, value: "0" }] }] },
        "month",
      ).maxDrawdownPct,
    ).toBe("0");
  });
  it("PnL十进制差全程BN，不引入0.3-0.1浮点尾数", () => {
    const pnlHistory = [
      { timestamp: 1, value: "0.1" },
      { timestamp: 2, value: "0.3" },
    ];
    expect(
      projectVaultPerformance({ portfolio: [{ ...snapshot, pnlHistory }] }, "month").pnlUsd,
    ).toBe("0.2");
  });
});
describe("Your Performance 读投影", () => {
  it("按当前vault档及入场时间算回撤，不用个人重建曲线", () => {
    expect(projectVaultPersonalPerformance(detail, "month")).toEqual({
      allTimePnlUsd: "0.3",
      unrealizedPnlUsd: "0.1",
      maxDrawdownPct: "10",
    });
    expect(projectVaultPersonalPerformance(detail, "day")?.maxDrawdownPct).toBeNull();
  });
  it("没有follower不产生个人值；无入场时按官方完整档", () => {
    expect(projectVaultPersonalPerformance({ ...detail, followerState: null }, "month")).toBeNull();
    expect(
      projectVaultPersonalPerformance(
        { ...detail, followerState: { ...follower, vaultEntryTime: 0 } },
        "month",
      )?.maxDrawdownPct,
    ).toBe("1000");
  });
});
