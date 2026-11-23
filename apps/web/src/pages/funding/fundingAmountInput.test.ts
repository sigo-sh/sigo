import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { activeFundingAmountPreset, fundingAmountPresets } from "./fundingAmountInput";

describe("fundingAmountPresets", () => {
  it("25% / 50% 按精度向下截断，Max 保留全精度上限", () => {
    const presets = fundingAmountPresets(new BigNumber("528.135031"), 6, "Max");
    expect(presets).toEqual([
      { label: "25%", amount: "132.033757" },
      { label: "50%", amount: "264.067515" },
      { label: "Max", amount: "528.135031" },
    ]);
  });

  it("选中态按数值相等判定，空 / 非法输入恒 null", () => {
    const presets = fundingAmountPresets(new BigNumber("10"), 6, "Max");
    expect(activeFundingAmountPreset("2.5", presets)?.label).toBe("25%");
    expect(activeFundingAmountPreset("2.50", presets)?.label).toBe("25%");
    expect(activeFundingAmountPreset("10", presets)?.label).toBe("Max");
    expect(activeFundingAmountPreset("", presets)).toBeNull();
    expect(activeFundingAmountPreset("abc", presets)).toBeNull();
    expect(activeFundingAmountPreset("3", presets)).toBeNull();
  });
});
