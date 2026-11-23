/**
 * My Predictions 壳内的展示格式化助手（**只格式化，不派生**）。
 *
 * 业务派生（盈亏正负 / 兑付额 / 结算态 / `Σ`）全在 `@sigla/prediction` 的 entity + domain 投影里；
 * 本文件只做「BigNumber → 字符串」这最后一寸（CLAUDE.md「只有格式化留 UI」）。
 */
import type BigNumber from "bignumber.js";

import { priceToCents } from "@sigla/prediction/shell";
import {
  formatCapacityQuote,
  formatOfficialQuote,
  formatPercent,
  withThousands,
} from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";

/** `$1,234.56`——镜像 Polymarket 权威值（持仓价值 / 成本 / 成交额，方向见 ADR-0132 决策 2）。 */
export function formatUsd(value: BigNumber): string {
  return `$${formatOfficialQuote(value)}`;
}

/** 可用现金（pUSD）`$1,234.56`——容量上限门：显示值永不多于真实可花的钱（ADR-0132 决策 1）。 */
export function formatCashUsd(value: BigNumber): string {
  return `$${formatCapacityQuote(value)}`;
}

/**
 * 价（$/share ∈ 0..1）→ 美分文本，如 `42¢` / `42.5¢`（tick=0.001 时）。
 * **只格式化**：`×100` 是单位换算不是金融运算（展示的最后一寸，CLAUDE.md 白名单）；`toFormat()` 无参
 * = 只显必要精度（整分不拖 `.0`），tick 网格保证不会冒出长尾小数。
 */
export function formatCents(price: BigNumber): string {
  return `${withThousands(priceToCents(price).toFixed())}¢`;
}

/** `+$12.34` / `-$12.34` / `$0.00`（零不带符号——`+$0.00` 是噪音）。 */
export function formatSignedUsd(value: BigNumber): string {
  const abs = formatOfficialQuote(value.abs());
  if (value.isGreaterThan(0)) return `+$${abs}`;
  if (value.isLessThan(0)) return `-$${abs}`;
  return `$${abs}`;
}

/**
 * `+1.41%` / `-99.99%`。
 *
 * 🔴 入参**已是百分数单位**（行内 `percentPnl` 与 `projectPositionsSummary` 的 % 同单位）
 * ——本函数**不得**再 ×100（那会放大 100 倍，FINDINGS LANDMINE-1）。
 */
export function formatSignedPercent(value: BigNumber): string {
  const abs = withThousands(formatPercent(value.abs(), 2));
  if (value.isGreaterThan(0)) return `+${abs}%`;
  if (value.isLessThan(0)) return `-${abs}%`;
  return `${abs}%`;
}

/**
 * 隐私眼睛的打码器：`maskable(hideBalances)("$1.23")` → `"$1.23"` 或 `BALANCE_MASK`。
 *
 * 收成一处而非各表各写一遍——三张表都要打码，口径漂移一处就会漏一列金额；字形与规则走
 * `@sigla/trade-settings` 的 `maskBalance`（全壳同一枚，SIGLA-1036）。
 */
export function maskable(hideBalances: boolean): (value: string) => string {
  return (value) => maskBalance(value, hideBalances);
}

/** 盈亏色：正 up / 负 down / 零中性（零不该染色——它既不赚也不亏）。 */
export function pnlToneClass(value: BigNumber): string {
  if (value.isGreaterThan(0)) return "text-long";
  if (value.isLessThan(0)) return "text-short";
  return "text-foreground";
}
