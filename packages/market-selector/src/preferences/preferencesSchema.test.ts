import { describe, expect, it } from "vitest";

import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  normalizeMarketSelectorPreferences,
  serializeMarketSelectorPreferences,
  withMainTab,
  withStrict,
  withSubTab,
} from "./preferencesSchema";

describe("market selector preference schema", () => {
  it("首次默认 = All + volume，Strict 开", () => {
    expect(DEFAULT_MARKET_SELECTOR_PREFERENCES).toEqual({
      mainTab: "all",
      subTabs: { crypto: "all", tradfi: "all", spot: "all", outcome: "all" },
      sortPreset: "volume",
      strict: true,
    });
  });

  it("往返：序列化带 version 1，读回原值", () => {
    const preferences = {
      mainTab: "tradfi",
      subTabs: { crypto: "defi", tradfi: "preipo", spot: "USDH", outcome: "crypto" },
      sortPreset: "openInterest",
      strict: false,
    } as const;
    const serialized = serializeMarketSelectorPreferences(preferences);
    expect(JSON.parse(serialized)).toEqual({ version: 1, ...preferences });
    expect(normalizeMarketSelectorPreferences(JSON.parse(serialized))).toEqual(preferences);
  });

  it("不是对象、缺 version、version 不是 1 → 整体回首次默认", () => {
    for (const candidate of [
      null,
      "all",
      [],
      { mainTab: "crypto" },
      { version: 2, mainTab: "crypto" },
    ]) {
      expect(normalizeMarketSelectorPreferences(candidate)).toEqual(
        DEFAULT_MARKET_SELECTOR_PREFERENCES,
      );
    }
  });

  it("结构对但个别字段非法 → 该字段回默认，其余保留（含旧 10 tab 取值）", () => {
    expect(
      normalizeMarketSelectorPreferences({
        version: 1,
        mainTab: "hip-3",
        subTabs: { crypto: "gaming", tradfi: "rates", spot: "<script>", outcome: 42 },
        sortPreset: "lastPrice",
        strict: "false",
      }),
    ).toEqual({
      ...DEFAULT_MARKET_SELECTOR_PREFERENCES,
      subTabs: { ...DEFAULT_MARKET_SELECTOR_PREFERENCES.subTabs, crypto: "gaming" },
    });
  });

  it("旧存量 `spotStrict` 被忽略：读不到 `strict` 即回默认开，其余字段保留", () => {
    expect(
      normalizeMarketSelectorPreferences({
        version: 1,
        mainTab: "spot",
        subTabs: { spot: "USDH" },
        sortPreset: "losers",
        spotStrict: false,
      }),
    ).toEqual({
      ...DEFAULT_MARKET_SELECTOR_PREFERENCES,
      mainTab: "spot",
      subTabs: { ...DEFAULT_MARKET_SELECTOR_PREFERENCES.subTabs, spot: "USDH" },
      sortPreset: "losers",
      strict: true,
    });
  });

  it("Strict 是跨 tab 的单一值：切一级 tab 不改它", () => {
    const relaxed = withStrict(withMainTab(DEFAULT_MARKET_SELECTOR_PREFERENCES, "spot"), false);
    expect(withMainTab(relaxed, "all").strict).toBe(false);
    expect(withMainTab(withStrict(relaxed, true), "spot").strict).toBe(true);
  });

  it("切一级 tab 不重置各组子类；非法子类值被忽略", () => {
    const withDefi = withSubTab(DEFAULT_MARKET_SELECTOR_PREFERENCES, "crypto", "defi");
    expect(withMainTab(withDefi, "spot").subTabs.crypto).toBe("defi");
    expect(withSubTab(withDefi, "tradfi", "rates")).toBe(withDefi);
    expect(withSubTab(withDefi, "spot", "USDT").subTabs.spot).toBe("USDT");
  });
});
