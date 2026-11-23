import { describe, expect, it } from "vitest";

import { resolvePerpLocator } from "./perpMarketLocator";

const UNIVERSE = ["BTC", "ETH", "kPEPE", "xyz:NVDA", "xyz:XYZ100"].map((coin) => ({ coin }));

describe("resolvePerpLocator —— perp 定位串规范化（ADR-0180）", () => {
  it.each([
    ["规范 coin", "BTC", "BTC", true],
    ["小写", "btc", "BTC", false],
    ["大小写敏感 coin", "kpepe", "kPEPE", false],
    ["大写化的大小写敏感 coin", "KPEPE", "kPEPE", false],
    ["规范大小写敏感 coin", "kPEPE", "kPEPE", true],
    ["-USD 后缀", "BTC-USD", "BTC", false],
    ["小写 -usdc 后缀", "eth-usdc", "ETH", false],
    ["HIP-3 universe 原样", "xyz:nvda", "xyz:NVDA", false],
    ["HIP-3 带后缀", "XYZ:NVDA-USD", "xyz:NVDA", false],
    ["首尾空白", " ETH ", "ETH", false],
  ] as const)("%s：%j → %j", (_case, raw, locator, isCanonical) => {
    expect(resolvePerpLocator(raw, UNIVERSE)).toEqual({
      market: { coin: locator },
      locator,
      isCanonical,
    });
  });

  it.each(["DOGE", "abc:NVDA", "", "-USD", "BTC/USDC"])("universe 中不存在 → null：%j", (raw) => {
    expect(resolvePerpLocator(raw, UNIVERSE)).toBeNull();
  });

  it("精确匹配优先于大小写折叠", () => {
    const markets = [{ coin: "kPEPE" }, { coin: "KPEPE" }];
    expect(resolvePerpLocator("KPEPE", markets)?.locator).toBe("KPEPE");
    expect(resolvePerpLocator("kpepe", markets)?.locator).toBe("kPEPE");
  });
});
