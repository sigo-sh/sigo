import { describe, expect, it } from "vitest";

import { isNotificationCoin } from "./notificationCoin";

describe("isNotificationCoin", () => {
  it("接纳 perp / HIP-3 / spot / outcome 形状，拒绝路径注入与超长", () => {
    for (const coin of ["BTC", "kPEPE", "xyz:BRK.B", "@107", "PURR/USDC", "#12"])
      expect(isNotificationCoin(coin)).toBe(true);
    for (const coin of ["../../trade", "BTC/USD", "", "a".repeat(101), 1])
      expect(isNotificationCoin(coin)).toBe(false);
  });
});
