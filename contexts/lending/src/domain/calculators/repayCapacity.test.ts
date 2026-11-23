import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { calculateMaxRepay } from "./repayCapacity";

describe("calculateMaxRepay", () => {
  it("spike：Total Borrowed 10.00000057 USDC、Spot 充足 ⇒ MAX 10.00000058", () => {
    const max = calculateMaxRepay({
      borrowed: new BigNumber("10.00000057"),
      spotAvailable: new BigNumber("299.64"),
      weiDecimals: 8,
    });
    expect(max.toFixed()).toBe("10.00000058");
  });

  it("Spot available 不足借款 ⇒ MAX 封顶到 Spot（按 weiDecimals 向下截断）", () => {
    const max = calculateMaxRepay({
      borrowed: new BigNumber("10"),
      spotAvailable: new BigNumber("4.123456789"),
      weiDecimals: 8,
    });
    expect(max.toFixed()).toBe("4.12345678");
  });

  it("Spot 恰在 borrowed 与 borrowed + dust 之间 ⇒ MAX = Spot", () => {
    const max = calculateMaxRepay({
      borrowed: new BigNumber("10"),
      spotAvailable: new BigNumber("10"),
      weiDecimals: 8,
    });
    expect(max.toFixed()).toBe("10");
  });

  it("无借款 ⇒ MAX 为 0；负 Spot 夹到 0", () => {
    expect(
      calculateMaxRepay({
        borrowed: new BigNumber(0),
        spotAvailable: new BigNumber("5"),
        weiDecimals: 6,
      }),
    ).toEqual(new BigNumber(0));
    expect(
      calculateMaxRepay({
        borrowed: new BigNumber("1"),
        spotAvailable: new BigNumber("-1"),
        weiDecimals: 6,
      }).toFixed(),
    ).toBe("0");
  });
});
