import { afterEach, describe, expect, it } from "vitest";

import { numberFormatConfig, type NumberFormat } from "@sigla/shared-kernel";

import { formatFeeRatePercent, formatMakerFeePercent } from "./orderTicketFeeDisplay";

describe("orderTicketFeeDisplay", () => {
  it("Maker 负费率走 rebate 绝对值", () => {
    expect(formatMakerFeePercent("-0.0001", 3)).toEqual({ percent: "0.010%", isRebate: true });
    expect(formatMakerFeePercent("0.00015", 3)).toEqual({ percent: "0.015%", isRebate: false });
    expect(formatMakerFeePercent(undefined, 3)).toEqual({ percent: "--", isRebate: false });
  });

  it("费率精度跟调用方 digits", () => {
    expect(formatFeeRatePercent("0.00045", 3)).toBe("0.045%");
    expect(formatFeeRatePercent("0.0007", 4)).toBe("0.0700%");
  });
});

describe("手续费百分比偏好", () => {
  const originalFormat = numberFormatConfig.get();
  afterEach(() => numberFormatConfig.set(originalFormat));

  it.each<[NumberFormat, string, string, string, string]>([
    ["1,234.56", "-1,234.567%", "1,234.567%", "0.000%", "0.0700%"],
    ["1.234,56", "-1.234,567%", "1.234,567%", "0,000%", "0,0700%"],
    ["1234,56", "-1234,567%", "1234,567%", "0,000%", "0,0700%"],
    ["1 234,56", "-1\u00a0234,567%", "1\u00a0234,567%", "0,000%", "0,0700%"],
  ])("%s 保留费率精度、负号、返佣与缺值", (format, negative, positive, zero, padded) => {
    numberFormatConfig.set(format);
    expect(formatFeeRatePercent("-12.34567", 3)).toBe(negative);
    expect(formatMakerFeePercent("-12.34567", 3)).toEqual({ percent: positive, isRebate: true });
    expect(formatMakerFeePercent("12.34567", 3)).toEqual({ percent: positive, isRebate: false });
    expect(formatFeeRatePercent("0", 3)).toBe(zero);
    expect(formatMakerFeePercent("0", 3)).toEqual({ percent: zero, isRebate: false });
    expect(formatFeeRatePercent("0.0007", 4)).toBe(padded);
    expect(formatFeeRatePercent(undefined, 3)).toBe("--");
  });
});
