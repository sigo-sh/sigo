import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { DEFAULT_NUMBER_FORMAT, numberFormatConfig } from "@sigla/shared-kernel";

import {
  formatEarnActionValueChange,
  formatEarnQuantity,
  formatEarnTokenAmount,
  formatLendingDialogQuantity,
  lendingMaxInputValue,
} from "./earnQuantityFormat";

describe("formatEarnTokenAmount", () => {
  it("按精度向下截断（不四舍五入）+ 千分位", () => {
    expect(formatEarnTokenAmount(new BigNumber("1234.5679"), 2)).toBe("1,234.56");
  });

  it("负数也向零截断", () => {
    expect(formatEarnTokenAmount(new BigNumber("-0.019"), 2)).toBe("-0.01");
  });

  it("千分位与小数点跟随数字格式偏好（不跟语言，ADR-0168）", () => {
    numberFormatConfig.set("1.234,56");
    try {
      expect(formatEarnTokenAmount(new BigNumber("1234.5"), 2)).toBe("1.234,50");
    } finally {
      numberFormatConfig.set(DEFAULT_NUMBER_FORMAT);
    }
  });
});

describe("formatEarnQuantity", () => {
  it("带 ticker，按行展示精度截断", () => {
    expect(
      formatEarnQuantity(new BigNumber("0.123456"), { quantityDecimals: 4, asset: "HYPE" }),
    ).toBe("0.1234 HYPE");
  });

  it("unknown ⇒ --", () => {
    expect(formatEarnQuantity(undefined, { quantityDecimals: 2, asset: "USDC" })).toBe("--");
  });
});

describe("formatEarnActionValueChange", () => {
  it("带符号、保留原有小数位不补零", () => {
    expect(
      formatEarnActionValueChange({
        accountValueChange: new BigNumber("-7.00000269"),
        asset: "USDC",
      }),
    ).toBe("-7.00000269 USDC");
  });

  it("超过 10 位小数时截断到 10 位", () => {
    expect(
      formatEarnActionValueChange({
        accountValueChange: new BigNumber("1.123456789999"),
        asset: "HYPE",
      }),
    ).toBe("1.1234567899 HYPE");
  });
});

describe("formatLendingDialogQuantity", () => {
  const token = { weiDecimals: 4, asset: "HYPE" };

  it("fixed：按 weiDecimals 截断并补齐", () => {
    expect(formatLendingDialogQuantity(new BigNumber("1234.56789"), token, "fixed")).toBe(
      "1,234.5678 HYPE",
    );
    expect(formatLendingDialogQuantity(new BigNumber("1"), token, "fixed")).toBe("1.0000 HYPE");
  });

  it("trimmed：截断后去尾零", () => {
    expect(formatLendingDialogQuantity(new BigNumber("1.50009"), token, "trimmed")).toBe(
      "1.5 HYPE",
    );
  });

  it("unknown ⇒ -- <ticker>", () => {
    expect(formatLendingDialogQuantity(undefined, token, "fixed")).toBe("-- HYPE");
  });
});

describe("lendingMaxInputValue", () => {
  it("按 weiDecimals 向下截断、无千分位", () => {
    expect(lendingMaxInputValue(new BigNumber("12345.678919"), 5)).toBe("12345.67891");
  });

  it("补零到 weiDecimals 位，不去尾零", () => {
    expect(lendingMaxInputValue(new BigNumber("1.566736"), 8)).toBe("1.56673600");
    expect(lendingMaxInputValue(new BigNumber("47.9643"), 5)).toBe("47.96430");
  });
});
