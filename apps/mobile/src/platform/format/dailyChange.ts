// 24h 涨跌展示格式化 —— perps / spot 共用一份：`+abs / +pct%` 双值 + 涨跌 tone（色由 ui `toneClass` 单门给）。
// 基准恒为 Mark（两个 context 的 `dailyChange` 都以 markPx 对 prevDayPx 派生），不跟 Last 抖动。
// 绝对值那截的价格精度按 market 走，故由调用方注入已绑好参考价与舍入档的 formatAbsolute。
import type BigNumber from "bignumber.js";

import { formatPercent, withThousands } from "@sigla/shared-kernel";

import type { SignedTone } from "../../ui";
import { signTone } from "./signedTone";

/** perps `DailyChange` 与 spot `SpotDailyChange` 的公共形状。 */
export interface DailyChangeValue {
  readonly diff: BigNumber;
  readonly ratio: BigNumber;
}

export interface FormattedDailyChange {
  readonly text: string;
  /** 无数据 / 持平为 `neutral`。 */
  readonly tone: SignedTone;
}

export function formatDailyChange(
  change: DailyChangeValue | null | undefined,
  formatAbsolute: (value: BigNumber) => string,
): FormattedDailyChange {
  if (change === null || change === undefined) {
    return { text: "—", tone: "neutral" };
  }

  const sign = change.diff.isZero() ? "" : change.diff.isPositive() ? "+" : "-";
  const absoluteChange = formatAbsolute(change.diff.abs());
  const percentChange = `${withThousands(formatPercent(change.ratio.abs().multipliedBy(100), 2))}%`;

  return {
    text: `${sign}${absoluteChange} / ${sign}${percentChange}`,
    tone: signTone(change.diff),
  };
}

/** 涨跌方向（chart 屏大字价格 / 盘口中缝共用的三态）。 */
export type PriceTone = "up" | "down" | "flat";

export interface DailyChangePercent {
  /** 带符号的百分比文案；无涨跌数据为 `—`。 */
  readonly percentText: string;
  readonly tone: PriceTone;
}

/**
 * chart 屏头部口径：只要百分比 + 方向（绝对值那截在这里不摆）。
 * 与 {@link formatDailyChange} 同一个方向判据，分成两支是因为两处摆的字段不同，不是两套规则。
 */
export function projectDailyChangePercent(
  change: DailyChangeValue | null | undefined,
): DailyChangePercent {
  if (change === null || change === undefined) return { percentText: "—", tone: "flat" };
  const tone = change.diff.isZero() ? "flat" : change.diff.isPositive() ? "up" : "down";
  const sign = change.ratio.gte(0) ? "+" : "";
  return {
    percentText: `${sign}${withThousands(formatPercent(change.ratio.multipliedBy(100), 2))}%`,
    tone,
  };
}
