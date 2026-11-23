import { describe, expect, it } from "vitest";

import { BALANCE_MASK, maskBalance } from "./maskBalance";

describe("maskBalance", () => {
  it("隐私模式关：原样返回", () => {
    expect(maskBalance("1,234.56 USDC", false)).toBe("1,234.56 USDC");
  });

  it("隐私模式开：真有值的金额换成统一掩码字形", () => {
    expect(maskBalance("1,234.56 USDC", true)).toBe(BALANCE_MASK);
    expect(maskBalance("-0.0312 USDC", true)).toBe(BALANCE_MASK);
  });

  it.each(["--", "—", ""])("「没数据」占位 %j 不遮：分清藏起来与没加载", (placeholder) => {
    expect(maskBalance(placeholder, true)).toBe(placeholder);
  });

  it("掩码字形两壳同一枚", () => {
    expect(BALANCE_MASK).toBe("••••••");
  });
});
