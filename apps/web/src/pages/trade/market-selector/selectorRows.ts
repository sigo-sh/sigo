/**
 * 选择器 display 投影（ADR-0179）：各 context 发布的 Selector Entry → 选择器行（facets + 展示格）。
 *
 * 业务判定（资产类别、可发现 dex、Strict、计价币、市值口径、outcome 主行）全在 perps / spot / outcome
 * 的 `to<Kind>SelectorEntry`；分类、筛选、搜索、排序在 `@sigla/market-selector`。这里只走现有展示门
 * 把 entry 的 BigNumber 窄行情值格式化成单元格文本（镜像权威值门 / 紧凑量级，ADR-0142 §5）。
 */
import type BigNumber from "bignumber.js";

import {
  isSelectorEntryKind,
  type IncrementalRowEntry,
  type MarketSelectorColumn,
  type SelectorFacets,
} from "@sigla/market-selector";
import type { OutcomeCard, OutcomeChanceSummary, OutcomeSelectorEntry } from "@sigla/outcome";
import type { PerpMarket, PerpSelectorEntry } from "@sigla/perps";
import {
  formatOfficialQuote,
  formatPercent,
  formatRatioPercent,
  ratioToPercent,
  withThousands,
} from "@sigla/shared-kernel";
import type { SpotMarket, SpotMarketCapDisplay, SpotSelectorEntry } from "@sigla/spot";

export type SelectorCellTone = "default" | "positive" | "negative" | "muted";

export interface SelectorCell {
  readonly text: string;
  readonly tone: SelectorCellTone;
}

/** 有数值的列（`market` 是名称 + 徽章格，`expiry` 读模型没有，均不在此）。 */
export type SelectorValueColumn = Exclude<MarketSelectorColumn, "market" | "expiry">;

export interface SelectorTarget {
  readonly kind: SelectorFacets["kind"];
  readonly key: string;
}

export type SelectorRowAsset =
  | { readonly kind: "perp"; readonly coin: string }
  | { readonly kind: "spot"; readonly tokenId: string }
  | { readonly kind: "fallback" };

export type SelectorFavoriteTarget =
  | { readonly kind: "perp"; readonly key: string }
  | { readonly kind: "spot"; readonly key: string }
  | { readonly kind: "outcome"; readonly key: OutcomeCard["identityKey"] };

export interface SelectorRowDisplay {
  readonly target: SelectorTarget;
  /** 名称格主文本。 */
  readonly label: string;
  /** 头像 fallback 与 testid 用的基础符号（perp coin / spot base / outcome 标题）。 */
  readonly base: string;
  readonly quote?: string;
  readonly asset: SelectorRowAsset;
  /** 收藏 store 的键：perp coin / spot wsCoin / outcome identityKey。 */
  readonly favorite: SelectorFavoriteTarget;
  /** perp 最大杠杆徽章文本（`40x`）。 */
  readonly leverage?: string;
  /** HIP-3 perp 的部署 dex（`xyz` / `para` …）。 */
  readonly dex?: string;
  /** outcome venue 徽章（数据原样）。 */
  readonly venue?: string;
  /** 各列单元格；`null` = 缺失，渲染成缺值占位。 */
  readonly cells: Readonly<Record<SelectorValueColumn, SelectorCell | null>>;
}

/** 选择器行 = 包认识的 facets + 壳自己的展示格。`selectMarkets` 泛型原样带回。 */
export type SelectorRow = SelectorFacets & { readonly display: SelectorRowDisplay };

/** 三个 context 的 entry；壳拼接后逐个做 display 投影。 */
export type MarketSelectorEntry = PerpSelectorEntry | SpotSelectorEntry | OutcomeSelectorEntry;

function cell(text: string, tone: SelectorCellTone = "default"): SelectorCell {
  return { text, tone };
}

/** 全缺失的单元格集合；各 kind 只覆盖自己有的列。 */
export function emptyCells(): Record<SelectorValueColumn, SelectorCell | null> {
  return {
    lastPrice: null,
    chance: null,
    change24h: null,
    funding8h: null,
    volume24h: null,
    openInterest: null,
    marketCap: null,
  };
}

