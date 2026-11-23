import { describe, expect, it } from "vitest";

import { testnetWriteNetworkViolation } from "./testnetWriteSafety";

describe("testnetWriteNetworkViolation", () => {
  it.each([
    "https://api.hyperliquid.xyz/info",
    "https://api-ui.hyperliquid.xyz/info",
    "https://app.hyperliquid.xyz/trade/BTC",
    "https://sigla.pro/en-US/trade/BTC",
    "wss://api.hyperliquid.xyz/ws",
  ])("阻断已知 mainnet host：%s", (url) => {
    expect(testnetWriteNetworkViolation(url)).toContain("mainnet host");
  });

  it("阻断任何发往非 testnet API 的 /exchange", () => {
    expect(testnetWriteNetworkViolation("https://preview.example.com/exchange")).toContain(
      "/exchange 只能发往",
    );
  });

  it("放行 Hyperliquid testnet /exchange 与普通静态资源", () => {
    expect(
      testnetWriteNetworkViolation("https://api.hyperliquid-testnet.xyz/exchange"),
    ).toBeUndefined();
    expect(testnetWriteNetworkViolation("https://testnet.sigla.pro/assets/app.js")).toBeUndefined();
  });
});
