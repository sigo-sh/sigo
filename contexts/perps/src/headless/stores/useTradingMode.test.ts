// @vitest-environment node
// SIGLA-498：没有 Web Storage 的运行时（React Native：`window` 在但 `localStorage` 是 undefined）
// 里，per-coin 缓存的写入不得抛。这条 store 是改杠杆 / 切保证金模式受理后的乐观回写点——
// 它一抛，异常就冒到 `mutateAsync`，把已被 HL 受理的写报成失败。
import { afterEach, describe, expect, it } from "vitest";

import { tradingModeDeviceStorage, useTradingMode } from "./useTradingMode";

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function stubLocalStorage(value: unknown): void {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => value });
}

afterEach(() => {
  if (original) Object.defineProperty(globalThis, "localStorage", original);
});

describe("useTradingMode 的设备存储兜底", () => {
  it("localStorage 缺席（RN）时退回内存 storage，写入不抛", () => {
    stubLocalStorage(undefined);
    const storage = tradingModeDeviceStorage();

    expect(storage.getItem("perp-trading-mode")).toBeNull();
    expect(() => storage.setItem("perp-trading-mode", "{}")).not.toThrow();
  });

  it("取值本身就抛（隐私模式）时同样退回内存 storage", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("access denied");
      },
    });

    expect(() => tradingModeDeviceStorage().setItem("perp-trading-mode", "{}")).not.toThrow();
  });

  it("回写 per-coin 选择不抛，且状态照常更新", () => {
    expect(() =>
      useTradingMode.getState().setSelection("ETH", { leverage: 10, marginMode: "cross" }),
    ).not.toThrow();
    expect(useTradingMode.getState().byCoin["ETH"]).toEqual({ leverage: 10, marginMode: "cross" });
  });
});
