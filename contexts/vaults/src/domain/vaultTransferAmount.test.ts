import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  quantizeVaultTransferMaximum,
  validateVaultTransferAmount,
  vaultTransferUsdUnits,
} from "./vaultTransferAmount";

describe("vaultTransferAmount", () => {
  it("deposit 低于5/10先于超余额拒绝，等于下界放行；withdraw不传下界", () => {
    expect(validateVaultTransferAmount("4.99", "4", new BigNumber("5"))).toBe(
      "below-deposit-minimum",
    );
    expect(validateVaultTransferAmount("5", "20", new BigNumber("5"))).toBeNull();
    expect(validateVaultTransferAmount("9.99", "20", new BigNumber("10"))).toBe(
      "below-deposit-minimum",
    );
    expect(validateVaultTransferAmount("10", "20", new BigNumber("10"))).toBeNull();
    expect(validateVaultTransferAmount("0.5", "20")).toBeNull();
  });
  it.each(["1e3", " 12 ", "+5", "-5", "1,000", "1.2.3"])(
    "拒绝非规范十进制 %s，写路径不签另一金额",
    (value) => {
      expect(validateVaultTransferAmount(value, "2000")).not.toBeNull();
      expect(() => vaultTransferUsdUnits(value)).toThrow();
    },
  );

  it("MAX 向下取整到 0.01 USDC，且不把负数暴露为可用额", () => {
    expect(quantizeVaultTransferMaximum("535.699").toFixed(2)).toBe("535.69");
    expect(quantizeVaultTransferMaximum("4.999").toFixed(2)).toBe("4.99");
    expect(quantizeVaultTransferMaximum("-1").toFixed(2)).toBe("0.00");
  });

  it("金额必须有效、为正且不超过对应 MAX", () => {
    expect(validateVaultTransferAmount("", "5")).toBe("empty");
    expect(validateVaultTransferAmount("abc", "5")).toBe("malformed");
    expect(validateVaultTransferAmount("0", "5")).toBe("non-positive");
    expect(validateVaultTransferAmount("5.01", "5")).toBe("exceeds-maximum");
    expect(validateVaultTransferAmount("5", "5")).toBeNull();
  });

  it.each(["0.001", "1.123", "1.230", "0.0000001"])(
    "超两位精度 %s 不可提交，写路径不截尾",
    (value) => {
      expect(validateVaultTransferAmount(value, "5")).toBe("excess-decimals");
      expect(() => vaultTransferUsdUnits(value)).toThrow();
    },
  );

  it("BigNumber 输入同样守两位，合法金额与 MAX 可精确换算为协议单位", () => {
    expect(validateVaultTransferAmount(new BigNumber("1.123"), "20")).toBe("excess-decimals");
    expect(validateVaultTransferAmount("12.34", "20")).toBeNull();
    expect(vaultTransferUsdUnits("12.34")).toBe(12340000n);
    const maximum = quantizeVaultTransferMaximum("12.3499");
    expect(validateVaultTransferAmount(maximum.toFixed(2), maximum)).toBeNull();
    expect(vaultTransferUsdUnits(maximum)).toBe(12340000n);
  });
});
