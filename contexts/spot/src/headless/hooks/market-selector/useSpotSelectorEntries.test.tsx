// @vitest-environment jsdom
/** useSpotSelectorEntries（ADR-0179）：entries + 计价币 chip 文案；失焦冻结、从未就绪如实报 loading。 */
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import { SpotMarket } from "../../../domain/entities/SpotMarket";
import { useSpotSelectorEntries } from "./useSpotSelectorEntries";

const mocks = vi.hoisted(() => ({
  markets: [] as unknown[],
  ctxs: new Map<string, unknown>(),
  favorites: [] as string[],
}));

vi.mock("../market-data/useSpotMarketsAndCtxs", () => ({
  useSpotMarketsAndCtxs: () => ({ markets: mocks.markets, ctxs: mocks.ctxs, isLoading: false }),
}));
vi.mock("../../stores/spotFavorites", () => ({ useSpotFavorites: () => mocks.favorites }));

const HYPE = new SpotMarket({
  name: "HYPE",
  quote: "USDT0",
  quoteTokenIdx: 268,
  wsCoin: "@5",
  tokenIdx: 1,
  assetIndex: 5,
  szDecimals: 2,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: false,
  isStrict: true,
  quoteDisplayName: "USDT",
});

function ctx(markPx: string) {
  return {
    coin: "@5",
    markPx,
    prevDayPx: "16",
    dayNtlVlm: "800",
    circulatingSupply: "100",
    midPx: null,
  };
}

function mount(initialDemand: MarketDataDemand) {
  return renderHook(({ demand }: { demand: MarketDataDemand }) => useSpotSelectorEntries(demand), {
    initialProps: { demand: initialDemand },
  });
}

beforeEach(() => {
  mocks.markets = [HYPE];
  mocks.ctxs = new Map([["@5", ctx("20")]]);
  mocks.favorites = [];
});

describe("useSpotSelectorEntries", () => {
  it("entries 带定位串；quoteLabels 是 L1 名 → 显示名", () => {
    const { result } = mount(ACTIVE_MARKET_DATA_DEMAND);

    expect(result.current.entries.map((entry) => entry.locator)).toEqual(["HYPE/USDT"]);
    expect(result.current.quoteLabels.get("USDT0")).toBe("USDT");
  });

  it("失焦冻结交回上一份快照；回焦追上最新", () => {
    const hook = mount(ACTIVE_MARKET_DATA_DEMAND);
    const before = hook.result.current.entries;

    mocks.ctxs = new Map([["@5", ctx("25")]]);
    hook.rerender({ demand: IDLE_MARKET_DATA_DEMAND });
    expect(hook.result.current.entries).toBe(before);

    hook.rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    expect(hook.result.current.entries[0]?.ticker.markPx?.toString()).toBe("25");
  });

  it("从未就绪过就失焦 ⇒ 空 entries + loading", () => {
    const { result } = mount(IDLE_MARKET_DATA_DEMAND);
    expect(result.current.entries).toEqual([]);
    expect(result.current.isLoading).toBe(true);
  });
});
