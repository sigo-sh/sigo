// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  configureTradeSettingsStorage,
  setMaxSlippageBps,
  tradeSettingsStore,
  type TradeSettingsStorage,
} from "./tradeSettingsStore";

function createMemoryStorage(seed: Record<string, string> = {}): TradeSettingsStorage {
  const values = new Map(Object.entries(seed));
  return {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value);
    },
    removeItem: async (key) => {
      values.delete(key);
    },
  };
}

describe("trade settings storage seam", () => {
  beforeEach(() => {
    tradeSettingsStore.getState().resetTab("layout", "testnet");
    tradeSettingsStore.getState().resetTab("feature", "testnet");
  });

  it("从异步平台 adapter 恢复，并在完成前显式保持未 hydrated", async () => {
    let releaseRead: (() => void) | undefined;
    const readBarrier = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const persisted = JSON.stringify({ state: { maxSlippageBps: 321 }, version: 0 });
    const storage: TradeSettingsStorage = {
      getItem: async () => {
        await readBarrier;
        return persisted;
      },
      setItem: async () => undefined,
      removeItem: async () => undefined,
    };

    const hydration = configureTradeSettingsStorage(storage);
    expect(tradeSettingsStore.getState().hydrated).toBe(false);

    releaseRead?.();
    await hydration;

    expect(tradeSettingsStore.getState()).toMatchObject({ hydrated: true, maxSlippageBps: 321 });
  });

  it("切换 adapter 后的写入只落当前平台 storage", async () => {
    const first = createMemoryStorage();
    const secondSetItem = vi.fn(async () => undefined);
    const second: TradeSettingsStorage = {
      getItem: async () => null,
      setItem: secondSetItem,
      removeItem: async () => undefined,
    };
    await configureTradeSettingsStorage(first);
    await configureTradeSettingsStorage(second);

    setMaxSlippageBps(456);

    expect(secondSetItem).toHaveBeenCalled();
  });

  it("恢复时规范化所有已知脏字段，并把修复后的状态写回同一 adapter", async () => {
    const setItem = vi.fn(async () => undefined);
    const storage: TradeSettingsStorage = {
      getItem: async () =>
        JSON.stringify({
          state: {
            layoutSide: "up",
            colorPreference: "neon",
            soundEnabled: "yes",
            quickOrderFloatingPosition: { x: "bad", y: 2 },
          },
          version: 0,
        }),
      setItem,
      removeItem: async () => undefined,
    };

    await configureTradeSettingsStorage(storage);

    expect(tradeSettingsStore.getState()).toMatchObject({
      layoutSide: "right",
      colorPreference: "classic",
      soundEnabled: false,
      quickOrderFloatingPosition: { x: 16, y: 46 },
      hydrated: true,
    });
    expect(setItem).toHaveBeenCalled();
  });
});
