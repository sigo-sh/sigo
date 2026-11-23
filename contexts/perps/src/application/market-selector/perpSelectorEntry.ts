/**
 * Perp Selector Entry（ADR-0179）：perps 读模型 → 选择器端口 `SelectorEntry`。
 *
 * 选择器上 perp 行的全部业务判定在这里：HIP-3 可发现过滤（ADR-0142 §4）、资产类别、Strict 可见
 * （ADR-0143）、Pre-launch、dex 抵押币计价（SIGLA-595）、排序指标。两壳只拿 entry 做格式化。
 */
import type BigNumber from "bignumber.js";

import {
  toSelectorMetrics,
  type IncrementalRowEntry,
  type PerpSelectorFacets,
  type SelectorEntry,
} from "@sigla/market-selector";
import type { Network } from "@sigla/shared-kernel";

import type { AssetCtx, PerpAnnotation } from "../../domain/entities/AssetCtx";
import { isPreLaunchMarket } from "../../domain/entities/perpDexMarket";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import { tickerFromAssetCtx, type DailyChange } from "../../domain/entities/Ticker";
import { isDiscoverablePerpMarket } from "../../domain/value-objects/discoverablePerpDex";
import { derivePerpAssetClass } from "../../domain/value-objects/perpAssetClass";
import { isStrictVisiblePerpMarket } from "../../domain/value-objects/strictVisiblePerpMarket";

/** 选择器 perp 行要读的窄行情值；`null` = 该值缺失（不可用 / ctx 未到）。 */
export interface PerpSelectorTicker {
  readonly markPx: BigNumber | null;
  /** Mark-vs-prevDayPx 日变化（diff + ratio）。 */
  readonly dailyChange: DailyChange | null;
  readonly funding8h: BigNumber | null;
  /** 24h 名义成交额。 */
  readonly volume24h: BigNumber | null;
  /** OI 名义额（openInterest × markPx）。 */
  readonly openInterest: BigNumber | null;
}

export interface PerpSelectorEntry extends SelectorEntry<PerpSelectorFacets, PerpSelectorTicker> {
  readonly market: PerpMarket;
  /** 名称主文本：annotation 显示名，缺省为 base symbol。 */
  readonly label: string;
  /** 该 dex 抵押币符号（`spotMeta.tokens[collateralToken]`）；解析不到为 `undefined`，不臆造 USDC。 */
  readonly quote: string | undefined;
}

/** 单行投影的输入：wire ctx 原值 + 本行已解析好的元数据。 */
/** 跨 kind 唯一的行键：facets `key` 与增量缓存 key 同一份。 */
function perpSelectorKey(market: PerpMarket): string {
  return `perp:${market.coin}`;
}

export interface PerpSelectorSource {
  readonly market: PerpMarket;
  readonly ctx: AssetCtx | undefined;
  readonly annotation: PerpAnnotation | undefined;
  /** `perpCategories` 里该 coin 的原值；主 dex 不看它。 */
  readonly category: string | undefined;
  readonly quote: string | undefined;
  readonly isFavorite: boolean;
}

/** HIP-3 coin `xyz:NVDA` 的 ticker 是 `NVDA`（搜索第一档按它比，dex 另有徽章）。 */
export function toPerpSelectorEntry(
  { market, ctx, annotation, category, quote, isFavorite }: PerpSelectorSource,
  network: Network,
): PerpSelectorEntry {
  const ticker = ctx ? tickerFromAssetCtx(market.coin, ctx) : undefined;
  const dailyChange = ticker?.dailyChange ?? null;
  const volume24h = ticker?.isDayNtlVlmAvailable ? ticker.dayNtlVlm : null;
  const openInterest = ticker?.isOiUsdAvailable ? ticker.oiUsd : null;
  const symbol = market.baseSymbol;
  return {
    facets: {
      kind: "perp",
      key: perpSelectorKey(market),
      ticker: symbol,
      // spec §4：显示名、annotation keywords、dex 名（完整 coin 兼容 `xyz:` 前缀搜法）。
      searchTerms: [
        market.coin,
        ...(annotation?.displayName === undefined ? [] : [annotation.displayName]),
        ...(annotation?.keywords ?? []),
        ...(market.perpDex === null ? [] : [market.perpDex]),
      ],
      isFavorite,
      metrics: toSelectorMetrics({ volume24h, priceChange24h: dailyChange?.ratio, openInterest }),
      assetClass: derivePerpAssetClass(market, category),
      isHip3: !market.isMainDex,
      isStrictVisible: isStrictVisiblePerpMarket(market, network),
      isPreLaunch: isPreLaunchMarket(market),
      // universe 只追加：同 dex 内 asset id 越大越新（主 DEX = 下标，HIP-3 = 100000 + dex×10000 + 下标）。
      // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids
      listingOrder: {
        universe: market.perpDex === null ? "perp" : `perp:${market.perpDex}`,
        ordinal: market.assetIndex,
      },
    },
    ticker: {
      markPx: ticker?.markPx ?? null,
      dailyChange,
      funding8h: ticker?.funding8h ?? null,
      volume24h,
      openInterest,
    },
    market,
    label: annotation?.displayName ?? symbol,
    quote,
  };
}

