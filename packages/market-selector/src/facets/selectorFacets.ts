/**
 * Selector Facets：选择器唯一认识的市场记录（ADR-0142 §2，端口 / 依赖倒置）。
 *
 * 本包不 import 任何 context。两壳各自把 perps / spot / outcome 读模型适配成这里的记录，
 * 分类、筛选、搜索、排序全部只看这些字段。字段只放「判定与排序需要的事实」，
 * 展示值（价格、funding、市值、概率摘要）留在壳的读模型里自己格式化（ADR-0142 §5）。
 */
import type BigNumber from "bignumber.js";

/**
 * Crypto 子类词表，顺序即展示顺序。
 * 与 `@sigla/perps` 的 `CRYPTO_SUB_CLASSES` 同值同序（官方 CoinSelector 顺序）；本包不能 import perps，
 * 这里是端口侧的词表，壳适配时由 TypeScript 结构检查两边一致。
 */
export const CRYPTO_SUB_CLASSES = ["ai", "layer1", "layer2", "defi", "gaming", "meme"] as const;
export type CryptoSubClass = (typeof CRYPTO_SUB_CLASSES)[number];

/** TradFi 子类词表，顺序即展示顺序。与 `@sigla/perps` 的 `TRADFI_SUB_CLASSES` 同值同序。 */
export const TRADFI_SUB_CLASSES = ["stocks", "indices", "commodities", "fx", "preipo"] as const;
export type TradfiSubClass = (typeof TRADFI_SUB_CLASSES)[number];

/**
 * Perp 资产类别 facet。形状与 `@sigla/perps` 的 `PerpAssetClass` 一致，壳可原样透传推导结果。
 * Crypto 子类可多属（INJ = layer1 + defi）；TradFi 子类唯一。
 */
export type SelectorAssetClass =
  | { readonly assetClass: "crypto"; readonly subClasses: ReadonlyArray<CryptoSubClass> }
  | { readonly assetClass: "tradfi"; readonly subClass: TradfiSubClass };

/**
 * 排序指标。`null` = 显式缺失（读模型没有这个数），任何排序方向下都沉底。
 *
 * 用 `number` 而非 BigNumber（ADR-0151 决策 2）：它**只参与排序比较**——不展示、不进下游金融计算、
 * 不持久化，落在 `financial-arithmetic.md`「仅排序比较」例外里。展示值壳自己拿 BigNumber 格式化。
 * 壳一律经 {@link toSelectorMetrics} 从读模型的 BigNumber 降下来，不要自己 `.toNumber()`。
 */
export type SelectorMetric = number | null;

/**
 * 读模型 BigNumber → 排序指标，投影时每行每指标调一次。缺失、NaN、±Infinity（含超出 double 范围）
 * ⇒ `null`。double 的 15–17 位有效数字足以区分成交额 / 涨跌 / OI 的大小顺序（对拍测试守护）。
 */
export function toSelectorMetric(value: BigNumber | null | undefined): SelectorMetric {
  if (value === null || value === undefined || !value.isFinite()) return null;
  const metric = value.toNumber();
  return Number.isFinite(metric) ? metric : null;
}

export interface SelectorMetrics {
  /** 24h 名义成交额（计价币口径）。 */
  readonly volume24h: SelectorMetric;
  /** 24h 涨跌幅，比率口径（+5% = 0.05）；只用于排序。 */
  readonly priceChange24h: SelectorMetric;
  /** 名义未平仓量（计价币口径）。spot 没有 OI，恒为 `null`。 */
  readonly openInterest: SelectorMetric;
}

/** 读模型侧的三项 BigNumber 指标；该 kind 没有的指标省略（spot 无 OI、outcome 无涨跌）。 */
export interface SelectorMetricSources {
  readonly volume24h?: BigNumber | null | undefined;
  readonly priceChange24h?: BigNumber | null | undefined;
  readonly openInterest?: BigNumber | null | undefined;
}

/** 壳投影行时的唯一入口：三项指标一次经 {@link toSelectorMetric} 降为排序指标，省略的记 `null`。 */
export function toSelectorMetrics(sources: SelectorMetricSources): SelectorMetrics {
  return {
    volume24h: toSelectorMetric(sources.volume24h),
    priceChange24h: toSelectorMetric(sources.priceChange24h),
    openInterest: toSelectorMetric(sources.openInterest),
  };
}

