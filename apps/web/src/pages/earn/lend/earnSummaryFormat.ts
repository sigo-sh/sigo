import type BigNumber from "bignumber.js";

import { formatOfficialQuote, relocalizeIntlNumber } from "@sigla/shared-kernel";

export type EarnSummaryViewport = "desktop" | "compact";

/**
 * Earn 汇总金额：只读对账值（已供给 / 已借出净值），不参与提交，宽屏走镜像门（ADR-0132）。
 *
 * compact 视口同官方 `Intl.NumberFormat({ notation: "compact", maximumFractionDigits: 1 })`
 * （`$10.1` / `$1.2K`）：`Number()` 只发生在**展示边界**——值已由内核算好，不参与任何后续算术。
 * 后缀跟语言、分隔符跟数字格式偏好（ADR-0168），故 Intl 产物再过 `relocalizeIntlNumber`。
 */
export function formatEarnUsd(
  value: BigNumber | undefined,
  viewport: EarnSummaryViewport,
  locale: string,
): string {
  if (value === undefined) return "--";
  if (viewport === "desktop") return `$${formatOfficialQuote(value)}`;
  // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- toFixed() 只做 BigNumber→Number 的类型转换喂 Intl compact；分隔符出口是下面的 relocalizeIntlNumber（ADR-0168 决策 3），不是这个 toFixed 本身
  return `$${relocalizeIntlNumber(compactFormatter(locale).format(Number(value.toFixed())), locale)}`;
}

const compactFormatters = new Map<string, Intl.NumberFormat>();

function compactFormatter(locale: string): Intl.NumberFormat {
  const cached = compactFormatters.get(locale);
  if (cached) return cached;
  // eslint-disable-next-line quote-format-gate/no-raw-number-grouping -- compact 后缀跟语言只有 Intl 给得出；分隔符由调用处 relocalizeIntlNumber 换回偏好
  const formatter = new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits: 1,
  });
  compactFormatters.set(locale, formatter);
  return formatter;
}
