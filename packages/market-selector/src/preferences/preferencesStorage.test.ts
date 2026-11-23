import { afterEach, describe, expect, it, vi } from "vitest";

import type { MarketSelectorStorage } from "../storage";
import { LEGACY_MARKET_SELECTOR_STORAGE_KEYS } from "./legacyKeyCleanup";
import { DEFAULT_MARKET_SELECTOR_PREFERENCES } from "./preferencesSchema";
import {
  createMarketSelectorPreferencePersistence,
  MARKET_SELECTOR_STORAGE_KEY,
} from "./preferencesStorage";

afterEach(() => vi.restoreAllMocks());

function memoryStorage(initial: Readonly<Record<string, string>> = {}): {
  readonly storage: MarketSelectorStorage;
  readonly values: Map<string, string>;
} {
  const values = new Map(Object.entries(initial));
  return {
    values,
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    },
  };
}

const LEGACY_VALUES = Object.fromEntries(
  LEGACY_MARKET_SELECTOR_STORAGE_KEYS.map((key) => [key, "legacy"]),
);

describe("market selector single-key storage", () => {
  it("只写一个 key：sigla.market-selector.v1", () => {
    const { storage, values } = memoryStorage();
    const persistence = createMarketSelectorPreferencePersistence(storage);

    persistence.save({ ...DEFAULT_MARKET_SELECTOR_PREFERENCES, mainTab: "outcome" });

    expect([...values.keys()]).toEqual([MARKET_SELECTOR_STORAGE_KEY]);
    expect(JSON.parse(values.get(MARKET_SELECTOR_STORAGE_KEY) ?? "{}")).toMatchObject({
      version: 1,
      mainTab: "outcome",
    });
  });

  it("首次加载（新 key 不存在）：旧值不映射，7 个旧 key 全部 removeItem", () => {
    const { storage, values } = memoryStorage({ ...LEGACY_VALUES, unrelated: "keep" });

    expect(createMarketSelectorPreferencePersistence(storage).load()).toEqual(
      DEFAULT_MARKET_SELECTOR_PREFERENCES,
    );
    expect(LEGACY_MARKET_SELECTOR_STORAGE_KEYS).toHaveLength(7);
    expect([...values.keys()]).toEqual(["unrelated"]);
  });

  it("新 key 已存在：读回偏好，不再碰旧 key", () => {
    const removeItem = vi.fn();
    const stored = JSON.stringify({ version: 1, mainTab: "crypto", sortPreset: "gainers" });
    const persistence = createMarketSelectorPreferencePersistence({
      getItem: (key) => (key === MARKET_SELECTOR_STORAGE_KEY ? stored : null),
      setItem: () => undefined,
      removeItem,
    });

    expect(persistence.load()).toEqual({
      ...DEFAULT_MARKET_SELECTOR_PREFERENCES,
      mainTab: "crypto",
      sortPreset: "gainers",
    });
    expect(removeItem).not.toHaveBeenCalled();
  });

  it("坏 JSON 回首次默认", () => {
    const { storage } = memoryStorage({ [MARKET_SELECTOR_STORAGE_KEY]: "{" });
    expect(createMarketSelectorPreferencePersistence(storage).load()).toEqual(
      DEFAULT_MARKET_SELECTOR_PREFERENCES,
    );
  });

  it("异步 adapter：读写与清理失败都不向调用方抛出", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = createMarketSelectorPreferencePersistence({
      getItem: async () => {
        throw new Error("read failed");
      },
      setItem: async () => {
        throw new Error("write failed");
      },
      removeItem: async () => {
        throw new Error("remove failed");
      },
    });

    await expect(failing.load()).resolves.toEqual(DEFAULT_MARKET_SELECTOR_PREFERENCES);
    await expect(failing.save(DEFAULT_MARKET_SELECTOR_PREFERENCES)).resolves.toBeUndefined();
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("storage read failed"),
      expect.any(Error),
    );
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("storage write failed"),
      expect.any(Error),
    );

    const removeFailing = createMarketSelectorPreferencePersistence({
      getItem: async () => null,
      setItem: async () => undefined,
      removeItem: async () => {
        throw new Error("remove failed");
      },
    });
    await expect(removeFailing.load()).resolves.toEqual(DEFAULT_MARKET_SELECTOR_PREFERENCES);
  });
});