/**
 * 上架顺序（涨跌榜「New」用）：HL 的 universe 只追加不重排，资产在**同一个 universe** 里的下标越大越新
 * （asset id 即下标派生，https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids；
 * 2026-11-07 mainnet 实测 `meta` 头为 BTC / ETH / ATOM、尾为 AZTEC / XTEN，`spotMeta` 与 HIP-3 dex 同序）。
 * 不同 universe 的下标互不可比，故带上 universe 名：主 DEX perp、每个 HIP-3 dex、spot 各成一组。
 */
export interface SelectorListingOrder {
  /** universe 名：主 DEX perp / `perp:<dex>` / `spot`，由 context 填，本包只按它分组。 */
  readonly universe: string;
  /** 在该 universe 里的上架次序（越大越新）；asset id 或 universe 下标均可，同 universe 内单调即可。 */
  readonly ordinal: number;
}

interface SelectorFacetsBase {
  /** 市场全局唯一键（跨 kind 唯一，壳自定，例如 perp coin / spot pair / outcome id）。也是排序的最终兜底键。 */
  readonly key: string;
  /** 搜索的第一档字段：ticker 完全相等 > ticker 前缀。 */
  readonly ticker: string;
  /**
   * 搜索的第三档字段（子串匹配，大小写不敏感）：显示名、annotation keywords、dex 名、spot 全名、
   * outcome 问题文本……由壳按 spec §4 填入，本包不区分来源。
   */
  readonly searchTerms: ReadonlyArray<string>;
  readonly isFavorite: boolean;
  readonly metrics: SelectorMetrics;
}

export interface PerpSelectorFacets extends SelectorFacetsBase {
  readonly kind: "perp";
  /** `null` = HIP-3 annotation 无法归类（如 `para:10Y`），只进 All 与搜索。 */
  readonly assetClass: SelectorAssetClass | null;
  /**
   * 是否 builder-deployed（HIP-3）市场。HIP-3 不进 Crypto tab / Crypto 子类（与 HL 官方同口径，
   * ADR-0143），crypto 类 HIP-3 资产只进 All 与搜索；TradFi 全由 HIP-3 提供，不看它。
   */
  readonly isHip3: boolean;
  /**
   * Strict 模式下是否可见（perps「Strict 可见永续市场」谓词的结果，壳按当前网络填写）。
   * 本包不认识 network / delisted，也不自拼判据，只读这个布尔；只约束 All 与搜索（ADR-0143）。
   */
  readonly isStrictVisible: boolean;
  /** `isPreLaunchMarket` 的结果；只影响徽章，不影响归属（Pre-launch 留在 Crypto）。 */
  readonly isPreLaunch: boolean;
  readonly listingOrder: SelectorListingOrder;
}

export interface SpotSelectorFacets extends SelectorFacetsBase {
  readonly kind: "spot";
  /** 计价币符号（USDC / USDT0…），Spot 子类从它派生。 */
  readonly quote: string;
  /** 是否属于 Strict 集合（**Strict Market**）。Strict 开时 All / Spot tab 与搜索只收 strict spot。 */
  readonly isStrict: boolean;
  /**
   * 是否在选择器上架（spot「选择器上架」谓词的结果）。`false` ⇒ 任何 tab（含 Favorites）与搜索都不出现，
   * 也不派生计价币子类；与 Strict 无关。本包不自拼判据，只读这个布尔。
   */
  readonly isSelectorListed: boolean;
  /** 是否在 All tab 隐藏（spot「All tab 隐藏」谓词的结果）。只约束 All，Spot / Favorites / 搜索照常。 */
  readonly isHiddenFromAllTab: boolean;
  readonly listingOrder: SelectorListingOrder;
}

export interface OutcomeSelectorFacets extends SelectorFacetsBase {
  readonly kind: "outcome";
  /** outcome `categoryKey`；缺失传 `null`，归 `other` 子类。 */
  readonly outcomeCategory: string | null;
}

export type SelectorFacets = PerpSelectorFacets | SpotSelectorFacets | OutcomeSelectorFacets;

export type SelectorMarketKind = SelectorFacets["kind"];
