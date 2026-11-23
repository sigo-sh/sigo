import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { floorToUsdcPrecision } from "./usdcPrecision";

describe("floorToUsdcPrecision", () => {
  it("6 位以内原样、超出向 −∞ 舍", () => {
    expect(floorToUsdcPrecision(new BigNumber("12.345678")).toFixed()).toBe("12.345678");
    expect(floorToUsdcPrecision(new BigNumber("12.3456789")).toFixed()).toBe("12.345678");
    expect(floorToUsdcPrecision(new BigNumber("0.0000001")).toFixed()).toBe("0");
    expect(floorToUsdcPrecision(new BigNumber("-0.0000001")).toFixed()).toBe("-0.000001");
  });
});
