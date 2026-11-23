/**
 * orderBookFormat — 盘口面的**纯格式化** helper。
 *
 * 派生（累计 notional / 深度条占比 / 价差）已在 `@sigla/prediction` domain 投影里算完——这里**只做展示格式化**
 * （单位切换 / 舍入 / 千分位 / 条宽百分比），不碰任何业务派生。
 */
import type BigNumber from "bignumber.js";

import { priceToCents } from "@sigla/prediction/shell";
import { formatOfficialQuote, withThousands } from "@sigla/shared-kernel";

/**
 * 价格显示精度**从 tick 派生，不写死**：tick 0.001 → `58.3¢`（1 位）；tick 0.0025 → `58.25¢`（2 位）。
 *
 * tick 缺省（`/book` 没给）→ null。**绝不回退硬编码 tick**：宁可按数据自身精度显示，也不假设一个
 * 官方随时会改的 per-market 值（ADR-0065 Addendum 3：tick 必取不可假设）。
 */
export function bookPriceDecimals(tick: BigNumber | null): number | null {
  if (tick === null || !tick.isFinite() || tick.isLessThanOrEqualTo(0)) return null;
  return Math.max(priceToCents(tick).decimalPlaces() ?? 0, 0);
}

/** 档位价（$/share，0..1）→ `58.3¢`，精度随 tick；tick 未知则照该价自身的精度显示，不臆造位数。 */
export function formatBookPriceCents(price: BigNumber, tick: BigNumber | null): string {
  const cents = priceToCents(price);
  const decimals = bookPriceDecimals(tick) ?? cents.decimalPlaces() ?? 0;
  return `${withThousands(cents.toFixed(decimals))}¢`;
}

/** 挂单量 → `19,453.04`（千分位 + 2 位）。 */
export function formatShares(shares: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 份额（shares）数量不是 quote 金额（Polymarket size 精度不在 ADR-0132 罩面）
  return withThousands(shares.toFixed(2));
}

/** 累计额 → `$29,877.61`（千分位 + 2 位）。 */
export function formatTotalUsd(total: BigNumber): string {
  return `$${formatOfficialQuote(total)}`;
}

/**
 * 深度条宽度 = `2% + 占比×98%`。
 *
 * 2% 底宽保证极小的档也看得见（PRD §Implementation Decisions 6）。占比本身是 domain 派生
 * （该档累计 notional ÷ 该侧**全量** notional，两侧分母各自独立），此处只把它折成 CSS 宽度。
 */
export function depthBarWidth(depthRatio: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-raw-percent-display, quote-format-gate/no-bare-tofixed-display -- CSS 宽度百分比，不是金额，也不本地化
  return `${depthRatio.times(98).plus(2).toFixed(2)}%`;
}
