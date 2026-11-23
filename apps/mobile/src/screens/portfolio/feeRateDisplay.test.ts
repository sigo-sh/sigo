import { describe, expect, it } from "vitest";

import { formatAccountFeeRate } from "./feeRateDisplay";

describe("formatAccountFeeRate（Fees 屏 4 位百分比，对齐 HL 官方 Portfolio / web FeesCard）", () => {
  it("HL 0-1 ratio → 4 位百分比", () => {
    expect(formatAccountFeeRate("0.00045")).toBe("0.0450%");
    expect(formatAccountFeeRate("0.00015")).toBe("0.0150%");
    expect(formatAccountFeeRate("0.000432")).toBe("0.0432%");
  });

  it("maker rebate 保留负号", () => {
    expect(formatAccountFeeRate("-0.00002")).toBe("-0.0020%");
  });

  it("缺失 / 空串 / 非法值印 —，不臆造 0%", () => {
    expect(formatAccountFeeRate(undefined)).toBe("—");
    expect(formatAccountFeeRate("")).toBe("—");
    expect(formatAccountFeeRate("abc")).toBe("—");
  });
});
