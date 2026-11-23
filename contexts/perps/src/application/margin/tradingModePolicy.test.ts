import { describe, expect, expectTypeOf, it } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position, type MarginMode } from "../../domain/entities/Position";
import {
  assessMarginModeSwitch,
  resolveTradingMode,
  type AssessMarginModeSwitchInput,
  type TradingModeSelection,
} from "./tradingModePolicy";

function market(over: Partial<{ maxLeverage: number; onlyIsolated: boolean }> = {}): PerpMarket {
  return new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage: over.maxLeverage ?? 50,
    onlyIsolated: over.onlyIsolated ?? false,
    isDelisted: false,
  });
}

function position(
  over: Partial<{ leverage: number; marginMode: MarginMode; signedSize: number }> = {},
): Position {
  return new Position({
    coin: "BTC",
    signedSize: over.signedSize ?? 1,
    entryPrice: 30_000,
    leverage: over.leverage ?? 5,
    marginMode: over.marginMode ?? "isolated",
  });
}

describe("resolveTradingMode", () => {
  it("activeAssetData 权威态覆盖无持仓 coin 的旧缓存", () => {
    const authoritative: TradingModeSelection = { leverage: 10, marginMode: "cross" };
    const r = resolveTradingMode({
      market: market(),
      authoritative,
      cached: { leverage: 7, marginMode: "isolated" },
    });

    expect(r).toEqual({ leverage: 10, marginMode: "cross", isAuthoritative: true });
  });

  it("activeAssetData 权威态覆盖旧持仓投影", () => {
    const r = resolveTradingMode({
      market: market(),
      authoritative: { leverage: 8, marginMode: "isolated" },
      position: position({ leverage: 6, marginMode: "cross" }),
    });

    expect(r).toEqual({ leverage: 8, marginMode: "isolated", isAuthoritative: true });
  });

  it("activeAssetData 尚未就绪时显式标记为非权威", () => {
    const r = resolveTradingMode({
      market: market(),
      cached: { leverage: 7, marginMode: "isolated" },
    });

    expect(r.isAuthoritative).toBe(false);
  });

  it("无持仓无缓存 → 默认 cross + 默认杠杆（钳到 maxLeverage）", () => {
    const r = resolveTradingMode({ market: market({ maxLeverage: 50 }) });
    expect(r.marginMode).toBe("cross");
    expect(r.leverage).toBe(20);
  });

  it("默认杠杆超过 maxLeverage → 钳到 maxLeverage", () => {
    const r = resolveTradingMode({ market: market({ maxLeverage: 3 }) });
    expect(r.leverage).toBe(3);
  });

  it("有缓存无持仓 → 采用缓存值（钳到 maxLeverage）", () => {
    const r = resolveTradingMode({
      market: market({ maxLeverage: 10 }),
      cached: { leverage: 25, marginMode: "isolated" },
    });
    expect(r.marginMode).toBe("isolated");
    expect(r.leverage).toBe(10);
  });

  it("有持仓 → Position 权威覆盖缓存", () => {
    const r = resolveTradingMode({
      market: market({ maxLeverage: 50 }),
      cached: { leverage: 25, marginMode: "cross" },
      position: position({ leverage: 7, marginMode: "isolated" }),
    });
    expect(r.marginMode).toBe("isolated");
    expect(r.leverage).toBe(7);
  });

  it("持仓为 flat（已平）→ 不覆盖，回落缓存", () => {
    const r = resolveTradingMode({
      market: market({ maxLeverage: 50 }),
      cached: { leverage: 12, marginMode: "cross" },
      position: position({ signedSize: 0, leverage: 7, marginMode: "isolated" }),
    });
    expect(r.marginMode).toBe("cross");
    expect(r.leverage).toBe(12);
  });

  it("onlyIsolated market → marginMode 强制 isolated", () => {
    const r = resolveTradingMode({
      market: market({ onlyIsolated: true }),
      cached: { leverage: 5, marginMode: "cross" },
    });
    expect(r.marginMode).toBe("isolated");
  });
});

describe("assessMarginModeSwitch", () => {
  it("无持仓非 onlyIsolated → 可切换，挂单不属于切换约束", () => {
    expectTypeOf<AssessMarginModeSwitchInput>().not.toHaveProperty("openOrderCount");
    const r = assessMarginModeSwitch({ market: market() });
    expect(r.disabled).toBe(false);
    expect(r.reason).toBeNull();
  });

  it("onlyIsolated market → 禁用，reason=onlyIsolated", () => {
    const r = assessMarginModeSwitch({ market: market({ onlyIsolated: true }) });
    expect(r.disabled).toBe(true);
    expect(r.reason).toBe("onlyIsolated");
  });

  it("有持仓 → 禁用，reason=hasPosition", () => {
    const r = assessMarginModeSwitch({ market: market(), position: position() });
    expect(r.disabled).toBe(true);
    expect(r.reason).toBe("hasPosition");
  });

  it("flat 持仓不算持仓 → 可切换", () => {
    const r = assessMarginModeSwitch({
      market: market(),
      position: position({ signedSize: 0 }),
    });
    expect(r.disabled).toBe(false);
  });

  it("reason 优先级：onlyIsolated > hasPosition", () => {
    const r = assessMarginModeSwitch({
      market: market({ onlyIsolated: true }),
      position: position(),
    });
    expect(r.reason).toBe("onlyIsolated");
  });
});
