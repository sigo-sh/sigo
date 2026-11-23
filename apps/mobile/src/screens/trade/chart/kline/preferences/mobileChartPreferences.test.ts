import { describe, expect, it, vi } from "vitest";

import {
  CHART_PREFERENCES_STORAGE_KEY,
  createMobileChartPreferencesStorage,
  DEFAULT_CHART_PREFERENCES,
  type MobileChartPreferencesStringStorage,
} from "./mobileChartPreferences";

function memoryStorage(
  initial?: string,
): MobileChartPreferencesStringStorage & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set(CHART_PREFERENCES_STORAGE_KEY, initial);
  return {
    values,
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value);
    },
  };
}

describe("mobile chart preference storage", () => {
  it("无存档时恢复 15m、Candles 与常驻 VOLUME 副图", async () => {
    const storage = createMobileChartPreferencesStorage(memoryStorage());

    await expect(storage.load()).resolves.toEqual(DEFAULT_CHART_PREFERENCES);
    expect(DEFAULT_CHART_PREFERENCES.indicatorIds).toEqual(["Volume"]);
  });

  it("用单一设备级 key 保存并恢复周期、类型与任意稳定指标 ID", async () => {
    const backend = memoryStorage();
    const storage = createMobileChartPreferencesStorage(backend);
    const preferences = {
      resolution: "60" as const,
      chartType: "line" as const,
      indicatorIds: ["Moving Average", "MACD"],
    };

    await expect(storage.save(preferences)).resolves.toBe(true);
    await expect(storage.load()).resolves.toEqual(preferences);
    expect([...backend.values.keys()]).toEqual([CHART_PREFERENCES_STORAGE_KEY]);
  });

  it("版本正确时逐字段降级，并保留其余合法字段", async () => {
    const backend = memoryStorage(
      JSON.stringify({
        version: 2,
        resolution: "not-a-resolution",
        chartType: "line",
        indicatorIds: ["MACD", 42, "", "MACD", "Retired Study"],
      }),
    );
    const storage = createMobileChartPreferencesStorage(backend);

    await expect(storage.load()).resolves.toEqual({
      resolution: "15",
      chartType: "line",
      indicatorIds: ["MACD", "Retired Study"],
    });
  });

  it.each(["{bad-json", JSON.stringify({ version: 99 }), JSON.stringify({ version: 1 })])(
    "坏 JSON 或过旧 / 未知 schema 安全降级：%s",
    async (raw) => {
      const storage = createMobileChartPreferencesStorage(memoryStorage(raw));

      await expect(storage.load()).resolves.toEqual(DEFAULT_CHART_PREFERENCES);
    },
  );

  it("存储读写不可用时不抛错并回落默认值", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unavailable: MobileChartPreferencesStringStorage = {
      getItem: async () => Promise.reject(new Error("read unavailable")),
      setItem: async () => Promise.reject(new Error("write unavailable")),
    };
    const storage = createMobileChartPreferencesStorage(unavailable);

    await expect(storage.load()).resolves.toEqual(DEFAULT_CHART_PREFERENCES);
    await expect(storage.save(DEFAULT_CHART_PREFERENCES)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
