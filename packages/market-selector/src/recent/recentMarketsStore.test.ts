import { beforeEach, describe, expect, it } from "vitest";

import type { MarketSelectorStorage } from "../storage";
import {
  clearRecentMarkets,
  configureRecentMarketsStorage,
  RECENT_MARKETS_LIMIT,
  RECENT_MARKETS_STORAGE_KEY,
  recentMarketKeysSnapshot,
  recordRecentMarket,
} from "./recentMarketsStore";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: MarketSelectorStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
  return { storage, data };
}

describe("recent markets", () => {
  beforeEach(() => {
    configureRecentMarketsStorage(memoryStorage().storage);
  });

  it("最近打开的排最前，重复打开挪到最前不重复", () => {
    recordRecentMarket("ETH");
    recordRecentMarket("PURR/USDC");
    recordRecentMarket("ETH");
    expect(recentMarketKeysSnapshot()).toEqual(["ETH", "PURR/USDC"]);
  });

  it(`最多留 ${String(RECENT_MARKETS_LIMIT)} 个`, () => {
    for (let index = 0; index < RECENT_MARKETS_LIMIT + 3; index += 1)
      recordRecentMarket(`C${String(index)}`);
    const keys = recentMarketKeysSnapshot();
    expect(keys).toHaveLength(RECENT_MARKETS_LIMIT);
    expect(keys[0]).toBe(`C${String(RECENT_MARKETS_LIMIT + 2)}`);
  });

  it("Clear 清空并落盘", () => {
    const { storage, data } = memoryStorage();
    configureRecentMarketsStorage(storage);
    recordRecentMarket("BTC");
    clearRecentMarkets();
    expect(recentMarketKeysSnapshot()).toEqual([]);
    expect(JSON.parse(data.get(RECENT_MARKETS_STORAGE_KEY) ?? "null")).toEqual({
      version: 1,
      keys: [],
    });
  });

  it("从 storage 恢复；坏数据回空", () => {
    configureRecentMarketsStorage(
      memoryStorage({
        [RECENT_MARKETS_STORAGE_KEY]: JSON.stringify({ version: 1, keys: ["SOL", 3, "ETH"] }),
      }).storage,
    );
    expect(recentMarketKeysSnapshot()).toEqual(["SOL", "ETH"]);
    configureRecentMarketsStorage(memoryStorage({ [RECENT_MARKETS_STORAGE_KEY]: "{oops" }).storage);
    expect(recentMarketKeysSnapshot()).toEqual([]);
  });

  it("异步恢复期间新打开的排在恢复出来的前面", async () => {
    const stored = JSON.stringify({ version: 1, keys: ["SOL", "ETH"] });
    let release: (value: string) => void = () => undefined;
    const pending = configureRecentMarketsStorage({
      getItem: () =>
        new Promise<string>((resolve) => {
          release = resolve;
        }),
      setItem: () => undefined,
      removeItem: () => undefined,
    });
    recordRecentMarket("ETH");
    release(stored);
    await pending;
    expect(recentMarketKeysSnapshot()).toEqual(["ETH", "SOL"]);
  });
});
