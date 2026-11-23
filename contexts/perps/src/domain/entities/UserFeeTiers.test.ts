import { describe, expect, it } from "vitest";

import type { FeeScheduleDto, UserFees } from "./AccountDto";
import { projectUserFeeTiers } from "./UserFeeTiers";

// testnet 实测 userFees.feeSchedule（2026-10-12，SIGLA-1158 spike）；档位数故意取 3 档以外的真实 6 档。
const SCHEDULE: FeeScheduleDto = {
  cross: "0.00045",
  add: "0.00015",
  spotCross: "0.0007",
  spotAdd: "0.0004",
  tiers: {
    vip: [
      {
        ntlCutoff: "5000000.0",
        cross: "0.0004",
        add: "0.00012",
        spotCross: "0.0006",
        spotAdd: "0.0003",
      },
      {
        ntlCutoff: "25000000.0",
        cross: "0.00035",
        add: "0.00008",
        spotCross: "0.0005",
        spotAdd: "0.0002",
      },
      {
        ntlCutoff: "100000000.0",
        cross: "0.0003",
        add: "0.00004",
        spotCross: "0.0004",
        spotAdd: "0.0001",
      },
      {
        ntlCutoff: "500000000.0",
        cross: "0.00028",
        add: "0.0",
        spotCross: "0.00035",
        spotAdd: "0.0",
      },
      {
        ntlCutoff: "2000000000.0",
        cross: "0.00026",
        add: "0.0",
        spotCross: "0.0003",
        spotAdd: "0.0",
      },
      {
        ntlCutoff: "7000000000.0",
        cross: "0.00024",
        add: "0.0",
        spotCross: "0.00025",
        spotAdd: "0.0",
      },
    ],
    mm: [
      { makerFractionCutoff: "0.005", add: "-0.00001" },
      { makerFractionCutoff: "0.015", add: "-0.00002" },
      { makerFractionCutoff: "0.03", add: "-0.00003" },
    ],
  },
  referralDiscount: "0.04",
  stakingDiscountTiers: [
    { bpsOfMaxSupply: "0.0", discount: "0.0" },
    { bpsOfMaxSupply: "0.0001", discount: "0.05" },
    { bpsOfMaxSupply: "0.001", discount: "0.1" },
  ],
};

const NOW = new Date("2026-10-12T00:30:00.000Z");

/** 单日行：volume = userCross + userAdd；14 天内其余日补 0。 */
function userFeesWith(weighted: string, extra: Partial<UserFees> = {}): Partial<UserFees> {
  return {
    dailyUserVlm: [
      { date: "2026-10-11", exchange: "1000000", userCross: weighted, userAdd: "0" },
      // 今天未结束的行必须被排除
      { date: "2026-10-12", exchange: "1000000", userCross: "999999999999", userAdd: "0" },
    ],
    feeSchedule: SCHEDULE,
    ...extra,
  };
}

