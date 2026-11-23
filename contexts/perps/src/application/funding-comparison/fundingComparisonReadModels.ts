/**
 * Funding Comparison 单元格 / 表格投影（SIGLA-1368）：周期换算 / Arb / 三色 / 搜索 / 排序 / 选项表，
 * 公式全在 `domain/calculators/FundingComparisonCalculator` 与本目录其它投影，
 * 本文件只把它们投影成壳直接渲染的值（ADR-0009：UI 只格式化）。纯参数入、纯值出，经 `/shell` 给壳。
 */
import type BigNumber from "bignumber.js";

import {
  FUNDING_TIME_HORIZONS,
  fundingArb,
  fundingArbDirection,
  fundingComparisonTone,
  periodFundingRate,
  type FundingArbDirection,
  type FundingComparisonTone,
  type FundingTimeHorizon,
} from "../../domain/calculators/FundingComparisonCalculator";
import type { FundingComparisonRow } from "../../domain/entities/FundingComparisonRow";
import {
  DEFAULT_FUNDING_COMPARISON_ORDERING,
  FUNDING_COMPARISON_SORT_KEYS,
  projectFundingComparisonOrdering,
  type FundingComparisonOrdering,
  type FundingComparisonSortKey,
} from "./projectFundingComparisonOrdering";
import { projectFundingComparisonSearch } from "./projectFundingComparisonSearch";

/** 一格费率：所选周期的费率值 + 三色（三色恒按 8h 口径，与展示周期无关）。缺数据 ⇒ 两者皆 undefined。 */
export interface FundingComparisonRateCell {
  readonly rate: BigNumber | undefined;
  readonly tone: FundingComparisonTone | undefined;
}

/** 一格 Arb：`venue − HL` 的周期费率差 + 套利方向；任一方缺数据 ⇒ 两者皆 undefined。 */
export interface FundingComparisonArbCell {
  readonly arb: BigNumber | undefined;
  readonly direction: FundingArbDirection | undefined;
}

function periodOf(
  hourly: BigNumber | undefined,
  horizon: FundingTimeHorizon,
): BigNumber | undefined {
  return hourly === undefined ? undefined : periodFundingRate(hourly, horizon);
}

/** 每小时费率 → 所选周期费率 + 三色。 */
export function fundingComparisonRateCell(
  hourly: BigNumber | undefined,
  horizon: FundingTimeHorizon,
): FundingComparisonRateCell {
  return { rate: periodOf(hourly, horizon), tone: fundingComparisonTone(hourly) };
}

/** HL 与对方 venue 的每小时费率 → 所选周期的 Arb 与方向。 */
export function fundingComparisonArbCell(
  hlHourly: BigNumber | undefined,
  venueHourly: BigNumber | undefined,
  horizon: FundingTimeHorizon,
): FundingComparisonArbCell {
  const arb = fundingArb(periodOf(hlHourly, horizon), periodOf(venueHourly, horizon));
  return { arb, direction: fundingArbDirection(arb) };
}

export interface FundingComparisonTableInput {
  readonly rows: readonly FundingComparisonRow[];
  readonly horizon: FundingTimeHorizon;
  /** 缺省 = 官方页缺省排序（HL OI 降序）。 */
  readonly ordering?: FundingComparisonOrdering;
  /** 置顶的收藏币；缺省 = 不置顶。 */
  readonly favoriteCoins?: ReadonlySet<string>;
  /** coin 子串搜索；缺省 / 空串 = 不过滤。 */
  readonly query?: string;
}

const NO_FAVORITES: ReadonlySet<string> = new Set();

/** 排序（收藏置顶）→ 搜索 后的表格行。 */
export function projectFundingComparisonTableRows({
  rows,
  horizon,
  ordering = DEFAULT_FUNDING_COMPARISON_ORDERING,
  favoriteCoins = NO_FAVORITES,
  query = "",
}: FundingComparisonTableInput): readonly FundingComparisonRow[] {
  return projectFundingComparisonSearch(
    projectFundingComparisonOrdering(rows, ordering, horizon, favoriteCoins),
    query,
  );
}

export interface FundingComparisonOptions {
  /** 展示周期选项（官方同序）。 */
  readonly horizons: readonly FundingTimeHorizon[];
  /** 排序列选项（官方同序）。 */
  readonly sortKeys: readonly FundingComparisonSortKey[];
  /** 任意串是否是合法展示周期（壳的分段控件回调收窄用）。 */
  readonly isHorizon: (value: string) => value is FundingTimeHorizon;
}

function isFundingTimeHorizon(value: string): value is FundingTimeHorizon {
  return FUNDING_TIME_HORIZONS.some((horizon) => horizon === value);
}

/** 周期 / 排序列选项表。 */
export const FUNDING_COMPARISON_OPTIONS: FundingComparisonOptions = {
  horizons: FUNDING_TIME_HORIZONS,
  sortKeys: FUNDING_COMPARISON_SORT_KEYS,
  isHorizon: isFundingTimeHorizon,
};
