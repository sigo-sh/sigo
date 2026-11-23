import { describe, expect, it } from "vitest";

import { resolveTradeSurfaceKindFromPathname } from "./resolveTradeSurface";

describe("resolveTradeSurfaceKindFromPathname", () => {
  it("为全局 Header 从 trade pathname 解析 kind", () => {
    expect(resolveTradeSurfaceKindFromPathname("/en-US/trade/ETH")).toBe("perp");
    expect(resolveTradeSurfaceKindFromPathname("/en-US/trade/PURR/USDC")).toBe("spot");
    expect(
      resolveTradeSurfaceKindFromPathname(
        "/en-US/trade/txyz:tennessee-titans-v-baltimore-ravens-total-465-over",
      ),
    ).toBe("outcome");
    expect(resolveTradeSurfaceKindFromPathname("/en-US/portfolio")).toBeNull();
  });
});
