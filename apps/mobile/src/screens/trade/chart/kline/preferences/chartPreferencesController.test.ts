import { describe, expect, it, vi } from "vitest";

import { createChartPreferencesController } from "./chartPreferencesController";
import type { MobileChartPreferencesStorage } from "./mobileChartPreferences";

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve: (value) => {
      if (resolvePromise === undefined) throw new Error("Deferred promise is not initialized");
      resolvePromise(value);
    },
  };
}

describe("mobile chart preferences controller", () => {
  it("hydrate 完成前不发布可交互偏好，完成后一次性发布恢复值", async () => {
    const persisted = {
      resolution: "60" as const,
      chartType: "line" as const,
      indicatorIds: ["Moving Average", "MACD"],
    };
    const load = createDeferred<typeof persisted>();
    const storage: MobileChartPreferencesStorage = {
      load: () => load.promise,
      save: vi.fn().mockResolvedValue(true),
    };
    const controller = createChartPreferencesController(storage);
    const listener = vi.fn();
    controller.subscribe(listener);

    const hydration = controller.hydrate();
    expect(controller.getSnapshot().isHydrated).toBe(false);
    expect(storage.save).not.toHaveBeenCalled();

    load.resolve(persisted);
    await hydration;

    expect(controller.getSnapshot()).toEqual({ isHydrated: true, preferences: persisted });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it("周期、类型与指标变更都覆盖同一份最新存档", async () => {
    const storage: MobileChartPreferencesStorage = {
      load: vi.fn().mockResolvedValue({
        resolution: "15",
        chartType: "candles",
        indicatorIds: [],
      }),
      save: vi.fn().mockResolvedValue(true),
    };
    const controller = createChartPreferencesController(storage);
    await controller.hydrate();

    controller.setResolution("60");
    controller.setChartType("line");
    controller.setIndicatorIds(["Moving Average", "MACD"]);
    await controller.flush();

    expect(storage.save).toHaveBeenNthCalledWith(1, {
      resolution: "60",
      chartType: "candles",
      indicatorIds: [],
    });
    expect(storage.save).toHaveBeenNthCalledWith(2, {
      resolution: "60",
      chartType: "line",
      indicatorIds: [],
    });
    expect(storage.save).toHaveBeenNthCalledWith(3, {
      resolution: "60",
      chartType: "line",
      indicatorIds: ["Moving Average", "MACD"],
    });
  });
});
