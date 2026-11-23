// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_TRADE_COIN } from "./appEntry";
import {
  forgetTradeMarket,
  LAST_TRADE_MARKET_STORAGE_KEY,
  lastTradeLink,
  readLastTradeMarket,
  rememberTradeMarket,
  subscribeLastTradeMarket,
} from "./lastTradeMarket";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("lastTradeMarket —— 「上次访问的交易市场」导航记忆（SIGLA-1089）", () => {
  it("无记录 → 回落 DEFAULT_TRADE_COIN", () => {
    expect(readLastTradeMarket()).toBe(DEFAULT_TRADE_COIN);
    expect(lastTradeLink("zh-CN")).toEqual({
      to: "/$locale/trade/$",
      params: { locale: "zh-CN", _splat: DEFAULT_TRADE_COIN },
    });
  });

  it("写入后落盘（跨刷新存活）；spot / HIP-3 / outcome slug 逐字保留", () => {
    for (const coin of ["PURR/USDC", "xyz:SPCX", "btc-above-100k-yes", "BTC"]) {
      rememberTradeMarket(coin);
      expect(window.localStorage.getItem(LAST_TRADE_MARKET_STORAGE_KEY)).toBe(coin);
      expect(readLastTradeMarket()).toBe(coin);
    }
    expect(lastTradeLink("en-US").params).toEqual({ locale: "en-US", _splat: "BTC" });
  });

  it.each([
    ["空串", ""],
    ["含空白", "PURR /USDC"],
    ["前导斜杠", "/portfolio"],
    ["路径穿越", "../portfolio"],
    ["中段穿越", "PURR/../../portfolio"],
    ["超长", "A".repeat(129)],
  ])("坏值（%s）→ 回落 DEFAULT_TRADE_COIN，且写不进去", (_, bad) => {
    window.localStorage.setItem(LAST_TRADE_MARKET_STORAGE_KEY, bad);
    expect(readLastTradeMarket()).toBe(DEFAULT_TRADE_COIN);

    window.localStorage.setItem(LAST_TRADE_MARKET_STORAGE_KEY, "BTC");
    rememberTradeMarket(bad);
    expect(readLastTradeMarket()).toBe("BTC");
  });

  it("storage 抛错（隐私模式）→ 读回落 DEFAULT_TRADE_COIN、写不崩", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(readLastTradeMarket()).toBe(DEFAULT_TRADE_COIN);
    expect(() => {
      rememberTradeMarket("BTC");
    }).not.toThrow();
  });

  it("forget：只在记忆正是该市场时清除（回落 ETH）并通知；别的市场不动", () => {
    rememberTradeMarket("expired-outcome-slug");
    const listener = vi.fn();
    const unsubscribe = subscribeLastTradeMarket(listener);

    forgetTradeMarket("other-slug");
    expect(readLastTradeMarket()).toBe("expired-outcome-slug");
    expect(listener).not.toHaveBeenCalled();

    forgetTradeMarket("expired-outcome-slug");
    expect(readLastTradeMarket()).toBe(DEFAULT_TRADE_COIN);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it("值变化通知订阅者；同值写入不通知", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLastTradeMarket(listener);

    rememberTradeMarket("BTC");
    expect(listener).toHaveBeenCalledTimes(1);
    rememberTradeMarket("BTC");
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    rememberTradeMarket("SOL");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("其他标签页改写（storage 事件）也通知订阅者", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLastTradeMarket(listener);

    window.dispatchEvent(new StorageEvent("storage", { key: LAST_TRADE_MARKET_STORAGE_KEY }));
    window.dispatchEvent(new StorageEvent("storage", { key: "unrelated" }));
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });
});
