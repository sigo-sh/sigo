/**
 * Markets 概览表的行投影：perps / spot 的 Selector Entry → 选择器行（价格、成交额、OI 文本复用
 * trade 选择器同一套镜像权威值门）+ 本页多出来的两格（24h 涨跌只显示百分比、每小时资金费率）。
 * 成员、排序、搜索由 `@sigla/market-selector` 决定，这里只管单元格文本。
 */
import type BigNumber from "bignumber.js";

import { isSelectorEntryKind } from "@sigla/market-selector";
import { formatPercent, withThousands } from "@sigla/shared-kernel";
import type { SpotMarketCapDisplay } from "@sigla/spot";

import {
  projectSelectorRow,
  type MarketSelectorEntry,
  type SelectorCell,
  type SelectorRow,
} from "@/pages/trade/market-selector/selectorRows";

/** `Ticker.funding8h` = 每小时费率 × 8（HL 每小时结算），还原每小时费率要除回去。 */
const FUNDING_PERIODS_PER_8H = 8;

export interface MarketsRowExtras {
  /** `/trade/<段>` 的规范定位串。 */
  readonly locator: string;
  /** 24h 涨跌（只百分比）。 */
  readonly change: SelectorCell | null;
  /** 每小时资金费率（spot 没有）。 */
  readonly funding1h: SelectorCell | null;
  /** 迷你走势线的 `candleSnapshot` coin（perp 为 coin，spot 为 wsCoin）。 */
  readonly sparkCoin: string;
}

export type MarketsRow = SelectorRow & { readonly markets: MarketsRowExtras };

export function formatChangePercent(ratio: BigNumber | null): SelectorCell | null {
  if (ratio === null) return null;
  const sign = ratio.isPositive() && !ratio.isZero() ? "+" : ratio.isNegative() ? "-" : "";
  const percentage = withThousands(formatPercent(ratio.abs().multipliedBy(100), 2));
  const tone = ratio.isZero() ? "muted" : ratio.isPositive() ? "positive" : "negative";
  return { text: `${sign}${percentage}%`, tone };
}

export function formatHourlyFunding(funding8h: BigNumber | null): SelectorCell | null {
  if (funding8h === null) return null;
  const hourly = funding8h.dividedBy(FUNDING_PERIODS_PER_8H).multipliedBy(100);
  const sign = hourly.isNegative() ? "-" : "";
  return {
    text: `${sign}${withThousands(formatPercent(hourly.abs(), 4))}%`,
    tone: hourly.isNegative() ? "negative" : "muted",
  };
}

/** Outcome 不进概览表（它走卡片网格），故只收 perp / spot entry。 */
export type MarketsEntry = Exclude<
  MarketSelectorEntry,
  { readonly facets: { readonly kind: "outcome" } }
>;

export function projectMarketsRow(
  entry: MarketsEntry,
  marketCap: SpotMarketCapDisplay,
): MarketsRow {
  const row = projectSelectorRow(entry, marketCap);
  if (isSelectorEntryKind(entry, "perp")) {
    return {
      ...row,
      markets: {
        locator: entry.market.coin,
        change: formatChangePercent(entry.ticker.dailyChange?.ratio ?? null),
        funding1h: formatHourlyFunding(entry.ticker.funding8h),
        sparkCoin: entry.market.coin,
      },
    };
  }
  return {
    ...row,
    markets: {
      locator: entry.locator,
      change: formatChangePercent(entry.ticker.dailyChange?.ratio ?? null),
      funding1h: null,
      sparkCoin: entry.market.wsCoin,
    },
  };
}
