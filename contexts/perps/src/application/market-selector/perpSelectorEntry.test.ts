import { describe, expect, it } from "vitest";

import { createIncrementalRows } from "@sigla/market-selector";
import type { Network } from "@sigla/shared-kernel";

import type { AssetCtx } from "../../domain/entities/AssetCtx";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import {
  perpSelectorCacheEntries,
  perpSelectorCacheEntry,
  toPerpSelectorEntry,
  type PerpSelectorEntry,
  type PerpSelectorInputs,
  type PerpSelectorSource,
} from "./perpSelectorEntry";

function market(
  coin: string,
  options: {
    readonly perpDex?: string;
    readonly marginMode?: string;
    readonly isDelisted?: boolean;
  } = {},
): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex: 0,
    szDecimals: 2,
    maxLeverage: 10,
    onlyIsolated: false,
    isDelisted: options.isDelisted ?? false,
    ...(options.perpDex === undefined ? {} : { perpDex: options.perpDex }),
    ...(options.marginMode === undefined ? {} : { marginMode: options.marginMode }),
  });
}

function ctx(overrides: Partial<AssetCtx> = {}): AssetCtx {
  return {
    markPx: "120",
    prevDayPx: "100",
    funding: "0.0001",
    openInterest: "10",
    dayNtlVlm: "2500",
    oraclePx: "120",
    midPx: null,
    premium: null,
    ...overrides,
  };
}

function source(coin: string, overrides: Partial<PerpSelectorSource> = {}): PerpSelectorSource {
  return {
    market: market(coin),
    ctx: ctx(),
    annotation: undefined,
    category: undefined,
    quote: "USDC",
    isFavorite: false,
    ...overrides,
  };
}

describe("toPerpSelectorEntry", () => {
  it("HIP-3：facets 带资产类别 / dex 搜索词，ticker 是 BigNumber 窄行情值", () => {
    const entry = toPerpSelectorEntry(
      source("xyz:NVDA", {
        market: market("xyz:NVDA", { perpDex: "xyz" }),
        category: "Stock",
        annotation: {
          coin: "xyz:NVDA",
          category: "Stock",
          displayName: "NVIDIA",
          keywords: ["nvidia", "ai"],
        },
        quote: "USDH",
        isFavorite: true,
      }),
      "mainnet",
    );

    expect(entry.facets).toMatchObject({
      kind: "perp",
      key: "perp:xyz:NVDA",
      ticker: "NVDA",
      searchTerms: ["xyz:NVDA", "NVIDIA", "nvidia", "ai", "xyz"],
      isFavorite: true,
      assetClass: { assetClass: "tradfi", subClass: "stocks" },
      isHip3: true,
      isPreLaunch: false,
      metrics: { volume24h: 2500, priceChange24h: 0.2, openInterest: 1200 },
    });
    expect(entry.label).toBe("NVIDIA");
    expect(entry.quote).toBe("USDH");
    expect(entry.ticker.markPx?.toString()).toBe("120");
    expect(entry.ticker.dailyChange?.diff.toString()).toBe("20");
    expect(entry.ticker.funding8h?.toString()).toBe("0.0008");
    expect(entry.ticker.volume24h?.toString()).toBe("2500");
    expect(entry.ticker.openInterest?.toString()).toBe("1200");
  });

  it("主 dex 恒为 crypto；ctx 未到 ⇒ ticker 与指标显式缺失", () => {
    const entry = toPerpSelectorEntry(source("BTC", { ctx: undefined }), "mainnet");

    expect(entry.facets).toMatchObject({
      ticker: "BTC",
      assetClass: { assetClass: "crypto", subClasses: ["layer1"] },
      isHip3: false,
      metrics: { volume24h: null, priceChange24h: null, openInterest: null },
    });
    expect(entry.label).toBe("BTC");
    expect(entry.ticker).toEqual({
      markPx: null,
      dailyChange: null,
      funding8h: null,
      volume24h: null,
      openInterest: null,
    });
  });

  it("HIP-3 crypto 类资产：assetClass 仍是 crypto，isHip3 为 true", () => {
    const entry = toPerpSelectorEntry(
      source("para:BTCD", { market: market("para:BTCD", { perpDex: "para" }), category: "crypto" }),
      "mainnet",
    );
    expect(entry.facets).toMatchObject({ assetClass: { assetClass: "crypto" }, isHip3: true });
  });

  it("Strict 可见按网络：主 dex 两网可见，HIP-3 仅 mainnet 可见", () => {
    const visibility = (network: Network) =>
      [source("BTC"), source("xyz:NVDA", { market: market("xyz:NVDA", { perpDex: "xyz" }) })].map(
        (item) => toPerpSelectorEntry(item, network).facets.isStrictVisible,
      );

    expect(visibility("mainnet")).toEqual([true, true]);
    expect(visibility("testnet")).toEqual([true, false]);
  });

  it("Pre-launch 只打标记，归属仍是 crypto", () => {
    const entry = toPerpSelectorEntry(
      source("NEWCOIN", { market: market("NEWCOIN", { marginMode: "strictIsolated" }) }),
      "mainnet",
    );
    expect(entry.facets).toMatchObject({ isPreLaunch: true, assetClass: { assetClass: "crypto" } });
  });
});

