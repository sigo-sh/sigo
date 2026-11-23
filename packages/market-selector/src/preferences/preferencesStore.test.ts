// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { MarketSelectorStorage } from "../storage";
import { DEFAULT_MARKET_SELECTOR_PREFERENCES } from "./preferencesSchema";
import { MARKET_SELECTOR_STORAGE_KEY } from "./preferencesStorage";
import {
  configureMarketSelectorPreferencesStorage,
  marketSelectorPreferencesSnapshot,
  setMarketSelectorMainTab,
  setMarketSelectorSortPreset,
  setMarketSelectorStrict,
  setMarketSelectorSubTab,
} from "./preferencesStore";

function stored(preferences: Record<string, unknown>): string {
  return JSON.stringify({ version: 1, ...preferences });
}

function mapStorage(values: Map<string, string>): MarketSelectorStorage {
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

describe("market selector preference store", () => {
  it("同步 storage 在 configure 返回前完成恢复", () => {
    const values = new Map([[MARKET_SELECTOR_STORAGE_KEY, stored({ mainTab: "spot" })]]);
    expect(configureMarketSelectorPreferencesStorage(mapStorage(values))).toBeUndefined();
    expect(marketSelectorPreferencesSnapshot().mainTab).toBe("spot");
  });

  it("命令写回单 key；切一级 tab 保留各组子类", () => {
    const values = new Map<string, string>();
    configureMarketSelectorPreferencesStorage(mapStorage(values));

    setMarketSelectorMainTab("crypto");
    setMarketSelectorSubTab("crypto", "meme");
    setMarketSelectorMainTab("tradfi");
    setMarketSelectorSortPreset("losers");
    setMarketSelectorStrict(false);

    const expected = {
      ...DEFAULT_MARKET_SELECTOR_PREFERENCES,
      mainTab: "tradfi",
      subTabs: { ...DEFAULT_MARKET_SELECTOR_PREFERENCES.subTabs, crypto: "meme" },
      sortPreset: "losers",
      strict: false,
    };
    expect(marketSelectorPreferencesSnapshot()).toEqual(expected);
    expect(JSON.parse(values.get(MARKET_SELECTOR_STORAGE_KEY) ?? "{}")).toEqual({
      version: 1,
      ...expected,
    });
  });

  it("旧存量 `{ spotStrict: false }` 读出为 Strict 开；新写入只有 `strict`", () => {
    const values = new Map([
      [MARKET_SELECTOR_STORAGE_KEY, stored({ mainTab: "spot", spotStrict: false })],
    ]);
    configureMarketSelectorPreferencesStorage(mapStorage(values));
    expect(marketSelectorPreferencesSnapshot()).toEqual({
      ...DEFAULT_MARKET_SELECTOR_PREFERENCES,
      mainTab: "spot",
      strict: true,
    });

    setMarketSelectorStrict(false);
    const written = JSON.parse(values.get(MARKET_SELECTOR_STORAGE_KEY) ?? "{}") as object;
    expect(written).toHaveProperty("strict", false);
    expect(written).not.toHaveProperty("spotStrict");
  });

  it("异步 hydration 期间的用户写入优先于旧快照", async () => {
    let releaseRead: (() => void) | undefined;
    const barrier = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const hydration = configureMarketSelectorPreferencesStorage({
      getItem: async () => {
        await barrier;
        return stored({ mainTab: "crypto" });
      },
      setItem: async () => undefined,
      removeItem: async () => undefined,
    });

    setMarketSelectorMainTab("outcome");
    releaseRead?.();
    await hydration;

    expect(marketSelectorPreferencesSnapshot().mainTab).toBe("outcome");
  });

  it("storage 写入失败时仍保留当前会话状态", async () => {
    await configureMarketSelectorPreferencesStorage({
      getItem: async () => null,
      setItem: async () => {
        throw new Error("unavailable");
      },
      removeItem: async () => undefined,
    });

    expect(() => setMarketSelectorStrict(false)).not.toThrow();
    expect(marketSelectorPreferencesSnapshot().strict).toBe(false);
  });
});
