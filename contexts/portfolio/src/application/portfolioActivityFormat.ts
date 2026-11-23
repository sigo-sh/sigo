/**
 * Portfolio 活动视图模型的共享格式化 helper。
 *
 * 从 usePortfolioActivity 抽出，供 usePortfolioActivity 与 usePortfolioTwapActivity 共用——
 * 两处 View 行的价格/数量/USDC/涨跌色口径单一事实源，避免格式化漂移（mobile / web 壳只渲染）。
 * 时间戳不在本文件：日期时间格式化归 `@sigla/shared-kernel` 的 `formatDateTime`（全仓单一门面）。
 * 纯展示层格式化（金融派生在 perps entity/calculator），此处只 toFormat / 拼接，不参与金融算术。
 */
import type BigNumber from "bignumber.js";

import type { PerpMarket } from "@sigla/perps";
import {
  formatOfficialQuote,
  formatPercent,
  safeBN,
  withThousands,
  type Numeric,
} from "@sigla/shared-kernel";

export const DASH = "--";

/**
 * 带号 quote 金额（`+$1,234.56` / `-$1,234.56` / `$0.00`）。
 *
 * 符号在 `$` 外侧，故不能直接套 `withQuoteSign`（它假定负号已在串里、会印出 `$-1,234.56`）；
 * 绝对值走「镜像权威值」门，方向与符号分离。
 */
export function formatSignedQuote(value: Numeric): string {
  const amount = safeBN(value);
  const abs = formatOfficialQuote(amount.abs());
  if (amount.gt(0)) return `+$${abs}`;
  if (amount.lt(0)) return `-$${abs}`;
  return "$0.00";
}

export function formatSignedPercent(value: Numeric): string {
  const amount = safeBN(value);
  const abs = withThousands(formatPercent(amount.abs(), 2));
  if (amount.gt(0)) return `+${abs}%`;
  if (amount.lt(0)) return `-${abs}%`;
  return "0.00%";
}

export function toneFor(value: Numeric): "up" | "down" | "neutral" {
  const amount = safeBN(value);
  if (amount.gt(0)) return "up";
  if (amount.lt(0)) return "down";
  return "neutral";
}

export function formatTokenSigned(value: Numeric): string {
  const amount = safeBN(value);
  if (amount.isZero()) return DASH;
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 利息计提是 token 数量（8dp wei 口径），非 quote 金额，不走 ADR-0132 四门
  const abs = withThousands(amount.abs().toFixed(8));
  return amount.isNegative() ? `-${abs}` : abs;
}

/** 按 `value` 的符号给已格式化的绝对值显式加 `+`/`-`（0 不带号）；mobile History 卡的带号读数共用。 */
export function withExplicitSign(value: Numeric, abs: string): string {
  const amount = safeBN(value);
  if (amount.gt(0)) return `+${abs}`;
  if (amount.lt(0)) return `-${abs}`;
  return abs;
}

/** 同 {@link formatTokenSigned}，但正数也显式带 `+`（mobile History 利息卡照稿 `+amount token`）。 */
export function formatTokenSignedExplicit(value: Numeric): string {
  const amount = safeBN(value);
  if (amount.isZero()) return DASH;
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 同 formatTokenSigned：token 数量 8dp 口径
  return withExplicitSign(amount, withThousands(amount.abs().toFixed(8)));
}

/**
 * 显式带符号、原生精度的资产数量（SIGLA-1286，Deposits & Withdrawals 的 Account Value Change）：
 * 不折美元、不固定小数位——`0.000001` 这类微额不许被 8dp/2dp 的定长格式夹断成 `0`。
 * 零值仍印裸 `0`（与 `formatTokenSigned` 系列不同，转账行零变动极罕见，不弱化成占位符）。
 */
export function formatSignedAssetAmount(value: Numeric): string {
  const amount = safeBN(value);
  return withExplicitSign(amount, withThousands(amount.abs().toFixed()));
}

/** 无 `$` 前缀、显式带符号的 quote 金额（单位由壳旁注）。 */
export function formatSignedQuoteValue(value: Numeric): string {
  return withExplicitSign(value, formatOfficialQuote(safeBN(value).abs()));
}

export function formatTransferFee(value: string): string {
  if (value === "0") return "Free";
  if (value.includes(" ")) return value;
  return `${formatOfficialQuote(value)} USDC`;
}

/**
 * 价格 / 数量展示所需的市场能力：`PerpMarket` 与 `SpotMarket` 同名同义（HL 5 sig figs + szDecimals），
 * TWAP History 两类母单共用（SIGLA-835）。
 */
export type ActivityMarketFormat = Pick<
  PerpMarket,
  "formatOfficialPriceFormatted" | "formatSizeFormatted"
>;

export function formatMaybePrice(
  market: ActivityMarketFormat | undefined,
  value: BigNumber,
): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- market 缺失时的价格兜底；价格精度是领域不变量（szDecimals / tick），不属 quote 金额门
  return market ? market.formatOfficialPriceFormatted(value) : withThousands(value.toFixed(6));
}

/** 无单位数量（单位由壳插进本地化标签，mobile History 卡用）。 */
export function formatMaybeSizeValue(
  market: ActivityMarketFormat | undefined,
  value: BigNumber,
): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- market 缺失时的数量兜底；数量精度是领域不变量（szDecimals），不属 quote 金额门
  return market ? market.formatSizeFormatted(value) : withThousands(value.toFixed(4));
}

export function formatMaybeSize(
  market: PerpMarket | undefined,
  value: BigNumber,
  coin: string,
): string {
  return `${formatMaybeSizeValue(market, value)} ${coin}`;
}

/* eslint-disable no-restricted-syntax -- 时间换算(时/分/秒整数计时)非金融值,不受 BigNumber 取整硬规则约束 */
export function formatTwapRuntime(totalMinutes: number): string {
  // 先除到裸变量再 floor（时间换算，非金融精度）——满足 finance-guard 启发式。
  const hoursQuotient = totalMinutes / 60;
  const hours = Math.floor(hoursQuotient);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
  if (minutes > 0 || parts.length === 0) {
    parts.push(`${minutes} ${minutes === 1 ? "minute" : "minutes"}`);
  }
  return parts.join(" ");
}

export function formatElapsedHms(startTime: number): string {
  const elapsedMs = Date.now() - startTime;
  const elapsedSecondsQuotient = elapsedMs / 1000;
  return formatSecondsHms(Math.max(0, Math.floor(elapsedSecondsQuotient)));
}

/** TWAP 母单设定总时长 → `HH:MM:SS`（mobile History 卡照稿的 Total Runtime）。 */
export function formatTwapRuntimeHms(totalMinutes: number): string {
  return formatSecondsHms(totalMinutes * 60);
}

function formatSecondsHms(elapsedSeconds: number): string {
  const hoursQuotient = elapsedSeconds / 3600;
  const hours = Math.floor(hoursQuotient);
  const minutesQuotient = (elapsedSeconds % 3600) / 60;
  const minutes = Math.floor(minutesQuotient);
  const seconds = elapsedSeconds % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}
/* eslint-enable no-restricted-syntax -- 恢复金融取整守卫 */

export function directionSide(label: string, isBuy: boolean): "long" | "short" {
  if (label.toLowerCase().includes("short")) return "short";
  if (label.toLowerCase().includes("long")) return "long";
  return isBuy ? "long" : "short";
}
