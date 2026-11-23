import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  selectMarkets,
  type MarketSelectorPreferences,
} from "@sigla/market-selector";
import type { OutcomeCard, OutcomeChanceSummary, OutcomeSelectorSource } from "@sigla/outcome";
import { toOutcomeSelectorEntry } from "@sigla/outcome/testing";
import { type PerpSelectorSource } from "@sigla/perps";
import { PerpMarket, toPerpSelectorEntry } from "@sigla/perps/testing";
import type { Network } from "@sigla/shared-kernel";
import type { SpotSelectorSource } from "@sigla/spot";
import {
  EMPTY_SPOT_MARKET_CAP_OVERRIDES,
  SpotMarket,
  spotMarketCapDisplayOf,
  toSpotSelectorEntry,
} from "@sigla/spot/testing";

import { projectSelectorRow, type MarketSelectorEntry, type SelectorRow } from "./selectorRows";

/** 测试里的读模型源；投影前经各 context 的 `to<Kind>SelectorEntry` 变成 entry。 */
type SelectorRowSource =
  | ({ readonly kind: "perp" } & PerpSelectorSource)
  | ({ readonly kind: "spot" } & SpotSelectorSource)
  | ({ readonly kind: "outcome" } & OutcomeSelectorSource);

function toEntry(source: SelectorRowSource, network: Network): MarketSelectorEntry | null {
  return source.kind === "perp"
    ? toPerpSelectorEntry(source, network)
    : source.kind === "spot"
      ? toSpotSelectorEntry(source)
      : toOutcomeSelectorEntry(source);
}

interface PerpOptions {
  readonly mark?: string;
  readonly previous?: string;
  readonly volume?: string;
  readonly funding?: string;
  readonly openInterest?: string;
  readonly favorite?: boolean;
  readonly perpDex?: string;
  readonly marginMode?: string;
  readonly displayName?: string;
  readonly keywords?: ReadonlyArray<string>;
  readonly category?: string;
  readonly quote?: string | null;
  readonly withTicker?: boolean;
}

function perpSource(coin: string, options: PerpOptions = {}): SelectorRowSource {
  const market = new PerpMarket({
    coin,
    assetIndex: 0,
    szDecimals: 2,
    maxLeverage: 10,
    onlyIsolated: false,
    isDelisted: false,
    ...(options.perpDex === undefined ? {} : { perpDex: options.perpDex }),
    ...(options.marginMode === undefined ? {} : { marginMode: options.marginMode }),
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
            funding: options.funding ?? "0.0001",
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
    quote: options.quote === null ? undefined : (options.quote ?? "USDC"),
    isFavorite: options.favorite ?? false,
  };
}

interface SpotOptions {
  readonly mark?: string;
  readonly supply?: string;
  readonly favorite?: boolean;
  readonly strict?: boolean;
  readonly wsCoin?: string;
  readonly quote?: string;
  readonly quoteDisplayName?: string;
  readonly locator?: string;
}

function spotSource(base: string, options: SpotOptions = {}): SelectorRowSource {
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
      markPx: options.mark ?? "20",
      prevDayPx: "16",
      dayNtlVlm: "800",
      circulatingSupply: options.supply ?? "100",
      midPx: null,
    },
    isFavorite: options.favorite ?? false,
  };
}

function outcomeSource(
  title: string,
  chanceSummary: OutcomeChanceSummary,
  options: {
    readonly favorite?: boolean;
    readonly venue?: string;
    readonly withRows?: boolean;
  } = {},
): SelectorRowSource {
  const card: OutcomeCard = {
    identity:
      chanceSummary.kind === "yesNo"
        ? { kind: "standalone", outcomeId: 42 }
        : { kind: "question", questionId: 42 },
    identityKey: chanceSummary.kind === "yesNo" ? "standalone:42" : "question:42",
    title,
    icon: undefined,
    categoryKey: "sports",
    ...(options.venue === undefined ? {} : { venue: options.venue }),
    isBinary: chanceSummary.kind === "yesNo",
    isYesNoBinary: chanceSummary.kind === "yesNo",
    outcomeCount: 1,
    selectorVolume24h: new BigNumber("321"),
    openInterest: new BigNumber("4831"),
    feedVolume24h: new BigNumber("0"),
    searchTerms: [],
    rows:
      (options.withRows ?? true)
        ? [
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
          ]
        : [],
    chanceSummary,
  };
  return { kind: "outcome", card, isFavorite: options.favorite ?? false };
}

function project(
  sources: ReadonlyArray<SelectorRowSource>,
  overrides: ReadonlyMap<string, BigNumber> = EMPTY_SPOT_MARKET_CAP_OVERRIDES,
  network: Network = "mainnet",
): ReadonlyArray<SelectorRow> {
  return sources
    .map((source) => toEntry(source, network))
    .filter((entry) => entry !== null)
    .map((entry) => projectSelectorRow(entry, spotMarketCapDisplayOf(overrides)));
}

