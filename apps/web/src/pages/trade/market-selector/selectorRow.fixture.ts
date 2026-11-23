/** 选择器组件测试的行夹具：直接给出适配器输出形状，组件测试不依赖三个 context 的读模型。 */
import BigNumber from "bignumber.js";

import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  selectMarkets,
  toSelectorMetrics,
  type MarketSelectorPreferences,
  type MarketSelectorSelection,
} from "@sigla/market-selector";

import { emptyCells, type SelectorRow } from "./selectorRows";

export function perpRow(
  coin: string,
  overrides: {
    readonly dex?: string;
    readonly isPreLaunch?: boolean;
    readonly volume?: string;
  } = {},
): SelectorRow {
  return {
    kind: "perp",
    key: `perp:${coin}`,
    ticker: coin,
    searchTerms: [],
    isFavorite: false,
    metrics: toSelectorMetrics({ volume24h: new BigNumber(overrides.volume ?? "100") }),
    assetClass:
      overrides.dex === undefined
        ? { assetClass: "crypto", subClasses: [] }
        : { assetClass: "tradfi", subClass: "preipo" },
    isHip3: overrides.dex !== undefined,
    isStrictVisible: true,
    isPreLaunch: overrides.isPreLaunch ?? false,
    listingOrder: {
      universe: overrides.dex === undefined ? "perp" : `perp:${overrides.dex}`,
      ordinal: 0,
    },
    display: {
      target: { kind: "perp", key: coin },
      label: coin,
      base: coin,
      quote: "USDC",
      asset: { kind: "fallback" },
      favorite: { kind: "perp", key: coin },
      leverage: "10x",
      ...(overrides.dex === undefined ? {} : { dex: overrides.dex }),
      cells: { ...emptyCells(), lastPrice: { text: "120", tone: "default" } },
    },
  };
}

export function spotRow(base: string, quote: string, quoteLabel = quote): SelectorRow {
  return {
    kind: "spot",
    key: `spot:${base}/${quote}`,
    ticker: base,
    searchTerms: [],
    isFavorite: false,
    metrics: toSelectorMetrics({ volume24h: new BigNumber("10") }),
    quote,
    isStrict: true,
    isSelectorListed: true,
    isHiddenFromAllTab: false,
    listingOrder: { universe: "spot", ordinal: 0 },
    display: {
      target: { kind: "spot", key: `${base}/${quoteLabel}` },
      label: base,
      base,
      quote: quoteLabel,
      asset: { kind: "fallback" },
      favorite: { kind: "spot", key: `@${base}` },
      cells: { ...emptyCells(), lastPrice: { text: "1", tone: "default" } },
    },
  };
}

export function outcomeRow(
  title: string,
  overrides: { readonly venue?: string; readonly isFavorite?: boolean } = {},
): SelectorRow {
  return {
    kind: "outcome",
    key: `outcome:${title}`,
    ticker: title,
    searchTerms: [],
    isFavorite: overrides.isFavorite ?? false,
    metrics: toSelectorMetrics({ volume24h: new BigNumber("10") }),
    outcomeCategory: "sports",
    display: {
      target: { kind: "outcome", key: `${title}-slug` },
      label: title,
      base: title,
      asset: { kind: "fallback" },
      favorite: { kind: "outcome", key: "question:42" },
      ...(overrides.venue === undefined ? {} : { venue: overrides.venue }),
      cells: {
        ...emptyCells(),
        lastPrice: { text: "78%", tone: "default" },
        chance: { text: "SF 78% · ARI 22% +1", tone: "default" },
      },
    },
  };
}

export function selectionOf(
  rows: ReadonlyArray<SelectorRow>,
  preferences: Partial<MarketSelectorPreferences> = {},
  searchQuery = "",
): MarketSelectorSelection<SelectorRow> {
  return selectMarkets(rows, {
    preferences: { ...DEFAULT_MARKET_SELECTOR_PREFERENCES, ...preferences },
    searchQuery,
  });
}
