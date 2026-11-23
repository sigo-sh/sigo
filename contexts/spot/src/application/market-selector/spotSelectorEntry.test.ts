import { describe, expect, it } from "vitest";

import { createIncrementalRows } from "@sigla/market-selector";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import type { SpotAssetCtx } from "../../domain/SpotAssetCtx";
import {
  spotSelectorCacheEntries,
  spotSelectorCacheEntry,
  spotTokenSymbolByIndex,
  toSpotSelectorEntry,
  type SpotSelectorEntry,
  type SpotSelectorSource,
} from "./spotSelectorEntry";

function market(
  base: string,
  options: {
    readonly wsCoin?: string;
    readonly quote?: string;
    readonly quoteDisplayName?: string;
    readonly strict?: boolean;
  } = {},
): SpotMarket {
  return new SpotMarket({
    name: base,
    quote: options.quote ?? "USDC",
    quoteTokenIdx: 0,
    wsCoin: options.wsCoin ?? "@5",
    tokenIdx: 1,
    assetIndex: 5,
    szDecimals: 2,
    tokenId: "0x00000000000000000000000000000001",
    isCanonical: false,
    isStrict: options.strict ?? true,
    ...(options.quoteDisplayName === undefined
      ? {}
      : { quoteDisplayName: options.quoteDisplayName }),
  });
}

function ctx(wsCoin: string, overrides: Partial<SpotAssetCtx> = {}): SpotAssetCtx {
  return {
    coin: wsCoin,
    markPx: "20",
    prevDayPx: "16",
    dayNtlVlm: "800",
    circulatingSupply: "100",
    midPx: null,
    ...overrides,
  };
}

function source(overrides: Partial<SpotSelectorSource> = {}): SpotSelectorSource {
  const spotMarket = overrides.market ?? market("HYPE");
  return {
    market: spotMarket,
    locator: spotMarket.displayName,
    ctx: ctx(spotMarket.wsCoin),
    isFavorite: false,
    ...overrides,
  };
}

describe("toSpotSelectorEntry", () => {
  it("计价币 facet 键是 L1 名、搜索词只认显示名；ticker 带自算市值", () => {
    const entry = toSpotSelectorEntry(
      source({
        market: market("HYPE", { quote: "USDT0", quoteDisplayName: "USDT", strict: false }),
        locator: "HYPE/USDT",
        isFavorite: true,
      }),
    );

    expect(entry.facets).toMatchObject({
      kind: "spot",
      key: "spot:@5",
      ticker: "HYPE",
      quote: "USDT0",
      searchTerms: ["HYPE/USDT", "USDT"],
      isStrict: false,
      isFavorite: true,
      metrics: { volume24h: 800, priceChange24h: 0.25, openInterest: null },
    });
    expect(entry.locator).toBe("HYPE/USDT");
    expect(entry.ticker.markPx?.toString()).toBe("20");
    expect(entry.ticker.dailyChange?.diff.toString()).toBe("4");
    expect(entry.ticker.computedMarketCap?.toString()).toBe("2000");
  });

  it("上架判据来自 SpotMarket：USDH 计价不上架，PEPE 只在 All 隐藏", () => {
    const facets = [
      market("HYPE"),
      market("HYPE", { quote: "USDH", wsCoin: "@6" }),
      market("PEPE", { wsCoin: "@7" }),
    ].map((spotMarket) => toSpotSelectorEntry(source({ market: spotMarket })).facets);

    expect(facets).toMatchObject([
      { isSelectorListed: true, isHiddenFromAllTab: false },
      { isSelectorListed: false, isHiddenFromAllTab: false },
      { isSelectorListed: true, isHiddenFromAllTab: true },
    ]);
  });

  it("ctx 未到 ⇒ ticker 与指标显式缺失", () => {
    const entry = toSpotSelectorEntry(source({ ctx: undefined }));
    expect(entry.ticker).toEqual({
      markPx: null,
      dailyChange: null,
      volume24h: null,
      computedMarketCap: null,
    });
    expect(entry.facets.metrics).toEqual({
      volume24h: null,
      priceChange24h: null,
      openInterest: null,
    });
  });
});

describe("spotSelectorCacheEntries", () => {
  it("定位串按全表裁决；收藏按 wsCoin 判", () => {
    const markets = [market("HYPE", { wsCoin: "@5" }), market("PURR", { wsCoin: "PURR/USDC" })];
    const entries = createIncrementalRows<SpotSelectorEntry>().update(
      spotSelectorCacheEntries({ markets, ctxs: new Map(), favorites: ["PURR/USDC"] }),
    );

    expect(entries.map((entry) => [entry.locator, entry.facets.isFavorite])).toEqual([
      ["HYPE/USDC", false],
      ["PURR/USDC", true],
    ]);
  });
});

describe("spotSelectorCacheEntry 增量缓存", () => {
  it("wire 原值没变（ctx 换新对象、只动 midPx）⇒ entry 同一引用", () => {
    const cache = createIncrementalRows<SpotSelectorEntry>();
    const base = source();
    const [first] = cache.update([spotSelectorCacheEntry(base)]);
    const [second] = cache.update([
      spotSelectorCacheEntry({ ...base, ctx: ctx("@5", { midPx: "21" }) }),
    ]);

    expect(second).toBe(first);
  });

  it.each<[string, Partial<SpotSelectorSource>]>([
    ["markPx", { ctx: ctx("@5", { markPx: "21" }) }],
    ["prevDayPx", { ctx: ctx("@5", { prevDayPx: "15" }) }],
    ["dayNtlVlm", { ctx: ctx("@5", { dayNtlVlm: "900" }) }],
    ["circulatingSupply", { ctx: ctx("@5", { circulatingSupply: "101" }) }],
    ["locator", { locator: "@5" }],
    ["isFavorite", { isFavorite: true }],
  ])("%s 变化 ⇒ 重投影", (_field, change) => {
    const cache = createIncrementalRows<SpotSelectorEntry>();
    const base = source();
    const [first] = cache.update([spotSelectorCacheEntry(base)]);
    const [second] = cache.update([spotSelectorCacheEntry({ ...base, ...change })]);

    expect(second).not.toBe(first);
  });
});

describe("spotTokenSymbolByIndex", () => {
  it("index → 显示名", () => {
    expect(
      spotTokenSymbolByIndex([
        { index: 0, displayName: "USDC" },
        { index: 268, displayName: "USDT" },
      ]),
    ).toEqual(
      new Map([
        [0, "USDC"],
        [268, "USDT"],
      ]),
    );
  });
});

describe("上架顺序 facet（涨跌榜 New，SIGLA-2080）", () => {
  it("spot 一个 universe，次序取 asset id", () => {
    const entry = toSpotSelectorEntry({
      market: market("PURR", { wsCoin: "PURR/USDC" }),
      locator: "PURR/USDC",
      ctx: undefined,
      isFavorite: false,
    });
    expect(entry.facets.listingOrder).toEqual({ universe: "spot", ordinal: 5 });
  });
});