function select(
  sources: ReadonlyArray<SelectorRowSource>,
  preferences: Partial<MarketSelectorPreferences>,
  searchQuery = "",
) {
  return selectMarkets(project(sources), {
    preferences: { ...DEFAULT_MARKET_SELECTOR_PREFERENCES, ...preferences },
    searchQuery,
  });
}

describe("projectSelectorRow", () => {
  it("HIP-3 perp：facets 带资产类别 / dex 搜索词，展示格走镜像门与紧凑量级", () => {
    const [row] = project([
      perpSource("xyz:NVDA", {
        perpDex: "xyz",
        category: "Stock",
        displayName: "NVIDIA",
        keywords: ["nvidia", "ai"],
        quote: "USDH",
        favorite: true,
      }),
    ]);

    expect(row).toMatchObject({
      kind: "perp",
      key: "perp:xyz:NVDA",
      ticker: "NVDA",
      searchTerms: ["xyz:NVDA", "NVIDIA", "nvidia", "ai", "xyz"],
      isFavorite: true,
      assetClass: { assetClass: "tradfi", subClass: "stocks" },
      isHip3: true,
      isPreLaunch: false,
      display: {
        target: { kind: "perp", key: "xyz:NVDA" },
        label: "NVIDIA",
        quote: "USDH",
        leverage: "10x",
        dex: "xyz",
        favorite: { kind: "perp", key: "xyz:NVDA" },
      },
    });
    expect(row?.metrics.volume24h?.toString()).toBe("2500");
    expect(row?.metrics.priceChange24h?.toString()).toBe("0.2");
    expect(row?.metrics.openInterest?.toString()).toBe("1200");
    expect(row?.display.cells).toMatchObject({
      lastPrice: { text: "120.00", tone: "default" },
      change24h: { text: "+20.000 / +20.00%", tone: "positive" },
      funding8h: { text: "+0.0800%", tone: "positive" },
      volume24h: { text: "$2.50K", tone: "default" },
      openInterest: { text: "$1.20K", tone: "default" },
    });
  });

  it("主 dex perp 恒为 crypto，没有 dex 徽章；ticker 缺失时指标显式为 null", () => {
    const [row] = project([perpSource("BTC", { withTicker: false })]);

    expect(row).toMatchObject({
      ticker: "BTC",
      assetClass: { assetClass: "crypto", subClasses: ["layer1"] },
      isHip3: false,
      display: { label: "BTC" },
    });
    expect(row?.display.dex).toBeUndefined();
    expect(row?.metrics).toEqual({ volume24h: null, priceChange24h: null, openInterest: null });
    expect(row?.display.cells.lastPrice).toBeNull();
  });

  it("dex 抵押币解析不到 ⇒ 不显示计价，不臆造 USDC", () => {
    const [row] = project([perpSource("xyz:NVDA", { perpDex: "xyz", quote: null })]);
    expect(row?.display).not.toHaveProperty("quote");
  });

  it("HIP-3 crypto 类资产：assetClass 仍是 crypto，isHip3 为 true（归属由选择器包按它剔出 Crypto）", () => {
    const [row] = project([perpSource("para:BTCD", { perpDex: "para", category: "crypto" })]);
    expect(row).toMatchObject({ assetClass: { assetClass: "crypto" }, isHip3: true });
  });

  it("isStrictVisible 按当前网络填写：主 dex 两网可见，HIP-3 仅 mainnet 可见", () => {
    const sources = [perpSource("BTC"), perpSource("xyz:NVDA", { perpDex: "xyz" })];
    const visibility = (network: Network) =>
      project(sources, EMPTY_SPOT_MARKET_CAP_OVERRIDES, network).map((row) =>
        row.kind === "perp" ? row.isStrictVisible : undefined,
      );

    expect(visibility("mainnet")).toEqual([true, true]);
    expect(visibility("testnet")).toEqual([true, false]);
  });

  it("Pre-launch 主 dex 市场只打徽章标记，归属仍是 Crypto", () => {
    const rows = project([perpSource("NEWCOIN", { marginMode: "strictIsolated" })]);
    expect(rows[0]).toMatchObject({ isPreLaunch: true, assetClass: { assetClass: "crypto" } });
    expect(
      select([perpSource("NEWCOIN", { marginMode: "strictIsolated" })], { mainTab: "crypto" }).rows,
    ).toHaveLength(1);
  });

  it("Spot：计价币键 L1 名、文案显示名，导航用定位串，收藏用 wsCoin", () => {
    const [row] = project([
      spotSource("HYPE", {
        quote: "USDT0",
        quoteDisplayName: "USDT",
        strict: false,
        favorite: true,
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
      isFavorite: true,
      display: {
        target: { kind: "spot", key: "HYPE/USDT" },
        base: "HYPE",
        quote: "USDT",
        favorite: { kind: "spot", key: "@5" },
      },
    });
    expect(row?.metrics.openInterest).toBeNull();
    expect(row?.display.cells.marketCap?.text).toBe("$2.00K");
    expect(row?.display.cells.funding8h).toBeNull();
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

  it("Market Cap 覆盖优先于黑名单与 1e11 上限；没有覆盖时照旧隐藏", () => {
    const overrides = new Map([["AXL", new BigNumber("1234500000")]]);
    const rows = project(
      [
        spotSource("AXL"),
        spotSource("LIMIT", { mark: "100000000000", supply: "1", wsCoin: "@6" }),
        spotSource("OVER", { mark: "100000000000.00000001", supply: "1", wsCoin: "@7" }),
        spotSource("PENGU", { wsCoin: "@8" }),
      ],
      overrides,
    );

    expect(rows.map((row) => row.display.cells.marketCap?.text ?? null)).toEqual([
      "$1.23B",
      "$100.00B",
      null,
      null,
    ]);
  });

  it("Outcome 多选项：Chance 格是 `SF 78% · ARI 22% +N`，混排 Last Price 格是领先项概率", () => {
    const [row] = project([
      outcomeSource(
        "Who wins?",
        {
          kind: "ranked",
          top: [
            { label: "SF", chance: new BigNumber("0.78") },
            { label: "ARI", chance: new BigNumber("0.22") },
          ],
          remainingCount: 3,
        },
        { venue: "mkr" },
      ),
    ]);

    expect(row).toMatchObject({
      kind: "outcome",
      key: "outcome:question:42",
      ticker: "Who wins?",
      outcomeCategory: "sports",
      display: { target: { kind: "outcome", key: "outcome-42-0" }, venue: "mkr" },
    });
    expect(row?.metrics.priceChange24h).toBeNull();
    expect(row?.metrics.volume24h?.toString()).toBe("321");
    expect(row?.display.cells.volume24h?.text).toBe("$321.00");
    expect(row?.display.cells.chance?.text).toBe("SF 78% · ARI 22% +3");
    expect(row?.display.cells.lastPrice?.text).toBe("78%");
    expect(row?.display.cells.change24h).toBeNull();
  });

  it("Outcome 无主行不出行", () => {
    expect(
      project([
        outcomeSource("Empty", { kind: "yesNo", yesChance: undefined }, { withRows: false }),
      ]),
    ).toEqual([]);
  });

  it("Outcome 二元只显示 Yes 概率；前 2 项恰好是全部时不追加 +N", () => {
    const rows = project([
      outcomeSource("Binary", { kind: "yesNo", yesChance: new BigNumber("0.575") }),
      outcomeSource("Pair", {
        kind: "ranked",
        top: [
          { label: "MIA", chance: new BigNumber("0.66") },
          { label: "ATL", chance: undefined },
        ],
        remainingCount: 0,
      }),
    ]);

    expect(rows.map((row) => row.display.cells.chance?.text)).toEqual(["58%", "MIA 66% · ATL --"]);
  });
});

describe("适配器 → @sigla/market-selector 接口", () => {
  const sources = [
    perpSource("BTC", { volume: "900000" }),
    perpSource("xyz:GOLD", { perpDex: "xyz", category: "commodities", volume: "500" }),
    perpSource("para:10Y", { perpDex: "para", category: "rates", volume: "300" }),
    spotSource("PURR", { wsCoin: "PURR/USDC" }),
    spotSource("JUNK", { strict: false, wsCoin: "@9" }),
    outcomeSource(
      "Super Bowl winner",
      { kind: "yesNo", yesChance: new BigNumber("0.5") },
      { favorite: true },
    ),
  ];

  it("类别 tab 互斥；无类别的 HIP-3 只进 All；All 不含 Outcome、不含非 strict spot", () => {
    const keys = (tab: MarketSelectorPreferences["mainTab"]) =>
      select(sources, { mainTab: tab }).rows.map((row) => row.key);

    expect(keys("crypto")).toEqual(["perp:BTC"]);
    expect(keys("tradfi")).toEqual(["perp:xyz:GOLD"]);
    expect(new Set(keys("all"))).toEqual(
      new Set(["perp:BTC", "perp:xyz:GOLD", "perp:para:10Y", "spot:PURR/USDC"]),
    );
    expect(keys("favorites")).toEqual(["outcome:standalone:42"]);
  });

  it("TradFi 子类只列有市场的那些", () => {
    expect(select(sources, { mainTab: "tradfi" }).subTabs).toEqual(["all", "commodities"]);
  });

  it("全局搜索按 ticker / dex 名命中，忽略当前 tab", () => {
    const result = select(sources, { mainTab: "spot" }, "para");
    expect(result.view).toBe("search");
    expect(result.rows.map((row) => row.key)).toEqual(["perp:para:10Y"]);
  });
});
