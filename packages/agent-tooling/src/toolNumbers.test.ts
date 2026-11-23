import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { hlDecimal, ratioToPct, toPct, toUsd } from "./toolNumbers";

describe("toolNumbers（给 LLM 的精度出口）", () => {
  it("USD 2 位、百分比 4 位，ROUND_HALF_UP", () => {
    expect(toUsd("1610.005")).toBe("1610.01");
    expect(toUsd(new BigNumber("-3.195"))).toBe("-3.20");
    expect(ratioToPct("0.000012345")).toBe("0.0012");
    expect(ratioToPct("-3.88068")).toBe("-388.0680");
    expect(toPct("21.90005")).toBe("21.9001");
  });

  it("舍到 0 的负数不印 -0", () => {
    expect(toUsd("-0.001")).toBe("0.00");
    expect(ratioToPct("-0.0000001")).toBe("0.0000");
  });

  it("价格 / 数量保留全精度，只规范成普通十进制", () => {
    expect(hlDecimal("80255.0")).toBe("80255");
    expect(hlDecimal("0.000012345678")).toBe("0.000012345678");
    expect(hlDecimal(new BigNumber("1e-7"))).toBe("0.0000001");
  });
});
