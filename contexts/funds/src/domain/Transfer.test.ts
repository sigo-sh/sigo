import { describe, expect, it } from "vitest";

import type { DepositIntent, WithdrawIntent } from "./Transfer";

describe("Funds domain 种子", () => {
  it("DepositIntent / WithdrawIntent 形态(渠道四档)", () => {
    const dep: DepositIntent = { channel: "bridge", amountUsdc: "50" };
    const wd: WithdrawIntent = {
      destination: "0x1234567890123456789012345678901234567890",
      amountUsdc: "20",
      channel: "cex",
    };
    expect(dep.channel).toBe("bridge");
    expect(wd.channel).toBe("cex");
  });
});
