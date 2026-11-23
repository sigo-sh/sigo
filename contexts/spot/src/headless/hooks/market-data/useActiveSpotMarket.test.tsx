import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  activeSpotMarketStore,
  DEFAULT_SPOT_COIN,
  selectSpotMarket,
} from "../../../application/market/activeSpotMarketStore";
import { SpotMarket } from "../../../domain/entities/SpotMarket";
import { useActiveSpotMarketReconciler } from "./useActiveSpotMarket";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  markets: [] as ReadonlyArray<SpotMarket>,
  isLoading: false,
}));

vi.mock("./useSpotMarkets", () => ({
  useSpotMarkets: () => ({
    markets: mocks.markets,
    isLoading: mocks.isLoading,
  }),
}));

function market(name: string, assetIndex: number, baseDisplayName?: string): SpotMarket {
  return new SpotMarket({
    name,
    ...(baseDisplayName === undefined ? {} : { baseDisplayName }),
    quote: "USDC",
    tokenIdx: assetIndex,
    quoteTokenIdx: 0,
    assetIndex,
    wsCoin: `@${assetIndex}`,
    szDecimals: 2,
    tokenId: `0x${assetIndex}`,
    isCanonical: false,
    isStrict: true,
  });
}

describe("useActiveSpotMarketReconciler", () => {
  beforeEach(() => {
    mocks.isLoading = false;
    mocks.markets = [market("HYPE", 107), market("PURR", 0)];
  });

  afterEach(() => {
    selectSpotMarket(DEFAULT_SPOT_COIN, { replace: true });
  });

  it("当前网络不存在 deeplink pair 时回落 canonical Spot，不触碰 Perps", () => {
    selectSpotMarket("MISSING/USDC");
    const { unmount } = renderHook(() => useActiveSpotMarketReconciler());

    expect(activeSpotMarketStore.getState()).toEqual({
      coin: "HYPE/USDC",
      intent: "replace",
    });
    unmount();
  });

  it("网络没有 HYPE 时安全回落该网络首个 Spot market", () => {
    mocks.markets = [market("PURR", 0)];
    selectSpotMarket("@999999");
    const { unmount } = renderHook(() => useActiveSpotMarketReconciler());

    expect(activeSpotMarketStore.getState().coin).toBe("PURR/USDC");
    unmount();
  });

  it("L1 名旧链接 → replace 成显示名规范定位串（TZERO/USDC → USDT/USDC）", () => {
    mocks.markets = [market("HYPE", 107), market("TZERO", 1115, "USDT")];
    selectSpotMarket("TZERO/USDC");
    const { unmount } = renderHook(() => useActiveSpotMarketReconciler());

    expect(activeSpotMarketStore.getState()).toEqual({ coin: "USDT/USDC", intent: "replace" });
    unmount();
  });

  it("规范定位串（撞车输家 @NNN）原样保留，不改写", () => {
    mocks.markets = [
      market("HYPE", 107),
      market("UENA", 1269, "ENA"),
      market("UUENA", 1357, "ENA"),
    ];
    selectSpotMarket("@1269");
    const { unmount } = renderHook(() => useActiveSpotMarketReconciler());

    expect(activeSpotMarketStore.getState()).toEqual({ coin: "@1269", intent: "push" });
    unmount();
  });
});
