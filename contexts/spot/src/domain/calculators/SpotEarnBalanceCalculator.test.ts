import { describe, expect, it } from "vitest";

import {
  calculateSpotEarnBalanceUsdc,
  calculateSpotEarnSummary,
} from "./SpotEarnBalanceCalculator";

describe("calculateSpotEarnBalanceUsdc", () => {
  it("用 token ID 关联 reserve，并全程 BigNumber 汇总多 token supply", () => {
    const balance = calculateSpotEarnBalanceUsdc(
      {
        supplies: [
          { token: 0, supplyValue: "10.00569891" },
          { token: 150, supplyValue: "0.1" },
        ],
      },
      [
        { token: 150, oraclePx: "2311" },
        { token: 0, oraclePx: "1" },
      ],
    );

    expect(balance?.toFixed()).toBe("241.10569891");
    expect(balance?.toFixed()).not.toBe("241.10569891000002");
  });

  it("只有 USDC supply 时保留原始 Earn 真值", () => {
    const balance = calculateSpotEarnBalanceUsdc(
      { supplies: [{ token: 0, supplyValue: "10.00569891" }] },
      [{ token: 0, oraclePx: "1" }],
    );

    expect(balance?.toFixed()).toBe("10.00569891");
  });

  it("空 supply 或全部 supply 为零时发布合法零值", () => {
    expect(calculateSpotEarnBalanceUsdc({ supplies: [] }, [])?.toFixed()).toBe("0");
    expect(
      calculateSpotEarnBalanceUsdc({ supplies: [{ token: 150, supplyValue: "0" }] }, [])?.toFixed(),
    ).toBe("0");
  });

  it("非零 supply 缺 reserve 或 oraclePx 无效时保持 unknown", () => {
    expect(
      calculateSpotEarnBalanceUsdc({ supplies: [{ token: 150, supplyValue: "1" }] }, []),
    ).toBeUndefined();
    expect(
      calculateSpotEarnBalanceUsdc({ supplies: [{ token: 150, supplyValue: "1" }] }, [
        { token: 150, oraclePx: "not-a-number" },
      ]),
    ).toBeUndefined();
  });

  it("supply.value 无效时保持 unknown，不把错误金融输入降级为零", () => {
    expect(
      calculateSpotEarnBalanceUsdc({ supplies: [{ token: 0, supplyValue: "not-a-number" }] }, [
        { token: 0, oraclePx: "1" },
      ]),
    ).toBeUndefined();
  });
});

describe("calculateSpotEarnSummary", () => {
  it("按 token ID 用 BigNumber 分别汇总多 token supplied 与 borrowed", () => {
    const summary = calculateSpotEarnSummary(
      {
        supplies: [
          { token: 0, supplyValue: "10.00570775" },
          { token: 150, supplyValue: "0.1" },
        ],
        borrows: [
          { token: 0, value: "2" },
          { token: 150, value: "0.5" },
        ],
        healthFactor: "0.98765",
      },
      [
        { token: 150, oraclePx: "2311" },
        { token: 0, oraclePx: "1" },
      ],
    );

    expect(summary.totalSuppliedUsdc?.toFixed()).toBe("241.10570775");
    expect(summary.totalBorrowedUsdc?.toFixed()).toBe("1157.5");
    expect(summary.healthFactorPercent?.toFixed()).toBe("98.765");
    expect(summary.totalSuppliedUsdc?.toFixed()).not.toBe("241.10570775000002");
  });

  it("空响应与全零响应发布已知零，但零借款的 health factor 保持不适用", () => {
    const empty = calculateSpotEarnSummary({ supplies: [], borrows: [], healthFactor: null }, []);
    const zero = calculateSpotEarnSummary(
      {
        supplies: [{ token: 0, supplyValue: "0" }],
        borrows: [{ token: 0, value: "0" }],
        healthFactor: "0",
      },
      [],
    );

    expect(empty.totalSuppliedUsdc?.toFixed()).toBe("0");
    expect(empty.totalBorrowedUsdc?.toFixed()).toBe("0");
    expect(empty.healthFactorPercent).toBeUndefined();
    expect(zero.totalSuppliedUsdc?.toFixed()).toBe("0");
    expect(zero.totalBorrowedUsdc?.toFixed()).toBe("0");
    expect(zero.healthFactorPercent).toBeUndefined();
  });

  it("非零头寸缺 reserve 或数字非法时不部分求和、不伪装成零", () => {
    const summary = calculateSpotEarnSummary(
      {
        supplies: [
          { token: 0, supplyValue: "10" },
          { token: 150, supplyValue: "1" },
        ],
        borrows: [{ token: 7, value: "not-a-number" }],
        healthFactor: "1.2",
      },
      [{ token: 0, oraclePx: "1" }],
    );

    expect(summary.totalSuppliedUsdc).toBeUndefined();
    expect(summary.totalBorrowedUsdc).toBeUndefined();
    expect(summary.healthFactorPercent).toBeUndefined();
  });

  it("正借款的 health factor 转为百分比并封顶 1000%", () => {
    const summary = calculateSpotEarnSummary(
      {
        supplies: [],
        borrows: [{ token: 0, value: "1" }],
        healthFactor: "12.345",
      },
      [{ token: 0, oraclePx: "1" }],
    );

    expect(summary.totalBorrowedUsdc?.toFixed()).toBe("1");
    expect(summary.healthFactorPercent?.toFixed()).toBe("1000");
  });

  it.each([null, "not-a-number", "-0.1"])(
    "正借款但 healthFactor=%s 时保持 unknown",
    (healthFactor) => {
      const summary = calculateSpotEarnSummary(
        {
          supplies: [],
          borrows: [{ token: 0, value: "1" }],
          healthFactor,
        },
        [{ token: 0, oraclePx: "1" }],
      );

      expect(summary.healthFactorPercent).toBeUndefined();
    },
  );
});