/** 列表里的 last / 24h 变动都是只读镜像：走 entity 镜像权威值门（HALF_UP，ADR-0134 门 1）。 */
function formatPrice(
  value: BigNumber | null,
  market: PerpMarket | SpotMarket,
): SelectorCell | null {
  if (value === null) return null;
  try {
    return cell(market.formatOfficialPriceFormatted(value));
  } catch {
    return null;
  }
}

function formatPriceChange(
  absolute: BigNumber | null,
  ratio: BigNumber | null,
  market: PerpMarket | SpotMarket,
): SelectorCell | null {
  if (absolute === null || ratio === null) return null;
  const sign = absolute.isPositive() ? "+" : absolute.isNegative() ? "-" : "";
  try {
    const absoluteText = absolute.isZero()
      ? "0"
      : market.formatOfficialPriceFormatted(absolute.abs());
    const percentage = withThousands(formatRatioPercent(ratio.abs(), 2));
    const tone = ratio.isPositive() ? "positive" : ratio.isNegative() ? "negative" : "muted";
    return cell(`${sign}${absoluteText} / ${sign}${percentage}%`, tone);
  } catch {
    return null;
  }
}

function formatChanceText(value: BigNumber | undefined): string | null {
  return value === undefined ? null : `${withThousands(formatRatioPercent(value, 0))}%`;
}

/**
 * Outcome 概率摘要格（spec §6）：二元 = Yes 概率；多选项 = `SF 78% · ARI 22%`，超过 2 项追加 `+N`。
 * 领先项与前 N 的派生在 outcome `domain/calculators/`，这里只拼文本。
 */
function formatChanceSummary(summary: OutcomeChanceSummary): SelectorCell | null {
  if (summary.kind === "yesNo") {
    const text = formatChanceText(summary.yesChance);
    return text === null ? null : cell(text);
  }
  if (summary.top.length === 0) return null;
  const entries = summary.top
    .map((entry) => `${entry.label} ${formatChanceText(entry.chance) ?? "--"}`)
    .join(" · ");
  return cell(
    summary.remainingCount > 0 ? `${entries} +${String(summary.remainingCount)}` : entries,
  );
}

function formatFunding(value: BigNumber | null): SelectorCell | null {
  if (value === null) return null;
  const percentage = ratioToPercent(value);
  const isPositive = percentage.isPositive() && !percentage.isZero();
  const tone = isPositive ? "positive" : percentage.isZero() ? "muted" : "negative";
  return cell(`${isPositive ? "+" : ""}${withThousands(formatPercent(percentage, 4))}%`, tone);
}

/**
 * 成交量 / 市值的紧凑量级展示（K / M / B）：缩放后 2dp，方向 HALF_UP 与镜像门同源，
 * 但缩放值不是 2dp quote 金额形态、不进四门（同 SIGLA-738 对 portfolio 14D Volume 的处理）；
 * <1000 的原值是只读对账列，直接走镜像门。
 */
function abbreviateUsd(value: BigNumber | null): SelectorCell | null {
  if (value === null || !value.isFinite() || value.isNaN()) return null;
  const absolute = value.abs();
  if (absolute.isGreaterThanOrEqualTo("1e9")) return cell(compactUsd(value.dividedBy("1e9"), "B"));
  if (absolute.isGreaterThanOrEqualTo("1e6")) return cell(compactUsd(value.dividedBy("1e6"), "M"));
  if (absolute.isGreaterThanOrEqualTo("1e3")) return cell(compactUsd(value.dividedBy("1e3"), "K"));
  return cell(`$${formatOfficialQuote(value)}`);
}

function compactUsd(scaled: BigNumber, suffix: "K" | "M" | "B"): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 紧凑量级展示（缩放后 2dp），非 quote 金额四门形态；方向 HALF_UP 与镜像门同源
  return `$${withThousands(scaled.toFixed(2))}${suffix}`;
}

