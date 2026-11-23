import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { compareByUsdcValuationDesc, usdcValuationFor } from "./usdcValuation";

describe("usdcValuationFor", () => {
  it("markPx 在场时 = amount × markPx", () => {
    expect(usdcValuationFor(new BigNumber("12.5"), "2")?.toFixed()).toBe("25");
  });

  it("markPx 缺席交 null，不臆造 0", () => {
    expect(usdcValuationFor(new BigNumber("12.5"), null)).toBeNull();
  });
});

describe("compareByUsdcValuationDesc", () => {
  it("按估值降序", () => {
    const high = { coin: "USDC", usdcValue: new BigNumber("100") };
    const low = { coin: "PURR", usdcValue: new BigNumber("1") };
    expect([low, high].sort(compareByUsdcValuationDesc)).toEqual([high, low]);
  });

  it("估值为 null 的项沉底，组内按 coin 字母序", () => {
    const valued = { coin: "HYPE", usdcValue: new BigNumber("1") };
    const nullB = { coin: "USDGOY", usdcValue: null };
    const nullA = { coin: "ACDD", usdcValue: null };
    expect([nullB, valued, nullA].sort(compareByUsdcValuationDesc)).toEqual([valued, nullA, nullB]);
  });
});
