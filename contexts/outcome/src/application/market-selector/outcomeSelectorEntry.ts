/**
 * Outcome Selector Entry（ADR-0179）：outcome 读模型 → 选择器端口 `SelectorEntry`。
 *
 * 卡片投影（`projectOutcomeCard`）之上的选择器判定在这里：浏览分类 facet、搜索词（各结果名）、
 * 排序指标，以及「无主行 ⇒ 不出行」——主行是选择器的导航目标，没有它这行点不进去。
 */
import type BigNumber from "bignumber.js";

import {
  toSelectorMetrics,
  type IncrementalRowEntry,
  type OutcomeSelectorFacets,
  type SelectorEntry,
} from "@sigla/market-selector";

import {
  outcomeLeadingChance,
  type OutcomeChanceSummary,
} from "../../domain/calculators/outcomeChanceSummary";
import type { OutcomeBrowseMarket } from "../../domain/entities/OutcomeQuestion";
import { projectOutcomeCard, type OutcomeCard } from "../browse/outcomeCard";

/** 选择器 outcome 行要读的窄行情值。 */
export interface OutcomeSelectorTicker {
  /** 领先项概率（混排视图的价格格）；缺失为 `null`。 */
  readonly leadingChance: BigNumber | null;
  /** 二元 Yes 概率 / 前 N 项 + `+N`。 */
  readonly chanceSummary: OutcomeChanceSummary;
  /** 选择器口径 24h 成交额（Yes + No 合计）。 */
  readonly volume24h: BigNumber | null;
  readonly openInterest: BigNumber | null;
}

export interface OutcomeSelectorEntry extends SelectorEntry<
  OutcomeSelectorFacets,
  OutcomeSelectorTicker
> {
  /** 卡片视图模型（mobile 只读详情 sheet 用）。 */
  readonly card: OutcomeCard;
  /** 主行 slug：选择器的导航目标（`/trade/{slug}`）。 */
  readonly primarySlug: string;
}

export interface OutcomeSelectorSource {
  readonly card: OutcomeCard;
  readonly isFavorite: boolean;
}

/** 卡片没有主行 ⇒ `null`（不进选择器）。 */
export function toOutcomeSelectorEntry({
  card,
  isFavorite,
}: OutcomeSelectorSource): OutcomeSelectorEntry | null {
  const primaryRow = card.rows[0];
  if (!primaryRow) return null;
  return {
    facets: {
      kind: "outcome",
      key: `outcome:${card.identityKey}`,
      ticker: card.title,
      searchTerms: card.rows.map((row) => row.label),
      isFavorite,
      metrics: toSelectorMetrics({
        volume24h: card.selectorVolume24h,
        openInterest: card.openInterest,
      }),
      outcomeCategory: card.categoryKey,
    },
    ticker: {
      leadingChance: outcomeLeadingChance(card.chanceSummary) ?? null,
      chanceSummary: card.chanceSummary,
      volume24h: card.selectorVolume24h ?? null,
      openInterest: card.openInterest ?? null,
    },
    card,
    primarySlug: primaryRow.slug,
  };
}

/**
 * outcome 增量缓存条目（ADR-0151 决策 1）。universe 是领域对象（含 BigNumber），没有可比的 wire 原值，
 * 按 `market` 身份比；卡片投影与收藏判定推迟到未命中时。收藏按整份集合比——收藏键是卡片投影出来的
 * `identityKey`，命中前拿不到；outcome 行数几十量级，切一次收藏全量重投影可以接受。
 * 全部 slot 已结算 / 无主行的市场投影为 `null`（不进列表，结果照样缓存）。
 */
export function outcomeSelectorCacheEntry(
  market: OutcomeBrowseMarket,
  favorites: ReadonlyArray<string>,
): IncrementalRowEntry<OutcomeSelectorEntry> {
  const { identity } = market;
  return {
    key:
      identity.kind === "question"
        ? `outcome:question:${String(identity.questionId)}`
        : `outcome:standalone:${String(identity.outcomeId)}`,
    compareInputs: [market, favorites],
    project: () => {
      const card = projectOutcomeCard(market);
      return card === null
        ? null
        : toOutcomeSelectorEntry({ card, isFavorite: favorites.includes(card.identityKey) });
    },
  };
}

/** 一轮 outcome entry 的全部输入；hook 把它整体作为派生依赖。 */
export interface OutcomeSelectorInputs {
  readonly markets: ReadonlyArray<OutcomeBrowseMarket>;
  readonly favorites: ReadonlyArray<string>;
}

export function outcomeSelectorCacheEntries(
  inputs: OutcomeSelectorInputs,
): Array<IncrementalRowEntry<OutcomeSelectorEntry>> {
  return inputs.markets.map((market) => outcomeSelectorCacheEntry(market, inputs.favorites));
}