function projectPerpRow({ facets, ticker, market, label, quote }: PerpSelectorEntry): SelectorRow {
  const dailyChange = ticker.dailyChange;
  return {
    ...facets,
    display: {
      target: { kind: "perp", key: market.coin },
      label,
      base: market.coin,
      // dex 抵押币符号（SIGLA-595）；解析不到就不显示，不臆造 USDC。
      ...(quote === undefined ? {} : { quote }),
      asset: { kind: "perp", coin: market.coin },
      favorite: { kind: "perp", key: market.coin },
      leverage: `${String(market.maxLeverage)}x`,
      ...(market.perpDex === null ? {} : { dex: market.perpDex }),
      cells: {
        ...emptyCells(),
        lastPrice: formatPrice(ticker.markPx, market),
        change24h: formatPriceChange(dailyChange?.diff ?? null, dailyChange?.ratio ?? null, market),
        funding8h: formatFunding(ticker.funding8h),
        volume24h: abbreviateUsd(ticker.volume24h),
        openInterest: abbreviateUsd(ticker.openInterest),
      },
    },
  };
}

function projectSpotRow(
  { facets, ticker, market, locator }: SpotSelectorEntry,
  marketCap: SpotMarketCapDisplay,
): SelectorRow {
  const dailyChange = ticker.dailyChange;
  const displayedMarketCap = marketCap.displayedOf(market.name, ticker.computedMarketCap);
  return {
    ...facets,
    display: {
      target: { kind: "spot", key: locator },
      label: market.baseDisplayName,
      base: market.baseDisplayName,
      quote: market.quoteDisplayName,
      asset: { kind: "spot", tokenId: market.tokenId },
      favorite: { kind: "spot", key: market.wsCoin },
      cells: {
        ...emptyCells(),
        lastPrice: formatPrice(ticker.markPx, market),
        change24h: formatPriceChange(dailyChange?.diff ?? null, dailyChange?.ratio ?? null, market),
        volume24h: abbreviateUsd(ticker.volume24h),
        marketCap: abbreviateUsd(displayedMarketCap),
      },
    },
  };
}

function projectOutcomeRow({
  facets,
  ticker,
  card,
  primarySlug,
}: OutcomeSelectorEntry): SelectorRow {
  const leadingChance = formatChanceText(ticker.leadingChance ?? undefined);
  return {
    ...facets,
    display: {
      target: { kind: "outcome", key: primarySlug },
      label: card.title,
      base: card.title,
      asset: { kind: "fallback" },
      favorite: { kind: "outcome", key: card.identityKey },
      ...(card.venue === undefined ? {} : { venue: card.venue }),
      cells: {
        ...emptyCells(),
        // 混排视图的 Last Price 格显示领先项概率，24h Change 缺失（spec §6）。
        lastPrice: leadingChance === null ? null : cell(leadingChance),
        chance: formatChanceSummary(ticker.chanceSummary),
        volume24h: abbreviateUsd(ticker.volume24h),
        openInterest: abbreviateUsd(ticker.openInterest),
      },
    },
  };
}

/** 单行 display 投影：entry → 选择器行。成员、顺序由 `selectMarkets` 决定。 */
export function projectSelectorRow(
  entry: MarketSelectorEntry,
  marketCap: SpotMarketCapDisplay,
): SelectorRow {
  if (isSelectorEntryKind(entry, "perp")) return projectPerpRow(entry);
  if (isSelectorEntryKind(entry, "spot")) return projectSpotRow(entry, marketCap);
  return projectOutcomeRow(entry);
}

/**
 * display 投影的增量缓存条目（ADR-0151 决策 1）：entry 未变即同一引用（context 侧已按 wire 原值增量），
 * 故比较输入只有 `entry`；spot 行额外比本行命中的市值覆盖项（覆盖表整表换新不牵连未命中的行）。
 */
export function selectorRowEntry(
  entry: MarketSelectorEntry,
  marketCap: SpotMarketCapDisplay,
): IncrementalRowEntry<SelectorRow> {
  return {
    key: entry.facets.key,
    compareInputs: isSelectorEntryKind(entry, "spot")
      ? [entry, marketCap.overrideOf(entry.market.name)]
      : [entry],
    project: () => projectSelectorRow(entry, marketCap),
  };
}
