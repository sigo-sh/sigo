import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  buildMarginTiers,
  calcMaintenanceDeduction,
  calcMaintenanceMargin,
  calcMaintenanceMarginRate,
  calcMarginRatio,
  resolveMarginTier,
  type HlMarginTables,
  type MarginTier,
} from "./MMRCalculator";

// HL doc 文档：BTC mainnet margin tier
const BTC_TIERS: ReadonlyArray<MarginTier> = [
  { lowerBound: new BigNumber(0), maxLeverage: 40 },
  { lowerBound: new BigNumber(150_000_000), maxLeverage: 20 },
];

const SINGLE_TIER_25X: ReadonlyArray<MarginTier> = [
  { lowerBound: new BigNumber(0), maxLeverage: 25 },
];

describe("MMRCalculator — calcMaintenanceMarginRate", () => {
  it("HL doc fixture：20x → MMR = 2.5%", () => {
    expect(calcMaintenanceMarginRate(20).toFixed()).toBe("0.025");
  });

  it("BTC 40x → MMR = 1.25%", () => {
    expect(calcMaintenanceMarginRate(40).toFixed()).toBe("0.0125");
  });

  it("3x → MMR ≈ 16.7%", () => {
    expect(calcMaintenanceMarginRate(3).decimalPlaces(6).toFixed()).toBe("0.166667");
  });

  it("leverage ≤ 0 → 0", () => {
    expect(calcMaintenanceMarginRate(0).toFixed()).toBe("0");
    expect(calcMaintenanceMarginRate(-5).toFixed()).toBe("0");
  });
});

describe("MMRCalculator — resolveMarginTier", () => {
  it("BTC tier 0：0 ≤ notional < 150M → index 0", () => {
    expect(resolveMarginTier({ notional: "0", tiers: BTC_TIERS }).index).toBe(0);
    expect(resolveMarginTier({ notional: "100000000", tiers: BTC_TIERS }).index).toBe(0);
    expect(resolveMarginTier({ notional: "149999999", tiers: BTC_TIERS }).index).toBe(0);
  });

  it("BTC tier 1：notional ≥ 150M → index 1", () => {
    expect(resolveMarginTier({ notional: "150000000", tiers: BTC_TIERS }).index).toBe(1);
    expect(resolveMarginTier({ notional: "1000000000", tiers: BTC_TIERS }).index).toBe(1);
  });

  it("空 tier 数组抛错", () => {
    expect(() => resolveMarginTier({ notional: "100", tiers: [] })).toThrow();
  });
});

describe("MMRCalculator — calcMaintenanceDeduction", () => {
  it("tier 0 → deduction = 0", () => {
    expect(calcMaintenanceDeduction({ tierIndex: 0, tiers: BTC_TIERS }).toFixed()).toBe("0");
  });

  it("BTC tier 1 → 150M × (0.025 - 0.0125) = 1,875,000", () => {
    expect(calcMaintenanceDeduction({ tierIndex: 1, tiers: BTC_TIERS }).toFixed()).toBe("1875000");
  });
});

describe("MMRCalculator — calcMaintenanceMargin（HL doc fixtures）", () => {
  it("BTC 100M 仓位（tier 0）→ mm = 100M × 1.25% - 0 = 1.25M", () => {
    expect(calcMaintenanceMargin({ notional: "100000000", tiers: BTC_TIERS }).toFixed()).toBe(
      "1250000",
    );
  });

  it("BTC 200M 仓位（tier 1）→ mm = 200M × 2.5% - 1.875M = 3.125M", () => {
    expect(calcMaintenanceMargin({ notional: "200000000", tiers: BTC_TIERS }).toFixed()).toBe(
      "3125000",
    );
  });

  it("tier 边界连续：150M-ε → 1.875M；150M → 1.875M（左右连续）", () => {
    // 150M - 1 ∈ tier 0 → 149999999 × 0.0125 = 1874999.9875
    const lo = calcMaintenanceMargin({ notional: "149999999", tiers: BTC_TIERS });
    expect(lo.toFixed()).toBe("1874999.9875");
    // 150M ∈ tier 1 → 150M × 0.025 - 1.875M = 1.875M
    const hi = calcMaintenanceMargin({ notional: "150000000", tiers: BTC_TIERS });
    expect(hi.toFixed()).toBe("1875000");
  });

  it("单 tier 退化：25x 50000 notional → 50000 × 2% = 1000", () => {
    // MMR(25) = 1/50 = 0.02
    expect(calcMaintenanceMargin({ notional: "50000", tiers: SINGLE_TIER_25X }).toFixed()).toBe(
      "1000",
    );
  });

  it("notional 0 → 0", () => {
    expect(calcMaintenanceMargin({ notional: "0", tiers: BTC_TIERS }).toFixed()).toBe("0");
  });
});

