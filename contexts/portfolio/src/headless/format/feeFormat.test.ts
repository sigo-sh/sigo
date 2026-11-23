import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_NUMBER_FORMAT, numberFormatConfig } from "@sigla/shared-kernel";

import {
  formatDiscountPercent,
  formatFeeRate,
  formatMakerVolumeShare,
  formatRebateRate,
  formatRebateShare,
} from "./feeFormat";

afterEach(() => {
  numberFormatConfig.set(DEFAULT_NUMBER_FORMAT);
});

describe("Portfolio 展示口径锚在 kernel 四门（ADR-0132 / SIGLA-738）", () => {
  it.each([
    ["1,234.56", "0.0450%", "0.0150%"],
    ["1.234,56", "0,0450%", "0,0150%"],
    ["1234,56", "0,0450%", "0,0150%"],
    ["1 234,56", "0,0450%", "0,0150%"],
  ] as const)("手续费率跟随 %s 数字格式", (format, taker, maker) => {
    numberFormatConfig.set(format);
    expect(formatFeeRate("0.00045")).toBe(taker);
    expect(formatFeeRate("0.00015")).toBe(maker);
  });

  it("手续费率缺失、空值或非法值不伪造成 0", () => {
    expect(formatFeeRate(undefined)).toBe("--");
    expect(formatFeeRate("")).toBe("--");
    expect(formatFeeRate("abc")).toBe("--");
  });

  it("maker volume share 裸串两位小数，undefined（分母为 0）印 0.00 不印 NaN", () => {
    expect(formatMakerVolumeShare(new BigNumber("25"))).toBe("25.00");
    expect(formatMakerVolumeShare(undefined)).toBe("0.00");
  });
});

describe("费率格式化其余口径与占位", () => {
  it("缺值占位可由壳指定（mobile 用 —）", () => {
    expect(formatFeeRate(undefined, "—")).toBe("—");
    expect(formatFeeRate("abc", "—")).toBe("—");
  });

  it("折扣 / 返佣 / 份额按比率 ×100", () => {
    expect(formatDiscountPercent(new BigNumber("0.05"))).toBe("5%");
    expect(formatRebateShare(new BigNumber("0.005"))).toBe("0.50%");
    expect(formatRebateRate("-0.00001")).toBe("-0.001%");
  });
});