function inputs(overrides: Partial<PerpSelectorInputs> = {}): PerpSelectorInputs {
  return {
    markets: [
      market("BTC"),
      market("xyz:NVDA", { perpDex: "xyz" }),
      market("km:ABC", { perpDex: "km" }),
      market("DEAD", { isDelisted: true }),
    ],
    ctxs: new Map([["BTC", ctx()]]),
    discoverableHip3Dexes: new Set(["xyz"]),
    categories: undefined,
    annotations: new Map(),
    collateralTokenIndexes: new Map([
      ["", 0],
      ["xyz", 360],
    ]),
    tokenSymbolByIndex: new Map([
      [0, "USDC"],
      [360, "USDH"],
    ]),
    favorites: ["xyz:NVDA"],
    network: "mainnet",
    ...overrides,
  };
}

function project(perpInputs: PerpSelectorInputs): ReadonlyArray<PerpSelectorEntry> {
  return createIncrementalRows<PerpSelectorEntry>().update(perpSelectorCacheEntries(perpInputs));
}

describe("perpSelectorCacheEntries", () => {
  it("只收可发现 Perp Dex 的 live 市场；收藏按 coin 判", () => {
    const entries = project(inputs());

    expect(entries.map((entry) => entry.facets.key)).toEqual(["perp:BTC", "perp:xyz:NVDA"]);
    expect(entries.map((entry) => entry.facets.isFavorite)).toEqual([false, true]);
  });

  it("计价 = 该 dex 抵押币符号（主 dex 也走同一解析）", () => {
    expect(project(inputs()).map((entry) => entry.quote)).toEqual(["USDC", "USDH"]);
  });

  it("抵押币解析不到（multiverse 未就绪 / token 缺席）⇒ quote 缺失，不臆造 USDC", () => {
    expect(
      project(inputs({ collateralTokenIndexes: undefined })).map((entry) => entry.quote),
    ).toEqual([undefined, undefined]);
    expect(
      project(inputs({ tokenSymbolByIndex: new Map([[0, "USDC"]]) })).map((entry) => entry.quote),
    ).toEqual(["USDC", undefined]);
  });
});

describe("perpSelectorCacheEntry 增量缓存", () => {
  it("wire 原值没变（ctx 换新对象）⇒ entry 同一引用", () => {
    const cache = createIncrementalRows<PerpSelectorEntry>();
    const base = source("BTC");
    const [first] = cache.update([perpSelectorCacheEntry(base, "mainnet")]);
    const [second] = cache.update([
      perpSelectorCacheEntry({ ...base, ctx: { ...ctx(), midPx: "121" } }, "mainnet"),
    ]);

    expect(second).toBe(first);
  });

  it.each<[string, Partial<PerpSelectorSource>]>([
    ["markPx", { ctx: ctx({ markPx: "121" }) }],
    ["prevDayPx", { ctx: ctx({ prevDayPx: "99" }) }],
    ["funding", { ctx: ctx({ funding: "0.0002" }) }],
    ["dayNtlVlm", { ctx: ctx({ dayNtlVlm: "2600" }) }],
    ["openInterest", { ctx: ctx({ openInterest: "11" }) }],
    ["quote", { quote: "USDH" }],
    ["isFavorite", { isFavorite: true }],
    ["category", { category: "crypto" }],
    ["annotation", { annotation: { coin: "BTC", category: "", displayName: "Bitcoin" } }],
  ])("%s 变化 ⇒ 重投影", (_field, change) => {
    const cache = createIncrementalRows<PerpSelectorEntry>();
    const base = source("BTC");
    const [first] = cache.update([perpSelectorCacheEntry(base, "mainnet")]);
    const [second] = cache.update([perpSelectorCacheEntry({ ...base, ...change }, "mainnet")]);

    expect(second).not.toBe(first);
  });
});

describe("上架顺序 facet（涨跌榜 New，SIGLA-2080）", () => {
  it("主 DEX 归 `perp` universe、HIP-3 归各自 dex，次序取 asset id", () => {
    const main = new PerpMarket({
      coin: "XTEN",
      assetIndex: 234,
      szDecimals: 0,
      maxLeverage: 3,
      onlyIsolated: false,
      isDelisted: false,
    });
    const hip3 = new PerpMarket({
      coin: "xyz:STX",
      assetIndex: 110_142,
      szDecimals: 0,
      maxLeverage: 3,
      onlyIsolated: false,
      isDelisted: false,
      perpDex: "xyz",
    });
    const network: Network = "mainnet";
    expect(
      toPerpSelectorEntry(source("XTEN", { market: main }), network).facets.listingOrder,
    ).toEqual({
      universe: "perp",
      ordinal: 234,
    });
    expect(
      toPerpSelectorEntry(source("xyz:STX", { market: hip3 }), network).facets.listingOrder,
    ).toEqual({ universe: "perp:xyz", ordinal: 110_142 });
  });
});
