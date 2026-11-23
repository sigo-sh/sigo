import { describe, expect, it } from "vitest";

import { admitDecimalAmountInput } from "./decimalAmountInput";

describe("admitDecimalAmountInput（Explore 写动作 sheet 金额框的键入期闸）", () => {
  it("合法十进制且小数位不超 weiDecimals ⇒ 接受", () => {
    expect(admitDecimalAmountInput("12.5", "12", 8)).toBe("12.5");
    expect(admitDecimalAmountInput("", "1", 8)).toBe("");
    expect(admitDecimalAmountInput(".", "", 8)).toBe(".");
  });

  it("超小数位的整次编辑整体否决、保留上一版（同 web 精度轴闸，不做前缀截断）", () => {
    expect(admitDecimalAmountInput("1.123456789", "1.12345678", 8)).toBe("1.12345678");
    expect(admitDecimalAmountInput("1.1", "1", 0)).toBe("1");
  });

  it("locale 键盘的逗号分隔归一成小数点", () => {
    expect(admitDecimalAmountInput("1,5", "1", 8)).toBe("1.5");
  });

  it("非数值形状（字母 / 负号 / 第二个点）⇒ 保留上一版", () => {
    expect(admitDecimalAmountInput("1a", "1", 8)).toBe("1");
    expect(admitDecimalAmountInput("-1", "", 8)).toBe("");
    expect(admitDecimalAmountInput("1.2.3", "1.2", 8)).toBe("1.2");
  });
});
