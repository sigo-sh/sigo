/**
 * mobile 市场列表的 display 投影（ADR-0179）：各 context 发布的 Selector Entry → 列表行（facets + 展示格）。
 *
 * 业务判定（资产类别、可发现 dex、Strict、dex 抵押币计价、outcome 主行）全在 perps / spot / outcome 的
 * `to<Kind>SelectorEntry`；分类、筛选、搜索、排序在 `@sigla/market-selector`。这里只走 mobile 现有展示门
 * （`compactUsd` / `formatRatioPercent` / entity 镜像价格门）把 entry 的 BigNumber 窄行情值格式化成文本。
 * picker sheet、All markets 页与首页预览共用这一份（spec §9）。
 */
import type BigNumber from "bignumber.js";

import {
  isSelectorEntryKind,
  type IncrementalRowEntry,
  type MarketLogo,
  type SelectorFacets,
  type TradfiSubClass,
} from "@sigla/market-selector";
import type { OutcomeCard, OutcomeChanceSummary, OutcomeSelectorEntry } from "@sigla/outcome";
import type { PerpMarket, PerpSelectorEntry } from "@sigla/perps";
import { formatRatioPercent, withThousands } from "@sigla/shared-kernel";
import type { SpotMarket, SpotSelectorEntry } from "@sigla/spot";

import { compactUsd } from "../format/compactUsd";
import type { TradeSurfaceTarget } from "./tradeTarget";

export type MarketListTone = "positive" | "negative" | "muted";

export interface MarketListChange {
  readonly text: string;
  readonly tone: MarketListTone;
}

/** 混排视图副行的归属说明（稿 `TradFi · Stocks` / `Outcome · Economics`）；文案由行按键翻译。 */
export type MarketListRowContext =
  | { readonly kind: "tradfi"; readonly subClass: TradfiSubClass }
  | { readonly kind: "outcome"; readonly category: string };

/** 收藏 store 的键：perp coin / spot wsCoin / outcome identityKey，三个 context 各自一份（ADR-0093）。 */
export type MarketListFavoriteKey =
  | { readonly kind: "perp"; readonly key: string }
  | { readonly kind: "spot"; readonly key: string }
  | { readonly kind: "outcome"; readonly key: OutcomeCard["identityKey"] };

/**
 * 选中后要去的地方：perp / spot 走交易目标 seam；outcome 带交易目标（主行 slug，选择器进交易面用）
 * 与卡片视图模型（首页 / Markets 的只读详情用）。
 */
export type MarketListSelection =
  | { readonly kind: "trade"; readonly target: TradeSurfaceTarget }
  | {
      readonly kind: "outcome";
      readonly card: OutcomeCard;
      readonly target: Extract<TradeSurfaceTarget, { readonly kind: "outcome" }>;
    };

export interface MarketListRowDisplay {
  /** 完整名称（读屏名 / 搜索态比对用）：perp `BTC`、spot `HYPE/USDC`、outcome 问题文本。 */
  readonly label: string;
  /** 名称行的粗体段：perp / spot 的 base，outcome 即问题文本。 */
  readonly nameBase: string;
  /** 名称行的弱化计价段（perp `-USDC` / spot `/USDC`）；perp 抵押币解析不到时为 `null`，不臆造 USDC。 */
  readonly nameSuffix: string | null;
  /** 行图标（Market Identity 同一套 logo 标识）：outcome 没有资产 logo。 */
  readonly logo: MarketLogo;
  /** perp 最大杠杆徽章（`40×`）。 */
  readonly leverage: string | null;
  /** HIP-3 perp 的部署 dex（`xyz` / `para` …）。 */
  readonly dex: string | null;
  /** 右上价格（perp 行渲染时再用实时 mid 覆盖）；outcome 是领先项概率。`null` = 缺失。 */
  readonly priceText: string | null;
  /** perp 行实时 mid 的格式化门（entity 官方价格门）；其余 kind 为 `null`，只显示快照价。 */
  readonly formatLivePrice: ((mid: string) => string | null) | null;
  /** Outcome 视图右上的概率摘要（`SF 78% · ARI 22% +1`）；其余 kind 为 `null`。 */
  readonly chanceSummaryText: string | null;
  /** 右下 24h 涨跌；outcome 恒缺失。 */
  readonly change: MarketListChange | null;
  /** 左下成交额。 */
  readonly volumeText: string | null;
  /** 非策展市场（「All tokens」下才露出）：spot 非 Strict Market / perp 非 Strict 可见，行内标 Unverified。 */
  readonly isUnverified: boolean;
  /** 混排视图副行的归属说明；perp 非 TradFi 与 spot 为 `null`。 */
  readonly context: MarketListRowContext | null;
  readonly favorite: MarketListFavoriteKey;
  readonly selection: MarketListSelection;
  /** testID 后缀：perp coin / spot pair（`/` 换 `-`）/ outcome identityKey。 */
  readonly testKey: string;
}

/** 列表行 = 包认识的 facets + 壳自己的展示格。`selectMarkets` 泛型原样带回。 */
export type MarketListRow = SelectorFacets & { readonly display: MarketListRowDisplay };

/** 三个 context 的 entry；壳拼接后逐个做 display 投影。 */
export type MarketListEntry = PerpSelectorEntry | SpotSelectorEntry | OutcomeSelectorEntry;

/** 只读镜像价：走 entity 的官方价格门；门抛错（非有限值）按缺失处理，不让一行拖垮整表。 */
function formatPrice(
  value: BigNumber | string | null,
  market: PerpMarket | SpotMarket,
): string | null {
  if (value === null) return null;
  try {
    return market.formatOfficialPriceFormatted(value);
  } catch {
    return null;
  }
}

