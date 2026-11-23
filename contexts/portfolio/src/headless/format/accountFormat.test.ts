import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { formatLeverage, formatPct, formatRatioPct, numberForChart } from "./accountFormat";

describe("账户摘要无量纲值展示", () => {
  it("比率 ×100 后两位百分比，缺值印 --", () => {
    expect(formatRatioPct(new BigNumber("0.025"))).toBe("2.50%");
    expect(formatRatioPct(undefined)).toBe("--");
  });

  it("百分数原样两位", () => {
    expect(formatPct(new BigNumber("8.419"))).toBe("8.42%");
    expect(formatPct(undefined)).toBe("--");
  });

  it("杠杆带 ×", () => {
    expect(formatLeverage(new BigNumber("0.8"))).toBe("0.80×");
    expect(formatLeverage(undefined)).toBe("--");
  });

  it("图表数值化：非有限归 0", () => {
    expect(numberForChart("12.5")).toBe(12.5);
    expect(numberForChart("abc")).toBe(0);
  });
});
