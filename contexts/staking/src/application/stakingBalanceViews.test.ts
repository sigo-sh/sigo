import { describe, expect, it } from "vitest";

import { stakingAccountHypeText } from "./stakingBalanceViews";

describe("stakingAccountHypeText", () => {
  it("Staking Account 以 HYPE 计（非 USD），四舍五入到整数；未知显示 --", () => {
    const text = (hype: string | undefined) => stakingAccountHypeText(hype);

    // 0x7FEA testnet：delegated 0.1 → 官方显示 `0 HYPE`
    expect(text("0.1")).toBe("0 HYPE");
    expect(text("1234.5")).toBe("1,235 HYPE");
    expect(text(undefined)).toBe("--");
  });
});