function formatChange(ratio: BigNumber | null): MarketListChange | null {
  if (ratio === null || !ratio.isFinite()) return null;
  const sign = ratio.isPositive() && !ratio.isZero() ? "+" : "";
  const tone: MarketListTone = ratio.isZero()
    ? "muted"
    : ratio.isPositive()
      ? "positive"
      : "negative";
  return { text: `${sign}${withThousands(formatRatioPercent(ratio, 2))}%`, tone };
}

function formatUsd(value: BigNumber | null): string | null {
  return value === null || !value.isFinite() ? null : compactUsd(value);
}

function formatChance(value: BigNumber | undefined): string | null {
  return value === undefined ? null : `${withThousands(formatRatioPercent(value, 0))}%`;
}

/**
 * Outcome 概率摘要（spec §6）：二元 = Yes 概率；多选项 = `SF 78% · ARI 22%`，超过 2 项追加 `+N`。
 * 领先项与前 N 的派生在 outcome `domain/calculators/`，这里只拼文本。
 */
function formatChanceSummary(summary: OutcomeChanceSummary): string | null {
  if (summary.kind === "yesNo") return formatChance(summary.yesChance);
  if (summary.top.length === 0) return null;
  const entries = summary.top
    .map((entry) => `${entry.label} ${formatChance(entry.chance) ?? "—"}`)
    .join(" · ");
  return summary.remainingCount > 0 ? `${entries} +${String(summary.remainingCount)}` : entries;
}

function projectPerpRow({
  facets,
  ticker,
  market,
  label,
  quote,
}: PerpSelectorEntry): MarketListRow {
  const { assetClass, isStrictVisible } = facets;
  return {
    ...facets,
    display: {
      label,
      nameBase: label,
      // dex 抵押币符号（SIGLA-595）；解析不到就不显示，不臆造 USDC。
      nameSuffix: quote === undefined ? null : `-${quote}`,
      logo: { kind: "perp", coin: market.coin },
      leverage: `${String(market.maxLeverage)}x`,
      dex: market.perpDex,
      priceText: formatPrice(ticker.markPx, market),
      formatLivePrice: (mid) => formatPrice(mid, market),
      chanceSummaryText: null,
      change: formatChange(ticker.dailyChange?.ratio ?? null),
      volumeText: formatUsd(ticker.volume24h),
      isUnverified: !isStrictVisible,
      context:
        assetClass?.assetClass === "tradfi"
          ? { kind: "tradfi", subClass: assetClass.subClass }
          : null,
      favorite: { kind: "perp", key: market.coin },
      selection: { kind: "trade", target: { kind: "perp", locator: market.coin } },
      testKey: market.coin,
    },
  };
}

function projectSpotRow({ facets, ticker, market, locator }: SpotSelectorEntry): MarketListRow {
  return {
    ...facets,
    display: {
      label: market.displayName,
      // 名称拆成 base + `/quote` 两段（稿里计价段弱化）。
      nameBase: market.baseDisplayName,
      nameSuffix: `/${market.quoteDisplayName}`,
      logo: { kind: "spot", symbol: market.baseDisplayName, tokenId: market.tokenId },
      leverage: null,
      dex: null,
      priceText: formatPrice(ticker.markPx, market),
      formatLivePrice: null,
      chanceSummaryText: null,
      change: formatChange(ticker.dailyChange?.ratio ?? null),
      volumeText: formatUsd(ticker.volume24h),
      isUnverified: !facets.isStrict,
      context: null,
      favorite: { kind: "spot", key: market.wsCoin },
      selection: { kind: "trade", target: { kind: "spot", locator } },
      testKey: locator.replaceAll("/", "-"),
    },
  };
}

function projectOutcomeRow({
  facets,
  ticker,
  card,
  primarySlug,
}: OutcomeSelectorEntry): MarketListRow {
  return {
    ...facets,
    display: {
      label: card.title,
      nameBase: card.title,
      nameSuffix: null,
      logo: { kind: "outcome" },
      leverage: null,
      dex: null,
      // 混排视图的价格格显示领先项概率（spec §6）。
      priceText: formatChance(ticker.leadingChance ?? undefined),
      formatLivePrice: null,
      chanceSummaryText: formatChanceSummary(ticker.chanceSummary),
      change: null,
      volumeText: formatUsd(ticker.volume24h),
      isUnverified: false,
      context: { kind: "outcome", category: card.categoryKey },
      favorite: { kind: "outcome", key: card.identityKey },
      selection: { kind: "outcome", card, target: { kind: "outcome", locator: primarySlug } },
      testKey: card.identityKey,
    },
  };
}

/** 单行 display 投影：entry → 列表行。成员、顺序由 `selectMarkets` 决定，这里不过滤不排序。 */
export function projectMarketListRow(entry: MarketListEntry): MarketListRow {
  if (isSelectorEntryKind(entry, "perp")) return projectPerpRow(entry);
  if (isSelectorEntryKind(entry, "spot")) return projectSpotRow(entry);
  return projectOutcomeRow(entry);
}

/**
 * display 投影的增量缓存条目（ADR-0151 决策 1）：context 侧已按 wire 原值增量，未变的 entry 跨轮同一引用，
 * 故比较输入只有 `entry`。
 */
export function marketListRowEntry(entry: MarketListEntry): IncrementalRowEntry<MarketListRow> {
  return {
    key: entry.facets.key,
    compareInputs: [entry],
    project: () => projectMarketListRow(entry),
  };
}
