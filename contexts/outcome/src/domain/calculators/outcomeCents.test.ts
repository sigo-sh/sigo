import { describe, expect, it } from "vitest";

import { formatOutcomeCents, outcomeCentsValue, sanitizeCentsInput } from "./outcomeCents";

describe("outcomeCents", () => {
  it("0~1 概率价换成美分展示串，decimals 控制位数", () => {
    expect(formatOutcomeCents("0.54", 1)).toBe("54.0¢");
    expect(formatOutcomeCents("0.54", 0)).toBe("54¢");
    expect(outcomeCentsValue("0.5", 1)).toBe("50.0");
  });

  it("价缺失或非数字 → 占位 / undefined", () => {
    expect(formatOutcomeCents(undefined, 1)).toBe("—");
    expect(formatOutcomeCents(null, 1)).toBe("—");
    expect(formatOutcomeCents("", 1)).toBe("—");
    expect(outcomeCentsValue("abc", 1)).toBeUndefined();
  });

  it("价格框键入清洗：只留数字与一个小数点", () => {
    expect(sanitizeCentsInput("5a4.2.1¢")).toBe("54.21");
    expect(sanitizeCentsInput("abc")).toBe("");
    expect(sanitizeCentsInput("12")).toBe("12");
  });
});
