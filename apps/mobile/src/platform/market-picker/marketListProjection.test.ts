import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  selectMarkets,
  type MarketSelectorPreferences,
} from "@sigla/market-selector";
import type { OutcomeCard, OutcomeChanceSummary } from "@sigla/outcome";
import { PerpMarket } from "@sigla/perps/testing";
import type { Network } from "@sigla/shared-kernel";
import { SpotMarket } from "@sigla/spot/testing";

import { projectSourceRow, type MarketListRowSource } from "./marketListRow.fixture";

interface PerpOptions {
  readonly mark?: string;
  readonly previous?: string;
  readonly volume?: string;
  readonly openInterest?: string;
  readonly favorite?: boolean;
  readonly perpDex?: string;
  readonly displayName?: string;
  readonly keywords?: ReadonlyArray<string>;
  readonly category?: string;
  readonly withTicker?: boolean;
  readonly quote?: string;
}

function perpSource(coin: string, options: PerpOptions = {}): MarketListRowSource {
  const market = new PerpMarket({
    coin,
    assetIndex: 0,
    szDecimals: 2,
    maxLeverage: 10,
    onlyIsolated: false,
    isDelisted: false,
    ...(options.perpDex === undefined ? {} : { perpDex: options.perpDex }),
  });
  return {
    kind: "perp",
    market,
    ctx:
      options.withTicker === false
        ? undefined
        : {
            markPx: options.mark ?? "120",
            prevDayPx: options.previous ?? "100",
            funding: "0.0001",
            openInterest: options.openInterest ?? "10",
            dayNtlVlm: options.volume ?? "2500",
            oraclePx: options.mark ?? "120",
            midPx: null,
            premium: null,
          },
    annotation:
      options.displayName === undefined && options.keywords === undefined
        ? undefined
        : {
            coin,
            category: options.category ?? "",
            ...(options.displayName === undefined ? {} : { displayName: options.displayName }),
            ...(options.keywords === undefined ? {} : { keywords: options.keywords }),
          },
    category: options.category,
    quote: options.quote,
    isFavorite: options.favorite ?? false,
  };
}

