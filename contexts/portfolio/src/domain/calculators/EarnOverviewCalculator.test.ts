import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { calculateEarnOverview } from "./EarnOverviewCalculator";

const bn = (value: string) => new BigNumber(value);

const EARNED_UNKNOWN = {
  vaultsAllTimePnlUsd: undefined,
  stakingRewardsHype: undefined,
  lendEarnedUsd: undefined,
} as const;

describe("calculateEarnOverview", () => {
  it("三块加总：vault 权益求和、HYPE 按估值价折 USD、Lend 取已供给", () => {
    const overview = calculateEarnOverview({
      vaultEquitiesUsd: ["1000.5", "2000.25"],
      stakingHype: bn("10.5"),
      hypeUsd: bn("20"),
      lendSuppliedUsd: bn("620.15"),
      ...EARNED_UNKNOWN,
    });
    expect(overview.vaults?.toFixed()).toBe("3000.75");
    expect(overview.staking?.toFixed()).toBe("210");
    expect(overview.lend?.toFixed()).toBe("620.15");
    expect(overview.total?.toFixed()).toBe("3830.9");
  });

  it("无 vault 权益是 0 不是未知", () => {
    const overview = calculateEarnOverview({
      vaultEquitiesUsd: [],
      stakingHype: bn("0"),
      hypeUsd: undefined,
      lendSuppliedUsd: bn("0"),
      ...EARNED_UNKNOWN,
    });
    expect(overview.vaults?.toFixed()).toBe("0");
    expect(overview.staking?.toFixed()).toBe("0");
    expect(overview.total?.toFixed()).toBe("0");
  });

  it("有质押但缺 HYPE 价：Staking 与合计未知，其余照常", () => {
    const overview = calculateEarnOverview({
      vaultEquitiesUsd: ["100"],
      stakingHype: bn("5"),
      hypeUsd: undefined,
      lendSuppliedUsd: bn("50"),
      ...EARNED_UNKNOWN,
    });
    expect(overview.staking).toBeUndefined();
    expect(overview.total).toBeUndefined();
    expect(overview.vaults?.toFixed()).toBe("100");
    expect(overview.lend?.toFixed()).toBe("50");
  });

  it("任一块读未到 ⇒ 合计未知", () => {
    expect(
      calculateEarnOverview({
        vaultEquitiesUsd: undefined,
        stakingHype: bn("0"),
        hypeUsd: bn("20"),
        lendSuppliedUsd: bn("1"),
        ...EARNED_UNKNOWN,
      }).total,
    ).toBeUndefined();
    expect(
      calculateEarnOverview({
        vaultEquitiesUsd: [],
        stakingHype: bn("0"),
        hypeUsd: bn("20"),
        lendSuppliedUsd: undefined,
        ...EARNED_UNKNOWN,
      }).total,
    ).toBeUndefined();
  });
});

describe("calculateEarnOverview · earned", () => {
  const base = {
    vaultEquitiesUsd: [],
    stakingHype: bn("0"),
    hypeUsd: bn("20"),
    lendSuppliedUsd: bn("0"),
  };

  it("三块带符号加总：vault PnL + HYPE 奖励×现价 + lend 利息", () => {
    const { earned } = calculateEarnOverview({
      ...base,
      vaultsAllTimePnlUsd: bn("-30.5"),
      stakingRewardsHype: bn("2.5"),
      lendEarnedUsd: bn("12.75"),
    });
    expect(earned?.toFixed()).toBe("32.25");
  });

  it("可为负", () => {
    const { earned } = calculateEarnOverview({
      ...base,
      vaultsAllTimePnlUsd: bn("-100"),
      stakingRewardsHype: bn("1"),
      lendEarnedUsd: bn("5"),
    });
    expect(earned?.toFixed()).toBe("-75");
  });

  it("奖励为 0 不需要 HYPE 价", () => {
    const { earned } = calculateEarnOverview({
      ...base,
      hypeUsd: undefined,
      vaultsAllTimePnlUsd: bn("1"),
      stakingRewardsHype: bn("0"),
      lendEarnedUsd: bn("2"),
    });
    expect(earned?.toFixed()).toBe("3");
  });

  it("有奖励但缺 HYPE 价 ⇒ 未知", () => {
    const { earned } = calculateEarnOverview({
      ...base,
      hypeUsd: undefined,
      vaultsAllTimePnlUsd: bn("1"),
      stakingRewardsHype: bn("1"),
      lendEarnedUsd: bn("2"),
    });
    expect(earned).toBeUndefined();
  });

  it.each([
    [
      "vault",
      { vaultsAllTimePnlUsd: undefined, stakingRewardsHype: bn("0"), lendEarnedUsd: bn("0") },
    ],
    [
      "staking",
      { vaultsAllTimePnlUsd: bn("0"), stakingRewardsHype: undefined, lendEarnedUsd: bn("0") },
    ],
    [
      "lend",
      { vaultsAllTimePnlUsd: bn("0"), stakingRewardsHype: bn("0"), lendEarnedUsd: undefined },
    ],
  ])("%s 块未知 ⇒ earned 未知", (_name, parts) => {
    expect(calculateEarnOverview({ ...base, ...parts }).earned).toBeUndefined();
  });
});
