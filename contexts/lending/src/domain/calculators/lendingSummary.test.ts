import BigNumber from "bignumber.js";

import { calculateAccruedInterest } from "./earnInterest";
import { calculateHealthFactorPercent } from "./healthFactor";
import { accountOf, reserveOf } from "./lendingFixtures.fixture";
import { calculateLendingSummary } from "./lendingSummary";

const reserves = [reserveOf(0, "0", "1"), reserveOf(150, "0.65", "72.88")];

describe("Health Factor 展示值", () => {
  it("协议比率 × 100（spike：4.7371995263 ⇒ 473.71995263%）", () => {
    expect(
      calculateHealthFactorPercent({
        healthFactor: new BigNumber("4.7371995263"),
        borrowedUsd: new BigNumber(10),
      })?.toFixed(),
    ).toBe("473.71995263");
  });

  it("封顶 1000%", () => {
    expect(
      calculateHealthFactorPercent({
        healthFactor: new BigNumber(25),
        borrowedUsd: new BigNumber(1),
      })?.toFixed(),
    ).toBe("1000");
  });

  it("USD 总借款为 0 或协议值 null ⇒ unknown", () => {
    expect(
      calculateHealthFactorPercent({
        healthFactor: new BigNumber(2),
        borrowedUsd: new BigNumber(0),
      }),
    ).toBeUndefined();
    expect(
      calculateHealthFactorPercent({ healthFactor: undefined, borrowedUsd: new BigNumber(10) }),
    ).toBeUndefined();
  });
});

describe("calculateLendingSummary", () => {
  it("按 oracle 价汇总 USD，并读协议 Health Factor", () => {
    const summary = calculateLendingSummary(
      accountOf(
        [
          { token: 150, supply: "1" },
          { token: 0, supply: "5", borrow: "10" },
        ],
        "4.7371995263",
      ),
      reserves,
    );
    expect(summary.totalSuppliedUsdc?.toFixed()).toBe("77.88");
    expect(summary.totalBorrowedUsdc?.toFixed()).toBe("10");
    expect(summary.healthFactorPercent?.toFixed()).toBe("473.71995263");
  });

  it("账户/reserve 未就绪或持仓缺 reserve ⇒ 全部 unknown", () => {
    expect(calculateLendingSummary(undefined, reserves).totalSuppliedUsdc).toBeUndefined();
    expect(calculateLendingSummary(accountOf([]), undefined).totalBorrowedUsdc).toBeUndefined();
    expect(
      calculateLendingSummary(accountOf([{ token: 42, borrow: "1" }]), reserves).totalBorrowedUsdc,
    ).toBeUndefined();
  });
});

describe("Your Interest Earned / Owed", () => {
  it("value − basis", () => {
    expect(
      calculateAccruedInterest({
        value: new BigNumber("10.00000057"),
        basis: new BigNumber("10"),
      }).toFixed(),
    ).toBe("0.00000057");
  });
});