function spotSource(
  base: string,
  options: {
    readonly strict?: boolean;
    readonly quote?: string;
    readonly quoteDisplayName?: string;
    readonly wsCoin?: string;
    readonly locator?: string;
  } = {},
): MarketListRowSource {
  const market = new SpotMarket({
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
  return {
    kind: "spot",
    market,
    locator: options.locator ?? market.displayName,
    ctx: {
      coin: market.wsCoin,
      markPx: "20",
      prevDayPx: "16",
      dayNtlVlm: "800",
      circulatingSupply: "100",
      midPx: null,
    },
    isFavorite: false,
  };
}

function outcomeSource(
  title: string,
  chanceSummary: OutcomeChanceSummary,
  options: { readonly favorite?: boolean } = {},
): MarketListRowSource {
  const card: OutcomeCard = {
    identity:
      chanceSummary.kind === "yesNo"
        ? { kind: "standalone", outcomeId: 42 }
        : { kind: "question", questionId: 42 },
    identityKey: chanceSummary.kind === "yesNo" ? "standalone:42" : "question:42",
    title,
    icon: undefined,
    categoryKey: "sports",
    isBinary: chanceSummary.kind === "yesNo",
    isYesNoBinary: chanceSummary.kind === "yesNo",
    outcomeCount: chanceSummary.kind === "yesNo" ? 1 : 3,
    selectorVolume24h: new BigNumber("321"),
    openInterest: new BigNumber("4831"),
    feedVolume24h: new BigNumber("0"),
    searchTerms: [],
    rows: [
      {
        label: "Yes",
        chance: new BigNumber("0.63"),
        multiplier: undefined,
        dir: "up",
        binarySide: 0,
        coin: "#420",
        slug: "outcome-42-0",
        dot: { kind: "side", binarySide: 0 },
      },
    ],
    chanceSummary,
  };
  return { kind: "outcome", card, isFavorite: options.favorite ?? false };
}

function project(sources: ReadonlyArray<MarketListRowSource>, network: Network = "mainnet") {
  return sources.map((source) => projectSourceRow(source, network));
}

function select(
  sources: ReadonlyArray<MarketListRowSource>,
  preferences: Partial<MarketSelectorPreferences>,
  searchQuery = "",
) {
  return selectMarkets(project(sources), {
    preferences: { ...DEFAULT_MARKET_SELECTOR_PREFERENCES, ...preferences },
    searchQuery,
  });
}

describe("projectMarketListRow", () => {
  it("HIP-3 perp：facets 带资产类别 / dex 搜索词，两行式展示格走 mobile 展示门", () => {
    const [row] = project([
      perpSource("xyz:NVDA", {
        perpDex: "xyz",
        category: "Stock",
        displayName: "NVIDIA",
        keywords: ["nvidia"],
        favorite: true,
        quote: "USDC",
      }),
    ]);

    expect(row).toMatchObject({
      kind: "perp",
      key: "perp:xyz:NVDA",
      ticker: "NVDA",
      searchTerms: ["xyz:NVDA", "NVIDIA", "nvidia", "xyz"],
      isFavorite: true,
      assetClass: { assetClass: "tradfi", subClass: "stocks" },
      isHip3: true,
      isPreLaunch: false,
      display: {
        label: "NVIDIA",
        nameBase: "NVIDIA",
        nameSuffix: "-USDC",
        leverage: "10x",
        dex: "xyz",
        priceText: "120.00",
        change: { text: "+20.00%", tone: "positive" },
        volumeText: "$2.5K",
        isUnverified: false,
        context: { kind: "tradfi", subClass: "stocks" },
        favorite: { kind: "perp", key: "xyz:NVDA" },
        selection: { kind: "trade", target: { kind: "perp", locator: "xyz:NVDA" } },
        testKey: "xyz:NVDA",
      },
    });
    expect(row?.metrics.volume24h?.toString()).toBe("2500");
    expect(row?.metrics.priceChange24h?.toString()).toBe("0.2");
    expect(row?.metrics.openInterest?.toString()).toBe("1200");
    // 实时 mid 走同一个 entity 价格门。
    expect(row?.display.formatLivePrice?.("121.5")).toBe("121.50");
  });

  it("缺 ctx 的 perp：指标显式缺失（null），展示格缺值，不臆造 0", () => {
    const [row] = project([perpSource("BTC", { withTicker: false })]);

    expect(row?.metrics).toEqual({ volume24h: null, priceChange24h: null, openInterest: null });
    expect(row?.display).toMatchObject({
      priceText: null,
      change: null,
      volumeText: null,
      // 抵押币未解析：不臆造 USDC 后缀。
      nameSuffix: null,
      context: null,
    });
    expect(row).toMatchObject({ assetClass: { assetClass: "crypto" }, isHip3: false });
  });

  it("HIP-3 crypto 类资产：assetClass 仍是 crypto，isHip3 为 true（归属由选择器包按它剔出 Crypto）", () => {
    const [row] = project([perpSource("para:BTCD", { perpDex: "para", category: "crypto" })]);
    expect(row).toMatchObject({ assetClass: { assetClass: "crypto" }, isHip3: true });
  });

  it("isStrictVisible 按当前网络填写：主 dex 两网可见，HIP-3 仅 mainnet 可见", () => {
    const sources = [perpSource("BTC"), perpSource("xyz:NVDA", { perpDex: "xyz" })];
    const visibility = (network: Network) =>
      project(sources, network).map((row) =>
        row.kind === "perp" ? row.isStrictVisible : undefined,
      );

    expect(visibility("mainnet")).toEqual([true, true]);
    expect(visibility("testnet")).toEqual([true, false]);
    // 「All tokens」下露出的非 Strict 可见 perp 标 Unverified（与 spot 同口径）。
    expect(project(sources, "testnet").map((row) => row.display.isUnverified)).toEqual([
      false,
      true,
    ]);
  });

  it("spot：计价币键 L1 名、文案显示名，Strict 原样透传，选中目标是定位串，没有 OI", () => {
    const [row] = project([
      spotSource("HYPE", {
        quote: "USDT0",
        quoteDisplayName: "USDT",
        strict: false,
        locator: "HYPE/USDT",
      }),
    ]);

    expect(row).toMatchObject({
      kind: "spot",
      key: "spot:@5",
      ticker: "HYPE",
      quote: "USDT0",
      searchTerms: ["HYPE/USDT", "USDT"],
      isStrict: false,
      metrics: { openInterest: null },
      display: {
        label: "HYPE/USDT",
        nameBase: "HYPE",
        nameSuffix: "/USDT",
        isUnverified: true,
        context: null,
        logo: { kind: "spot", symbol: "HYPE" },
        leverage: null,
        formatLivePrice: null,
        favorite: { kind: "spot", key: "@5" },
        selection: { kind: "trade", target: { kind: "spot", locator: "HYPE/USDT" } },
        testKey: "HYPE-USDT",
      },
    });
  });

  it("spot 上架判据来自 SpotMarket：USDH 计价 pair 任何 tab 与搜索都缺席，PEPE 只在 All 隐藏", () => {
    const sources = [
      spotSource("HYPE", { wsCoin: "@5" }),
      spotSource("HYPE", { quote: "USDH", wsCoin: "@6" }),
      spotSource("PEPE", { wsCoin: "@7" }),
    ];
    const keys = (selection: { readonly rows: ReadonlyArray<{ readonly key: string }> }) =>
      selection.rows.map((row) => row.key);

    expect(project(sources)).toMatchObject([
      { isSelectorListed: true, isHiddenFromAllTab: false },
      { isSelectorListed: false, isHiddenFromAllTab: false },
      { isSelectorListed: true, isHiddenFromAllTab: true },
    ]);
    expect(keys(select(sources, { mainTab: "all", strict: false }))).toEqual(["spot:@5"]);
    expect(keys(select(sources, { mainTab: "spot", strict: false }))).toEqual([
      "spot:@5",
      "spot:@7",
    ]);
    expect(select(sources, { mainTab: "spot", strict: false }).subTabs).not.toContain("USDH");
    expect(keys(select(sources, { strict: false }, "hype"))).toEqual(["spot:@5"]);
  });

  it("outcome：价格格是领先项概率，摘要格给 Outcome 视图，24h 恒缺失，可选可收藏", () => {
    const [row] = project([
      outcomeSource(
        "Who wins?",
        {
          kind: "ranked",
          top: [
            { label: "SF", chance: new BigNumber("0.78") },
            { label: "ARI", chance: new BigNumber("0.22") },
          ],
          remainingCount: 1,
        },
        { favorite: true },
      ),
    ]);

    expect(row).toMatchObject({
      kind: "outcome",
      key: "outcome:question:42",
      outcomeCategory: "sports",
      isFavorite: true,
      metrics: { priceChange24h: null },
      display: {
        priceText: "78%",
        chanceSummaryText: "SF 78% · ARI 22% +1",
        change: null,
        volumeText: "$321",
        nameBase: "Who wins?",
        nameSuffix: null,
        isUnverified: false,
        context: { kind: "outcome", category: "sports" },
        favorite: { kind: "outcome", key: "question:42" },
        selection: { kind: "outcome" },
      },
    });
  });

  it("二元 outcome 摘要只显示 Yes 概率", () => {
    const [row] = project([
      outcomeSource("Rain?", { kind: "yesNo", yesChance: new BigNumber("0.4") }),
    ]);
    expect(row?.display.chanceSummaryText).toBe("40%");
    expect(row?.display.priceText).toBe("40%");
  });
});

describe("适配器 × @sigla/market-selector（接口测试）", () => {
  const sources = [
    perpSource("BTC", { volume: "9000" }),
    perpSource("xyz:NVDA", { perpDex: "xyz", category: "stocks", volume: "5000" }),
    perpSource("xyz:OAI", { perpDex: "xyz", category: "preipo", volume: "100" }),
    perpSource("para:10Y", { perpDex: "para", category: "rates", volume: "7000" }),
    spotSource("HYPE", { wsCoin: "@1" }),
    spotSource("JUNK", { wsCoin: "@2", strict: false }),
    outcomeSource("BTC above 100k?", { kind: "yesNo", yesChance: new BigNumber("0.5") }),
  ];

  it("类别 tab 互斥：TradFi 只收归类为 tradfi 的 HIP-3，类别未知的只在 All", () => {
    expect(select(sources, { mainTab: "tradfi" }).rows.map((row) => row.key)).toEqual([
      "perp:xyz:NVDA",
      "perp:xyz:OAI",
    ]);
    expect(select(sources, { mainTab: "crypto" }).rows.map((row) => row.key)).toEqual(["perp:BTC"]);
    expect(select(sources, { mainTab: "all" }).rows.map((row) => row.key)).toEqual([
      "perp:BTC",
      "perp:para:10Y",
      "perp:xyz:NVDA",
      "spot:@1",
      "perp:xyz:OAI",
    ]);
  });

  it("TradFi 子类只列有数据的，Pre-IPO 可选中", () => {
    const selection = select(sources, {
      mainTab: "tradfi",
      subTabs: { ...DEFAULT_MARKET_SELECTOR_PREFERENCES.subTabs, tradfi: "preipo" },
    });
    expect(selection.subTabs).toEqual(["all", "stocks", "preipo"]);
    expect(selection.rows.map((row) => row.key)).toEqual(["perp:xyz:OAI"]);
  });

  it("全局搜索跨 perp / strict spot / outcome，ticker 档优先", () => {
    const selection = select(sources, { mainTab: "spot" }, "btc");
    expect(selection.view).toBe("search");
    expect(selection.rows.map((row) => row.key)).toEqual(["perp:BTC", "outcome:standalone:42"]);
  });
});