describe("projectUserFeeTiers", () => {
  it("档位行全部来自响应：Tier 0 + 6 档 vip + 3 档 rebate，Tier 0 上沿 = 首个 cutoff", () => {
    const tiers = projectUserFeeTiers(userFeesWith("0"), NOW);

    expect(tiers?.rows.map((row) => row.tier)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(tiers?.rows[0]?.volumeUpToUsdc?.toFixed()).toBe("5000000");
    expect(tiers?.rows[5]?.volumeAboveUsdc.toFixed()).toBe("2000000000");
    expect(tiers?.rows[5]?.volumeUpToUsdc?.toFixed()).toBe("7000000000");
    expect(tiers?.rows[6]?.volumeAboveUsdc.toFixed()).toBe("7000000000");
    expect(tiers?.rows[6]?.volumeUpToUsdc).toBeUndefined();
    expect(tiers?.rebateRows).toHaveLength(3);
  });

  it("Tier 0：零量时当前档 0、下一档差额 = 首个 cutoff、进度 0", () => {
    const tiers = projectUserFeeTiers(userFeesWith("0"), NOW);

    expect(tiers?.currentTier).toBe(0);
    expect(tiers?.rows.filter((row) => row.isCurrent).map((row) => row.tier)).toEqual([0]);
    expect(tiers?.nextTier?.tier).toBe(1);
    expect(tiers?.nextTier?.remainingUsdc.toFixed()).toBe("5000000");
    expect(tiers?.nextTier?.progress.toFixed()).toBe("0");
    expect(tiers?.listRates?.perps).toEqual({ takerRate: "0.00045", makerRate: "0.00015" });
  });

  it("恰好等于 cutoff 仍在 Tier 0（差额 0）；超过一点才升 Tier 1", () => {
    const equal = projectUserFeeTiers(userFeesWith("5000000"), NOW);
    expect(equal?.currentTier).toBe(0);
    expect(equal?.nextTier?.remainingUsdc.toFixed()).toBe("0");
    expect(equal?.nextTier?.progress.toFixed()).toBe("1");

    const above = projectUserFeeTiers(userFeesWith("5000000.01"), NOW);
    expect(above?.currentTier).toBe(1);
    expect(above?.nextTier?.tier).toBe(2);
    expect(above?.listRates?.spot).toEqual({ takerRate: "0.0006", makerRate: "0.0003" });
  });

  it("最高档：无下一档", () => {
    const tiers = projectUserFeeTiers(userFeesWith("7000000001"), NOW);

    expect(tiers?.currentTier).toBe(6);
    expect(tiers?.nextTier).toBeUndefined();
  });

  it("staking 折扣叠进档位表费率、不叠进牌价；referral 单独给出", () => {
    const tiers = projectUserFeeTiers(
      userFeesWith("0", {
        activeStakingDiscount: { bpsOfMaxSupply: "0.001", discount: "0.1" },
        activeReferralDiscount: "0.04",
      }),
      NOW,
    );

    expect(tiers?.stakingDiscount?.discount.toFixed()).toBe("0.1");
    expect(tiers?.referralDiscount?.toFixed()).toBe("0.04");
    expect(tiers?.rows[0]?.perps).toEqual({ takerRate: "0.000405", makerRate: "0.000135" });
    expect(tiers?.listRates?.perps.takerRate).toBe("0.00045");
  });

  it("响应没带折扣字段 = 缺席，不臆造 0", () => {
    const tiers = projectUserFeeTiers(userFeesWith("0"), NOW);

    expect(tiers?.stakingDiscount).toBeUndefined();
    expect(tiers?.referralDiscount).toBeUndefined();
  });

  it("feeSchedule 缺失（旧 fixture）返回 undefined，不抛错", () => {
    expect(projectUserFeeTiers(undefined, NOW)).toBeUndefined();
    expect(projectUserFeeTiers({ dailyUserVlm: [] }, NOW)).toBeUndefined();
  });

  it("dailyUserVlm 缺失：仍出档位表，当前档 / 升档 / 牌价缺席", () => {
    const tiers = projectUserFeeTiers({ feeSchedule: SCHEDULE }, NOW);

    expect(tiers?.rows).toHaveLength(7);
    expect(tiers?.rows.some((row) => row.isCurrent)).toBe(false);
    expect(tiers?.currentTier).toBeUndefined();
    expect(tiers?.nextTier).toBeUndefined();
    expect(tiers?.listRates).toBeUndefined();
  });

  it("空 vip / mm 档位（e2e mock 形状）：只有 Tier 0，不抛错", () => {
    const tiers = projectUserFeeTiers(
      userFeesWith("123", {
        feeSchedule: { ...SCHEDULE, tiers: { vip: [], mm: [] }, stakingDiscountTiers: [] },
      }),
      NOW,
    );

    expect(tiers?.rows.map((row) => row.tier)).toEqual([0]);
    expect(tiers?.currentTier).toBe(0);
    expect(tiers?.nextTier).toBeUndefined();
    expect(tiers?.rebateRows).toEqual([]);
  });
});
