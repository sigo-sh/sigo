/**
 * 只读榜单 / 返佣面的跨 context 展示格式化（Shared Kernel）。
 *
 * 由 leaderboard（金额 / ROI / 涨跌色调）与 referrals（返佣金额 / 分成百分数）下沉而来（ADR-0323 §5）：
 * 同一份口径还被 bot 交易员卡片、交易员搜索行消费，属跨 context 中立的纯格式化。
 * 金额一律走镜像门 {@link formatOfficialQuote}（ADR-0132），符号取自**原值**、绝对值进门。
 */
import type BigNumber from "bignumber.js";

import { withThousands } from "../number/numberFormat";
import { formatPercent } from "./percentDisplay";
import { formatOfficialQuote } from "./quoteDisplay";

/** 非负 USD 聚合（返佣 / 成交量 / 手续费）：`$` + 镜像门，负号丢弃。 */
export function formatOfficialUsd(value: BigNumber): string {
  return `$${formatOfficialQuote(value.absoluteValue())}`;
}

/** 带符号 USD（账户价值 / PnL）：负值 `-$`，其余 `$`。 */
export function formatSignedOfficialUsd(value: BigNumber): string {
  return `${value.isNegative() ? "-$" : "$"}${formatOfficialQuote(value.absoluteValue())}`;
}

/** 无量纲比率（ROI 等）→ 百分数：BigNumber ×100、2 位、千分位，负值带 `-`，带 `%`。 */
export function formatSignedRatioPercent(value: BigNumber): string {
  const percent = value.multipliedBy(100);
  const sign = percent.isNegative() ? "-" : "";
  return `${sign}${withThousands(formatPercent(percent.absoluteValue(), 2))}%`;
}

/** 官方展示 `10` / `4` / `4.5`：最多 2 位、去尾零、千分位，不带 `%`。入参是百分数（10 = 10%）。 */
export function formatTrimmedPercent(percent: BigNumber): string {
  const text = formatPercent(percent, 2);
  return withThousands(text.includes(".") ? text.replace(/\.?0+$/, "") : text);
}

export type ValueSignTone = "up" | "down" | "neutral";

/** 原值符号投影；0 与 -0 均保持中性，不依据格式化后的舍入值判断。 */
export function valueSignTone(value: BigNumber): ValueSignTone {
  if (value.isGreaterThan(0)) return "up";
  if (value.isLessThan(0)) return "down";
  return "neutral";
}
