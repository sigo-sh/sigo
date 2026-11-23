// @vitest-environment jsdom
/**
 * usePerpSelectorEntries（ADR-0179）：fan-in 进 entries、失焦（`demand.data=false`）冻结交回上一份快照、
 * 从未就绪过如实报 loading；HIP-3 计价由注入的 token 符号表解析。
 */
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import type { AssetCtx } from "../../../domain/entities/AssetCtx";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { usePerpSelectorEntries } from "./usePerpSelectorEntries";

const mocks = vi.hoisted(() => ({
  markets: [] as unknown[],
  isLoading: false,
  ctxs: new Map<string, unknown>(),
  favorites: [] as string[],
}));

vi.mock("../market-data/useMarketMid", () => ({
  useAllPerpMarkets: () => ({ markets: mocks.markets, isLoading: mocks.isLoading }),
}));
vi.mock("../market-data/useAllAssetCtxs", () => ({ useAllAssetCtxs: () => mocks.ctxs }));
const DISCOVERABLE = new Set(["xyz"]);
vi.mock("../market-data/universe/useDiscoverablePerpDexes", () => ({
  useDiscoverablePerpDexes: () => DISCOVERABLE,
}));
const NO_CATEGORIES = { data: undefined };
vi.mock("../market-data/universe/usePerpCategories", () => ({
  usePerpCategories: () => NO_CATEGORIES,
}));
const NO_ANNOTATIONS = new Map();
vi.mock("../market-data/universe/usePerpAnnotations", () => ({
  usePerpAnnotations: () => NO_ANNOTATIONS,
}));
const COLLATERAL = new Map([
  ["", 0],
  ["xyz", 360],
]);
vi.mock("../market-data/universe/usePerpDexMultiverse", () => ({
  usePerpCollateralTokenIndexes: () => COLLATERAL,
}));
vi.mock("../../stores/coinFavorites", () => ({ useCoinFavorites: () => mocks.favorites }));
const RUNTIME = { network: "mainnet" };
vi.mock("../../providers/perpsRuntimeSlot", () => ({ usePerpsRuntime: () => RUNTIME }));

const SYMBOLS = new Map([
  [0, "USDC"],
  [360, "USDH"],
]);

function market(coin: string, perpDex?: string): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex: 0,
    szDecimals: 2,
    maxLeverage: 10,
    onlyIsolated: false,
    isDelisted: false,
    ...(perpDex === undefined ? {} : { perpDex }),
  });
}

function ctx(markPx: string): AssetCtx {
  return {
    markPx,
    prevDayPx: "100",
    funding: "0.0001",
    openInterest: "10",
    dayNtlVlm: "2500",
    oraclePx: markPx,
    midPx: null,
    premium: null,
  };
}

function mount(initialDemand: MarketDataDemand) {
  return renderHook(
    ({ demand }: { demand: MarketDataDemand }) =>
      usePerpSelectorEntries(demand, { tokenSymbolByIndex: SYMBOLS }),
    { initialProps: { demand: initialDemand } },
  );
}

beforeEach(() => {
  mocks.markets = [market("BTC"), market("xyz:NVDA", "xyz")];
  mocks.isLoading = false;
  mocks.ctxs = new Map([["BTC", ctx("100")]]);
  mocks.favorites = [];
});

describe("usePerpSelectorEntries", () => {
  it("产出 entries，HIP-3 计价按注入的 token 符号表解析", () => {
    const { result } = mount(ACTIVE_MARKET_DATA_DEMAND);

    expect(result.current.isLoading).toBe(false);
    expect(result.current.entries.map((entry) => [entry.facets.key, entry.quote])).toEqual([
      ["perp:BTC", "USDC"],
      ["perp:xyz:NVDA", "USDH"],
    ]);
  });

  it("失焦冻结：ctx / 收藏变了也交回上一份快照；回焦追上最新", () => {
    const hook = mount(ACTIVE_MARKET_DATA_DEMAND);
    const before = hook.result.current.entries;

    hook.rerender({ demand: IDLE_MARKET_DATA_DEMAND });
    mocks.ctxs = new Map([["BTC", ctx("130")]]);
    mocks.favorites = ["BTC"];
    hook.rerender({ demand: IDLE_MARKET_DATA_DEMAND });
    expect(hook.result.current.entries).toBe(before);

    hook.rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    const after = hook.result.current.entries;
    expect(after[0]?.ticker.markPx?.toString()).toBe("130");
    expect(after[0]?.facets.isFavorite).toBe(true);
    // 没变的行跨轮同一引用。
    expect(after[1]).toBe(before[1]);
  });

  it("从未就绪过就失焦 ⇒ 空 entries + loading；回焦后照常产出", () => {
    const hook = mount(IDLE_MARKET_DATA_DEMAND);
    expect(hook.result.current).toEqual({ entries: [], isLoading: true });

    hook.rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    expect(hook.result.current.entries).toHaveLength(2);
    expect(hook.result.current.isLoading).toBe(false);
  });

  it("市场仍在加载 ⇒ isLoading 如实为 true", () => {
    mocks.isLoading = true;
    mocks.markets = [];
    expect(mount(ACTIVE_MARKET_DATA_DEMAND).result.current.isLoading).toBe(true);
  });
});
