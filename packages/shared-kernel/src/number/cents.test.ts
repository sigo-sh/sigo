import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { centsToUnitPrice, unitPriceToCents } from "./cents";

describe("unitPriceToCents", () => {
  it("概率价 ×100 换美分，保留全部精度", () => {
    expect(unitPriceToCents("0.545")?.toFixed()).toBe("54.5");
    expect(unitPriceToCents(new BigNumber("0.0001"))?.toFixed()).toBe("0.01");
  });

  it("浮点漂移回归：0.57 × 100 = 57 而非 56.99999999999999", () => {
    expect(unitPriceToCents("0.57")?.toFixed()).toBe("57");
  });

  it("非有限值 → undefined", () => {
    expect(unitPriceToCents("abc")).toBeUndefined();
  });
});

describe("centsToUnitPrice", () => {
  it("美分 ÷100 回概率价", () => {
    expect(centsToUnitPrice("54.5")).toBe("0.545");
    expect(centsToUnitPrice("57")).toBe("0.57");
  });

  it("空串与非数字 → 空串", () => {
    expect(centsToUnitPrice("")).toBe("");
    expect(centsToUnitPrice("abc")).toBe("");
  });

  it("编辑中的半截输入（`54.`）按数值换算", () => {
    expect(centsToUnitPrice("54.")).toBe("0.54");
  });
});