describe("MMRCalculator — calcMarginRatio", () => {
  it("accountValue / maintenanceMargin", () => {
    expect(calcMarginRatio({ accountValue: "1000", maintenanceMargin: "100" }).toFixed()).toBe(
      "10",
    );
  });

  it("mm = 0 守卫 → 0（不抛 NaN）", () => {
    expect(calcMarginRatio({ accountValue: "1000", maintenanceMargin: "0" }).toFixed()).toBe("0");
  });

  it("空串 / NaN 输入 → 安全 0", () => {
    expect(calcMarginRatio({ accountValue: "", maintenanceMargin: "" }).toFixed()).toBe("0");
    expect(calcMarginRatio({ accountValue: "abc", maintenanceMargin: "100" }).toFixed()).toBe("0");
  });
});

// HL testnet `meta.marginTables` 真实快照裁剪（2026-08-17 抓）：`[id, table]` 元组列表，id 从 50 起。
const META_MARGIN_TABLES: HlMarginTables = [
  [50, { marginTiers: [{ lowerBound: "0.0", maxLeverage: 50 }] }],
  [
    51,
    {
      marginTiers: [
        { lowerBound: "0.0", maxLeverage: 50 },
        { lowerBound: "10000.0", maxLeverage: 20 },
        { lowerBound: "100000.0", maxLeverage: 5 },
      ],
    },
  ],
  [
    52,
    {
      marginTiers: [
        { lowerBound: "0.0", maxLeverage: 10 },
        { lowerBound: "20000.0", maxLeverage: 5 },
        { lowerBound: "100000.0", maxLeverage: 3 },
      ],
    },
  ],
  [
    53,
    {
      marginTiers: [
        { lowerBound: "0.0", maxLeverage: 25 },
        { lowerBound: "20000.0", maxLeverage: 10 },
        { lowerBound: "50000.0", maxLeverage: 5 },
      ],
    },
  ],
  [
    54,
    {
      marginTiers: [
        { lowerBound: "0.0", maxLeverage: 40 },
        { lowerBound: "10000.0", maxLeverage: 25 },
        { lowerBound: "50000.0", maxLeverage: 10 },
      ],
    },
  ],
];

describe("MMRCalculator — buildMarginTiers", () => {
  it("marginTableId ≤ 50：退化单档且 **id 本身就是 maxLeverage**（不查表）", () => {
    // 官方分支：`{ marginTiers: [{ lowerBound: 0, maxLeverage: marginTableId }] }`
    const tiers = buildMarginTiers({ marginTableId: 10, marginTables: META_MARGIN_TABLES });
    expect(tiers).toEqual([{ lowerBound: new BigNumber(0), maxLeverage: 10 }]);
  });

  it("marginTableId = 50 也走退化分支（50x 单档），不取 marginTables 里 id=50 那行", () => {
    const tiers = buildMarginTiers({ marginTableId: 50, marginTables: [] });
    expect(tiers).toEqual([{ lowerBound: new BigNumber(0), maxLeverage: 50 }]);
  });

  it("marginTableId > 50：按 id 查表（= 官方 `marginTables[id − 50]` 偏移）", () => {
    // id 54 是列表第 5 项（下标 4 = 54 − 50）；取错偏移会拿到 51/53 那张表
    const tiers = buildMarginTiers({ marginTableId: 54, marginTables: META_MARGIN_TABLES });
    expect(tiers).toEqual([
      { lowerBound: new BigNumber(0), maxLeverage: 40 },
      { lowerBound: new BigNumber(10000), maxLeverage: 25 },
      { lowerBound: new BigNumber(50000), maxLeverage: 10 },
    ]);
    // 偏移哨兵：下标当 id 用（marginTables[54]）越界、id 当下标用（marginTables[4] → id 54）恰好同解，
    // 故再钉一条低位 id：id 51 必须是「test 50x」那张，不是列表首项 id 50。
    expect(buildMarginTiers({ marginTableId: 51, marginTables: META_MARGIN_TABLES })).toEqual([
      { lowerBound: new BigNumber(0), maxLeverage: 50 },
      { lowerBound: new BigNumber(10000), maxLeverage: 20 },
      { lowerBound: new BigNumber(100000), maxLeverage: 5 },
    ]);
  });

  it("表缺失 / 空档 → undefined（caller 决定过渡态）", () => {
    expect(
      buildMarginTiers({ marginTableId: 99, marginTables: META_MARGIN_TABLES }),
    ).toBeUndefined();
    expect(
      buildMarginTiers({ marginTableId: 60, marginTables: [[60, { marginTiers: [] }]] }),
    ).toBeUndefined();
  });

  it("解析结果直接喂 calcMaintenanceMargin：testnet BTC 60k → 1425（三档递推）", () => {
    const tiers = buildMarginTiers({ marginTableId: 54, marginTables: META_MARGIN_TABLES });
    expect(tiers).toBeDefined();
    // 60000 × 1/20 − (10000×(1/50−1/80) + 50000×(1/20−1/50)) = 3000 − 1575 = 1425
    expect(calcMaintenanceMargin({ notional: "60000", tiers: tiers ?? [] }).toFixed()).toBe("1425");
  });
});
