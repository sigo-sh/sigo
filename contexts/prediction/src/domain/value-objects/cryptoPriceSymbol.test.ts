import { describe, expect, it } from "vitest";

import { rtdsSymbolForTicker } from "./cryptoPriceSymbol";

describe("rtdsSymbolForTicker", () => {
  it.each([
    ["BTC", "btc/usd"],
    ["ETH", "eth/usd"],
    ["SOL", "sol/usd"],
    ["XRP", "xrp/usd"],
    ["DOGE", "doge/usd"],
    ["HYPE", "hype/usd"],
    ["BNB", "bnb/usd"],
  ])("%s → %s（逐个实测过有回填 + ~1Hz 增量）", (ticker, symbol) => {
    expect(rtdsSymbolForTicker(ticker)).toBe(symbol);
  });

  it("🔴 MSTR → null —— 有 updown 盘但**没有行情**（实测订阅后一帧不来）", () => {
    // 这条锁死「优雅退化是名册里的真实分支，不是假想场景」（US 31）。
    // 谁想「补全」它，先去把 mstr/usd 的订阅重测一遍。
    expect(rtdsSymbolForTicker("MSTR")).toBeNull();
  });

  it("认不出的 ticker / 缺 ticker → null（壳据此不显现价，页面其余完整）", () => {
    expect(rtdsSymbolForTicker("PEPE")).toBeNull();
    expect(rtdsSymbolForTicker("")).toBeNull();
    expect(rtdsSymbolForTicker(null)).toBeNull();
  });

  it("大小写不敏感——别让一个大小写差异静默变成「不支持」", () => {
    expect(rtdsSymbolForTicker("btc")).toBe("btc/usd");
    expect(rtdsSymbolForTicker("Btc")).toBe("btc/usd");
  });
});
