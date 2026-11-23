/**
 * 行情条共享格式化器 —— 桌面/移动合约头与现货头共用。
 *
 * 只做 UI 格式化（百分比串 / 涨跌着色 / 24h 涨跌文案），派生（diff/ratio/oiUsd）
 * 仍归 Ticker entity；这里不做任何金融派生，纯字符串 + className 产出。
 */
import BigNumber from "bignumber.js";

import type { DailyChange, PerpMarket, Ticker } from "@sigla/perps";
import { formatOfficialQuote, formatRatioPercent, withThousands } from "@sigla/shared-kernel";

/** 官方 R3(outcome)=5，B3 保留尾零；行情显示不经下单价格 clamp。 */
export function formatOutcomeHeaderPrice(value: BigNumber | string): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-rounding-mode -- Outcome 行情价恒 5dp，ADR-0134 价格展示口径；四个 quote 金额门不适用
  return withThousands(new BigNumber(value).toFixed(5, BigNumber.ROUND_HALF_UP));
}

export interface FormattedMarketHeaderStats {
  readonly mark: string;
  readonly oracle: string;
  readonly volume: string;
  readonly openInterestUsd: string;
}

export function formatLastPrice(
  market: PerpMarket,
  lastPrice: BigNumber | string,
  priceReference: BigNumber | string | undefined,
): string {
  return market.formatOfficialPriceFormattedForDisplay(lastPrice, priceReference);
}

/**
 * 官方行情头同输入差分确认半位按 ROUND_HALF_UP 展示；会真挂上链的价改走 side-aware 的
 * `roundToValidTick`（ADR-0134 决策 1，写路径已由 SIGLA-744 迁完），不再是 floor。
 * 精度约束：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size
 */
export function formatMarketHeaderStats(
  market: PerpMarket | undefined,
  ticker: Ticker | undefined,
): FormattedMarketHeaderStats {
  // market 为 undefined = HL universe 还没解析出当前币。此时行情条照常渲染、值全是 "—"
  // ——与「已就绪但 ticker 未到」同一口径，页面只发生一次变化（值填入），无二次跳变。
  if (market === undefined || ticker === undefined) {
    return { mark: "—", oracle: "—", volume: "—", openInterestUsd: "—" };
  }
  return {
    mark: market.formatOfficialPriceFormattedForDisplay(ticker.markPx, ticker.markPx),
    oracle: market.formatOfficialPriceFormattedForDisplay(ticker.oraclePx, ticker.markPx),
    volume: `$${formatOfficialQuote(ticker.dayNtlVlm)}`,
    openInterestUsd: `$${formatOfficialQuote(ticker.oiUsd)}`,
  };
}

/** 比率 → 百分比串（× 100，格式化留 UI；派生在 Ticker entity）。 */
export function toPercentString(ratio: BigNumber, precision = 2): string {
  return `${withThousands(formatRatioPercent(ratio, precision))}%`;
}

export interface FormattedDailyChange {
  readonly text: string;
  readonly className: string;
}

/**
 * 24h 涨跌格式化：`+abs / +pct%` 或 `-abs / -pct%`。
 * 派生（diff/ratio + 无效守卫）在 Ticker.dailyChange；null/缺 ticker → "—" 灰色。
 */
export function formatDailyChange(
  market: Pick<PerpMarket, "formatOfficialPriceFormattedForDisplay"> | undefined,
  change: DailyChange | null | undefined,
  priceReference: BigNumber | string | undefined,
): FormattedDailyChange {
  if (market === undefined || change === null || change === undefined) {
    return { text: "—", className: "text-muted-foreground" };
  }
  const { diff, ratio } = change;
  const sign = diff.isZero() || diff.isPositive() ? "+" : "-";
  const absText = market.formatOfficialPriceFormattedForDisplay(diff.abs(), priceReference);
  const pctText = toPercentString(ratio.abs(), 2);
  const className = diff.isZero()
    ? "text-foreground"
    : diff.isPositive()
      ? "text-long"
      : "text-short";
  return { text: `${sign}${absText} / ${sign}${pctText}`, className };
}
