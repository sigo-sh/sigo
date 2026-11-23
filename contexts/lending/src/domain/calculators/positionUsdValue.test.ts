import { accountOf, reserveOf } from "./lendingFixtures.fixture";
import { calculatePositionUsdValue } from "./positionUsdValue";

describe("calculatePositionUsdValue", () => {
  it("supply / borrow 侧各按 reserve oracle 价计 USD", () => {
    const reserve = reserveOf(150, "0.65", "72.88");
    const position = accountOf([{ token: 150, supply: "1.5", borrow: "0.1" }]).positionFor(150);
    const usd = calculatePositionUsdValue(position, reserve);
    expect(usd.supplied.toFixed()).toBe("109.32");
    expect(usd.borrowed.toFixed()).toBe("7.288");
  });

  it("空仓位 ⇒ 两侧 0", () => {
    const usd = calculatePositionUsdValue(accountOf([]).positionFor(0), reserveOf(0, "0", "1"));
    expect(usd.supplied.isZero()).toBe(true);
    expect(usd.borrowed.isZero()).toBe(true);
  });

  it("高精度不丢位（全程 BigNumber）", () => {
    const position = accountOf([{ token: 0, supply: "10.00000057" }]).positionFor(0);
    expect(
      calculatePositionUsdValue(position, reserveOf(0, "0", "1.0001")).supplied.toFixed(),
    ).toBe("10.001000570057");
  });
});
