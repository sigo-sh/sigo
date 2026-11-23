import { describe, expect, it } from "vitest";

import type {
  OutcomeSelectorFacets,
  PerpSelectorFacets,
  SelectorFacets,
  SelectorMetric,
  SpotSelectorFacets,
} from "../facets/selectorFacets";
import { groupMarketsByKind } from "./grouping";
import { selectTopMovers } from "./topMovers";

function perp(
  key: string,
  change: SelectorMetric,
  volume: SelectorMetric,
  ordinal: number,
  extra: Partial<PerpSelectorFacets> = {},
): PerpSelectorFacets {
  const dex = key.includes(":") ? key.split(":")[0] : null;
  return {
    kind: "perp",
    key,
    ticker: key,
    searchTerms: [],
    isFavorite: false,
    metrics: { volume24h: volume, priceChange24h: change, openInterest: null },
    assetClass: { assetClass: "crypto", subClasses: [] },
    isHip3: dex !== null,
    isStrictVisible: true,
    isPreLaunch: false,
    listingOrder: { universe: dex === null ? "perp" : `perp:${dex}`, ordinal },
    ...extra,
  };
}

function spot(
  key: string,
  change: SelectorMetric,
  volume: SelectorMetric,
  ordinal: number,
  extra: Partial<SpotSelectorFacets> = {},
): SpotSelectorFacets {
  return {
    kind: "spot",
    key,
    ticker: key,
    searchTerms: [],
    isFavorite: false,
    metrics: { volume24h: volume, priceChange24h: change, openInterest: null },
    quote: "USDC",
    isStrict: true,
    isSelectorListed: true,
    isHiddenFromAllTab: false,
    listingOrder: { universe: "spot", ordinal },
    ...extra,
  };
}

const OUTCOME: OutcomeSelectorFacets = {
  kind: "outcome",
  key: "o1",
  ticker: "o1",
  searchTerms: [],
  isFavorite: false,
  metrics: { volume24h: 9_999, priceChange24h: null, openInterest: null },
  outcomeCategory: null,
};

const keys = (rows: ReadonlyArray<SelectorFacets>) => rows.map((row) => row.key);

describe("selectTopMovers", () => {
  const rows: ReadonlyArray<SelectorFacets> = [
    perp("BTC", 0.02, 900, 0),
    perp("ETH", -0.03, 800, 1),
    perp("HYPE", 0.08, 300, 159),
    perp("XTEN", null, 5, 234),
    perp("xyz:NVDA", 0.05, 100, 110_000),
    perp("xyz:STX", -0.01, 50, 110_142),
    spot("PURR/USDC", 0.0, 40, 10_000),
    spot("NEW/USDC", -0.2, 10, 11_188),
    OUTCOME,
  ];

  it("Gainers：只收正涨幅、按涨幅降序，Outcome 不进（All tab 口径）", () => {
    expect(keys(selectTopMovers(rows, { mode: "gainers", strict: true, limit: 10 }))).toEqual([
      "HYPE",
      "xyz:NVDA",
      "BTC",
    ]);
  });

  it("Losers：只收负涨幅、跌得最多在前", () => {
    expect(keys(selectTopMovers(rows, { mode: "losers", strict: true, limit: 10 }))).toEqual([
      "NEW/USDC",
      "ETH",
      "xyz:STX",
    ]);
  });

  it("Volume：按成交额降序并截断到 limit", () => {
    expect(keys(selectTopMovers(rows, { mode: "volume", strict: true, limit: 3 }))).toEqual([
      "BTC",
      "ETH",
      "HYPE",
    ]);
  });

  it("New：各 universe 按自己的下标算新旧（最新 = 该组末位），组间按名次交错、同名次成交额高的在前", () => {
    expect(keys(selectTopMovers(rows, { mode: "new", strict: true, limit: 6 }))).toEqual([
      // 名次 0：三组各自最新的一个
      "xyz:STX",
      "NEW/USDC",
      "XTEN",
      // 名次 1
      "HYPE",
      "xyz:NVDA",
      "PURR/USDC",
    ]);
  });

  it("遵守 Strict：Strict 下不可见的市场不进榜", () => {
    const strictRows = [
      perp("BTC", 0.02, 900, 0),
      perp("JUNK", 0.5, 1, 9, { isStrictVisible: false }),
    ];
    expect(keys(selectTopMovers(strictRows, { mode: "gainers", strict: true, limit: 5 }))).toEqual([
      "BTC",
    ]);
    expect(keys(selectTopMovers(strictRows, { mode: "gainers", strict: false, limit: 5 }))).toEqual(
      ["JUNK", "BTC"],
    );
  });
});

describe("groupMarketsByKind", () => {
  it("按 kind 分组并保持组内原顺序", () => {
    const grouped = groupMarketsByKind([
      spot("HYPE/USDC", 0, 1, 1),
      perp("HYPE", 0, 1, 1),
      OUTCOME,
      perp("HYPER", 0, 1, 2),
    ]);
    expect(keys(grouped.perp)).toEqual(["HYPE", "HYPER"]);
    expect(keys(grouped.spot)).toEqual(["HYPE/USDC"]);
    expect(keys(grouped.outcome)).toEqual(["o1"]);
  });
});