/**
 * perp 增量缓存条目（ADR-0151 决策 1）。比较输入 = entry 暴露字段**实际读到**的 wire 原值，在构造
 * Ticker 之前判完：markPx / prevDayPx（价、涨跌、OI 名义额）· funding（8h Funding）· dayNtlVlm ·
 * openInterest。midPx / oraclePx / premium / dayBaseVlm 不进——放进来只会让每轮轮询都判「变了」。
 * 🔴 entry 多暴露一个 ctx 字段，这里必须同步加上（`perpSelectorEntry.test.ts` 按字段逐个守）。
 */
export function perpSelectorCacheEntry(
  source: PerpSelectorSource,
  network: Network,
): IncrementalRowEntry<PerpSelectorEntry> {
  const { market, ctx } = source;
  return {
    key: perpSelectorKey(market),
    compareInputs: [
      market,
      ctx?.markPx,
      ctx?.prevDayPx,
      ctx?.funding,
      ctx?.dayNtlVlm,
      ctx?.openInterest,
      source.annotation,
      source.category,
      source.quote,
      source.isFavorite,
      network,
    ],
    project: () => toPerpSelectorEntry(source, network),
  };
}

/** 一轮 perp entry 的全部输入；hook 把它整体作为派生依赖，组装只读这里，结构上漏不了依赖。 */
export interface PerpSelectorInputs {
  readonly markets: ReadonlyArray<PerpMarket>;
  readonly ctxs: ReadonlyMap<string, AssetCtx>;
  readonly discoverableHip3Dexes: ReadonlySet<string>;
  readonly categories: ReadonlyMap<string, string> | undefined;
  readonly annotations: ReadonlyMap<string, PerpAnnotation>;
  /** dex（主 dex = `""`）→ 抵押币 token index；multiverse 未就绪为 `undefined`。 */
  readonly collateralTokenIndexes: ReadonlyMap<string, number> | undefined;
  /** spot token index → 符号，由壳从 `@sigla/spot` 取来注入（perps 不依赖 spot）。 */
  readonly tokenSymbolByIndex: ReadonlyMap<number, string>;
  readonly favorites: ReadonlyArray<string>;
  readonly network: Network;
}

/** 本轮条目：只收可发现 Perp Dex 的 live 市场（ADR-0142 §4），每行解析一次 dex 抵押币。 */
export function perpSelectorCacheEntries(
  inputs: PerpSelectorInputs,
): Array<IncrementalRowEntry<PerpSelectorEntry>> {
  const entries: Array<IncrementalRowEntry<PerpSelectorEntry>> = [];
  for (const market of inputs.markets) {
    if (!isDiscoverablePerpMarket(market, inputs.discoverableHip3Dexes)) continue;
    const collateralIndex = inputs.collateralTokenIndexes?.get(market.perpDex ?? "");
    entries.push(
      perpSelectorCacheEntry(
        {
          market,
          ctx: inputs.ctxs.get(market.coin),
          annotation: inputs.annotations.get(market.coin),
          category: inputs.categories?.get(market.coin),
          quote:
            collateralIndex === undefined
              ? undefined
              : inputs.tokenSymbolByIndex.get(collateralIndex),
          isFavorite: inputs.favorites.includes(market.coin),
        },
        inputs.network,
      ),
    );
  }
  return entries;
}
