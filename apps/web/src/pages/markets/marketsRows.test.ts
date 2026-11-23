import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { formatChangePercent, formatHourlyFunding } from "./marketsRows";

describe("formatChangePercent", () => {
  it("正负带符号、2 位小数、千分位，涨跌定调", () => {
    expect(formatChangePercent(new BigNumber("0.0486"))).toEqual({
      text: "+4.86%",
      tone: "positive",
    });
    expect(formatChangePercent(new BigNumber("-0.0312"))).toEqual({
      text: "-3.12%",
      tone: "negative",
    });
    expect(formatChangePercent(new BigNumber("12.3456"))).toEqual({
      text: "+1,234.56%",
      tone: "positive",
    });
  });

  it("零不带符号、中性；缺失为 null", () => {
    expect(formatChangePercent(new BigNumber(0))).toEqual({ text: "0.00%", tone: "muted" });
    expect(formatChangePercent(null)).toBeNull();
  });
});

describe("formatHourlyFunding", () => {
  it("8h 费率 ÷ 8 还原成每小时费率，4 位小数", () => {
    // 0.0104% / 8h = 0.0013% / 1h
    expect(formatHourlyFunding(new BigNumber("0.000104"))).toEqual({
      text: "0.0013%",
      tone: "muted",
    });
  });

  it("负费率红、缺失为 null", () => {
    expect(formatHourlyFunding(new BigNumber("-0.000032"))).toEqual({
      text: "-0.0004%",
      tone: "negative",
    });
    expect(formatHourlyFunding(null)).toBeNull();
  });
});
