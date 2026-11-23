import { describe, expect, it, vi } from "vitest";

import { DEFAULT_MARKET_SELECTOR_PREFERENCES } from "@sigla/market-selector";

// 只测纯函数：useMarketList 模块里的数据 hook 链不在本文件的关心范围。
vi.mock("../navigation/screenDemandContext", () => ({ useScreenDemand: () => "live" }));

const { resolveMobilePreferences } = await import("./useMarketList");

describe("resolveMobilePreferences", () => {
  it("存量 OI 预设当轮按 volume 排（mobile 表头无 OI 入口），其余预设原样", () => {
    const oi = {
      ...DEFAULT_MARKET_SELECTOR_PREFERENCES,
      mainTab: "crypto" as const,
      sortPreset: "openInterest" as const,
    };
    expect(resolveMobilePreferences(oi)).toMatchObject({
      mainTab: "crypto",
      sortPreset: "volume",
    });
    const losers = { ...DEFAULT_MARKET_SELECTOR_PREFERENCES, sortPreset: "losers" as const };
    expect(resolveMobilePreferences(losers).sortPreset).toBe("losers");
  });
});
