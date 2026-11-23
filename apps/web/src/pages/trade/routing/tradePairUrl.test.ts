import { describe, expect, it } from "vitest";

import { DEFAULT_TRADE_COIN } from "@/platform/routing/appEntry";

import { buildTradeUrl, DEFAULT_TRADE_URL, parseTradeCoin } from "./tradePairUrl";

describe("buildTradeUrl — coin 直载 URL（裸 coin，对齐 HL）", () => {
  it("perp 裸 coin → /trade/{coin}", () => {
    expect(buildTradeUrl("BTC")).toBe("/trade/BTC");
    expect(buildTradeUrl("ETH")).toBe("/trade/ETH");
  });

  it("spot / HIP-3 coin verbatim：/ 与 : 原样保留（逐字镜像 HL）", () => {
    expect(buildTradeUrl("PURR/USDC")).toBe("/trade/PURR/USDC");
    expect(buildTradeUrl("xyz:SPCX")).toBe("/trade/xyz:SPCX");
  });
});

describe("parseTradeCoin — splat → coin（lenient，合法性归 owning context）", () => {
  it("裸 coin splat → coin 原文", () => {
    expect(parseTradeCoin("BTC")).toBe("BTC");
    expect(parseTradeCoin("ETH")).toBe("ETH");
  });

  it("lenient：spot / HIP-3 / 小写 k 前缀全放行（旧 parsePair 误拒的）", () => {
    expect(parseTradeCoin("PURR/USDC")).toBe("PURR/USDC"); // spot 斜杠
    expect(parseTradeCoin("xyz:SPCX")).toBe("xyz:SPCX"); // HIP-3 冒号
    expect(parseTradeCoin("kPEPE")).toBe("kPEPE"); // 小写 k 前缀（HL 千倍币）
    expect(parseTradeCoin("1000PEPE")).toBe("1000PEPE");
  });

  it("空 / 空白 / nullish → null（仅此为非法）", () => {
    expect(parseTradeCoin("")).toBeNull();
    expect(parseTradeCoin("   ")).toBeNull();
    expect(parseTradeCoin(undefined)).toBeNull();
    expect(parseTradeCoin(null)).toBeNull();
  });
});

describe("常量", () => {
  it("默认值正确（裸 coin URL）", () => {
    expect(DEFAULT_TRADE_COIN).toBe("ETH");
    expect(DEFAULT_TRADE_URL).toBe("/trade/ETH");
  });
});
