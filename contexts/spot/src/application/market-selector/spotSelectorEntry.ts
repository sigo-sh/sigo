/**
 * Spot Selector Entry（ADR-0179）：spot 读模型 → 选择器端口 `SelectorEntry`。
 *
 * 选择器上 spot 行的判定在这里：计价币 facet（L1 名）、Strict Market、选择器上架 / All tab 隐藏、
 * 搜索词（只认显示名，ADR-0167）、排序指标、导航定位串。市值的展示口径见 `displayedSpotMarketCap`。
 */
import type BigNumber from "bignumber.js";

import {
  toSelectorMetrics,
  type IncrementalRowEntry,
  type SelectorEntry,
  type SpotSelectorFacets,
} from "@sigla/market-selector";

import type { SpotMarket } from "../../domain/entities/SpotMarket";
import { spotTickerFromAssetCtx, type SpotDailyChange } from "../../domain/entities/SpotTicker";
import type { SpotAssetCtx } from "../../domain/SpotAssetCtx";
import { spotMarketLocator } from "../market/spotMarketLocator";

/** 选择器 spot 行要读的窄行情值；`null` = 缺失（ctx 未到）。 */
export interface SpotSelectorTicker {
  readonly markPx: BigNumber | null;
  readonly dailyChange: SpotDailyChange | null;
  readonly volume24h: BigNumber | null;
  /** 自算市值（markPx × circulatingSupply），未经展示口径；展示前过 `displayedSpotMarketCap`。 */
  readonly computedMarketCap: BigNumber | null;
}

export interface SpotSelectorEntry extends SelectorEntry<SpotSelectorFacets, SpotSelectorTicker> {
  readonly market: SpotMarket;
  /** 规范定位串（`spotMarketLocator`）：显示名胜者为显示名 pair，撞车输家为 `@NNN`。导航用它。 */
  readonly locator: string;
}

/** 跨 kind 唯一的行键：facets `key` 与增量缓存 key 同一份。 */
function spotSelectorKey(market: SpotMarket): string {
  return `spot:${market.wsCoin}`;
}

export interface SpotSelectorSource {
  readonly market: SpotMarket;
  readonly locator: string;
  readonly ctx: SpotAssetCtx | undefined;
  readonly isFavorite: boolean;
}

export function toSpotSelectorEntry({
  market,
  locator,
  ctx,
  isFavorite,
}: SpotSelectorSource): SpotSelectorEntry {
  const ticker = ctx ? spotTickerFromAssetCtx(ctx) : undefined;
  const dailyChange = ticker?.dailyChange ?? null;
  const volume24h = ticker?.dayNtlVlm ?? null;
  return {
    facets: {
      kind: "spot",
      key: spotSelectorKey(market),
      ticker: market.baseDisplayName,
      // 只认显示名（官方搜 `USDT0` 0 条，ADR-0167）；计价币 facet 键 `quote` 仍是 L1 名。
      searchTerms: [market.displayName, market.quoteDisplayName],
      isFavorite,
      metrics: toSelectorMetrics({ volume24h, priceChange24h: dailyChange?.ratio }),
      quote: market.quote,
      isStrict: market.isStrict,
      isSelectorListed: market.isSelectorListed,
      isHiddenFromAllTab: market.isHiddenFromAllTab,
      // spotMeta universe 只追加：`universe[i].index` 越大越新（下单 asset id = 10000 + 它）。
      // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids
      listingOrder: { universe: "spot", ordinal: market.assetIndex },
    },
    ticker: {
      markPx: ticker?.markPx ?? null,
      dailyChange,
      volume24h,
      computedMarketCap: ticker?.marketCap ?? null,
    },
    market,
    locator,
  };
}

/**
 * spot 增量缓存条目（ADR-0151 决策 1）：markPx / prevDayPx（价、涨跌、市值）· dayNtlVlm ·
 * circulatingSupply（市值）。midPx 不进。🔴 entry 多暴露一个 ctx 字段，这里必须同步加上。
 */
export function spotSelectorCacheEntry(
  source: SpotSelectorSource,
): IncrementalRowEntry<SpotSelectorEntry> {
  const { market, ctx } = source;
  return {
    key: spotSelectorKey(market),
    compareInputs: [
      market,
      source.locator,
      ctx?.markPx,
      ctx?.prevDayPx,
      ctx?.dayNtlVlm,
      ctx?.circulatingSupply,
      source.isFavorite,
    ],
    project: () => toSpotSelectorEntry(source),
  };
}

/** 一轮 spot entry 的全部输入；hook 把它整体作为派生依赖。 */
export interface SpotSelectorInputs {
  readonly markets: ReadonlyArray<SpotMarket>;
  readonly ctxs: ReadonlyMap<string, SpotAssetCtx>;
  readonly favorites: ReadonlyArray<string>;
}

export function spotSelectorCacheEntries(
  inputs: SpotSelectorInputs,
): Array<IncrementalRowEntry<SpotSelectorEntry>> {
  return inputs.markets.map((market) =>
    spotSelectorCacheEntry({
      market,
      locator: spotMarketLocator(market, inputs.markets),
      ctx: inputs.ctxs.get(market.wsCoin),
      isFavorite: inputs.favorites.includes(market.wsCoin),
    }),
  );
}

/** spot token index → 显示名（perp 计价后缀查 dex 抵押币用，SIGLA-595）。 */
export function spotTokenSymbolByIndex(
  tokens: ReadonlyArray<{ readonly index: number; readonly displayName: string }>,
): ReadonlyMap<number, string> {
  return new Map(tokens.map((token) => [token.index, token.displayName]));
}
