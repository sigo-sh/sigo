import BigNumber from "bignumber.js";

import { accountOf, reserveOf } from "./lendingFixtures.fixture";
import {
  calculateLiquidationPrice,
  calculatePortfolioMarginLiquidationPrice,
} from "./liquidationPrice";
import { liquidationThresholdFactor } from "./liquidationThreshold";

const HYPE = 150;
const USDC = 0;
const BTC = 3;

function priceOf(result: ReturnType<typeof calculateLiquidationPrice>): string | undefined {
  if (result === undefined) return "unknown";
  return result.kind === "price" ? result.value.toFixed(6) : "none";
}

describe("liquidationThresholdFactor（官方 bundle Z）", () => {
  it.each([
    ["0", "0"],
    ["0.65", "0.825"],
    ["0.5", "0.75"],
    ["0.4", "0.571428571428571429"],
    ["0.2", "0.333333333333333333"],
  ])("ltv %s ⇒ %s", (ltv, factor) => {
    expect(liquidationThresholdFactor(new BigNumber(ltv)).toFixed(18)).toBe(
      new BigNumber(factor).toFixed(18),
    );
  });

  it("ltv ≥ 0.5 段与文档 (1+LTV)/2 等价、ltv < 0.5 段按 bundle 2·ltv/(ltv+1)", () => {
    const ltv = new BigNumber("0.45");
    expect(liquidationThresholdFactor(ltv).isEqualTo(ltv.times(2).div(ltv.plus(1)))).toBe(true);
    expect(liquidationThresholdFactor(ltv).isEqualTo(ltv.plus(1).div(2))).toBe(false);
  });
});

describe("calculateLiquidationPrice（非 Portfolio Margin）", () => {
  const reserves = [
    reserveOf(USDC, "0", "1"),
    reserveOf(HYPE, "0.65", "40"),
    reserveOf(BTC, "0.4", "60000"),
  ];

  it("文档例：100 HYPE 抵押借 2000 USDC ⇒ $24.24", () => {
    const account = accountOf([
      { token: HYPE, supply: "100" },
      { token: USDC, borrow: "2000" },
    ]);
    expect(priceOf(calculateLiquidationPrice({ token: HYPE, account, reserves }))).toBe(
      "24.242424",
    );
  });

  it("spike golden：1 HYPE / 10.00000057 USDC、oracle 72.93 ⇒ 官方显示 $12.121", () => {
    const account = accountOf([
      { token: HYPE, supply: "1" },
      { token: USDC, borrow: "10.00000057" },
    ]);
    const golden = [reserveOf(USDC, "0", "1"), reserveOf(HYPE, "0.65", "72.93")];
    expect(priceOf(calculateLiquidationPrice({ token: HYPE, account, reserves: golden }))).toBe(
      "12.121213",
    );
  });

  it("ltv < 0.5 段：BTC ltv 0.4，0.1 BTC 借 2000 USDC ⇒ 2000 / (0.1 × 4/7) = 35000", () => {
    const account = accountOf([
      { token: BTC, supply: "0.1" },
      { token: USDC, borrow: "2000" },
    ]);
    expect(priceOf(calculateLiquidationPrice({ token: BTC, account, reserves }))).toBe(
      "35000.000000",
    );
  });

  it("其他抵押按 Z 计入：HYPE 清算价扣掉 BTC 的清算口径抵押", () => {
    // BTC 0.01 × 60000 × 4/7 = 342.857142…；(2000 − 342.857142…) / (100 × 0.825) = 20.0866…
    const account = accountOf([
      { token: HYPE, supply: "100" },
      { token: BTC, supply: "0.01" },
      { token: USDC, borrow: "2000" },
    ]);
    expect(priceOf(calculateLiquidationPrice({ token: HYPE, account, reserves }))).toBe(
      "20.086580",
    );
  });

  it("同 token 既供给又借：分母扣掉自借数量", () => {
    // HYPE supply 100、borrow 10；USDC borrow 2000 ⇒ 2000 / (100 × 0.825 − 10) = 27.586206…
    const account = accountOf([
      { token: HYPE, supply: "100", borrow: "10" },
      { token: USDC, borrow: "2000" },
    ]);
    expect(priceOf(calculateLiquidationPrice({ token: HYPE, account, reserves }))).toBe(
      "27.586207",
    );
  });

  it.each([
    ["无供给", [{ token: USDC, borrow: "10" }], HYPE],
    ["无借款", [{ token: HYPE, supply: "100" }], HYPE],
    [
      "Quote Reserve（Z = 0）",
      [
        { token: USDC, supply: "100" },
        { token: USDC, borrow: "1" },
      ],
      USDC,
    ],
    [
      "其他抵押已覆盖全部借款",
      [
        { token: HYPE, supply: "1" },
        { token: BTC, supply: "1" },
        { token: USDC, borrow: "100" },
      ],
      HYPE,
    ],
    [
      "已高于当前 oracle（应已清算）",
      [
        { token: HYPE, supply: "100" },
        { token: USDC, borrow: "3400" },
      ],
      HYPE,
    ],
    [
      "自借吃光分母",
      [
        { token: HYPE, supply: "10", borrow: "9" },
        { token: USDC, borrow: "1" },
      ],
      HYPE,
    ],
  ])("%s ⇒ none", (_label, positions, token) => {
    expect(
      priceOf(calculateLiquidationPrice({ token, account: accountOf(positions), reserves })),
    ).toBe("none");
  });

  it("账户未知或非零持仓缺 reserve ⇒ unknown", () => {
    expect(priceOf(calculateLiquidationPrice({ token: HYPE, account: undefined, reserves }))).toBe(
      "unknown",
    );
    const orphan = accountOf([
      { token: HYPE, supply: "100" },
      { token: 999, borrow: "1" },
    ]);
    expect(priceOf(calculateLiquidationPrice({ token: HYPE, account: orphan, reserves }))).toBe(
      "unknown",
    );
  });
});

describe("calculatePortfolioMarginLiquidationPrice", () => {
  const hype = reserveOf(HYPE, "0.65", "40");

  it("px × (1 − availableAfterMaintenance / spotTotal)", () => {
    expect(
      priceOf(
        calculatePortfolioMarginLiquidationPrice({
          reserve: hype,
          spotTotal: new BigNumber(100),
          availableAfterMaintenance: new BigNumber(25),
        }),
      ),
    ).toBe("30.000000");
  });

  it.each([
    ["Quote Reserve", reserveOf(USDC, "0", "1"), "100", "1"],
    ["无 spot 持仓", hype, "0", "1"],
    ["availableAfterMaintenance ≥ spotTotal（不可达）", hype, "100", "100"],
    ["availableAfterMaintenance 为负（已越过）", hype, "100", "-1"],
  ])("%s ⇒ none", (_label, reserve, spotTotal, aam) => {
    expect(
      priceOf(
        calculatePortfolioMarginLiquidationPrice({
          reserve,
          spotTotal: new BigNumber(spotTotal),
          availableAfterMaintenance: new BigNumber(aam),
        }),
      ),
    ).toBe("none");
  });

  it("缺 availableAfterMaintenance ⇒ unknown", () => {
    expect(
      priceOf(
        calculatePortfolioMarginLiquidationPrice({
          reserve: hype,
          spotTotal: new BigNumber(100),
          availableAfterMaintenance: undefined,
        }),
      ),
    ).toBe("unknown");
  });
});
