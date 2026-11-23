import { describe, expect, it } from "vitest";

import { vaultCreationUsdUnits } from "./vaultCreationUsdUnits";

describe("Vault 创建协议金额", () => {
  it("100 USDC 最低额和六位小数精确编码，不经过浮点乘法", () => {
    expect(vaultCreationUsdUnits("100")).toBe(100_000_000n);
    expect(vaultCreationUsdUnits(" 100.123456 ")).toBe(100_123_456n);
    expect(vaultCreationUsdUnits("100.100000")).toBe(100_100_000n);
  });

  it.each(["", "abc", "Infinity", "-100", "99.999999", "100.1234567"])(
    "%s 不能取整后签另一金额",
    (amount) => expect(() => vaultCreationUsdUnits(amount)).toThrow(),
  );
});
