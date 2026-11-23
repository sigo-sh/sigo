// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { SpotMarket } from "../../../domain/entities/SpotMarket";
import { useSpotOrderBookPriceFormatterState } from "./useSpotOrderBookPriceFormatterState";

const mocks = vi.hoisted(() => ({ mid: null as string | null }));
vi.mock("./useSpotAssetCtx", () => ({
  useSpotAssetCtx: () => ({ midPx: mocks.mid, markPx: "90000" }),
}));
const purr = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "PURR/USDC",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "PURR",
  isCanonical: true,
  isStrict: true,
});
const hype = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "HYPE",
  isCanonical: true,
  isStrict: true,
});
beforeEach(() => {
  mocks.mid = null;
});

describe("spot 盘口市场显示精度", () => {
  it.each([
    [purr, "5.01", ["5.0100", "6.0000"], ["5.01", "6"]],
    [hype, "59.5", ["59.500", "69.000"], ["59.5", "69"]],
  ] as const)("%s 以 mid 绑定整列精度，粗档也保持尾零", (market, mid, expected, levels) => {
    mocks.mid = mid;
    const { result } = renderHook(() =>
      useSpotOrderBookPriceFormatterState(market, ACTIVE_MARKET_DATA_DEMAND),
    );
    expect(result.current.isReferencePriceReady).toBe(true);
    expect(levels.map(result.current.formatPrice)).toEqual(expected);
  });

  it("缺 mid 不拿 mark 兜底，mid 到达后才开放价格列", () => {
    const { result, rerender } = renderHook(() =>
      useSpotOrderBookPriceFormatterState(purr, ACTIVE_MARKET_DATA_DEMAND),
    );
    expect(result.current.isReferencePriceReady).toBe(false);
    mocks.mid = "5";
    rerender();
    expect(result.current.isReferencePriceReady).toBe(true);
    expect(result.current.formatPrice("6")).toBe("6.0000");
  });
});
