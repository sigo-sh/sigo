// 策略页（SIGLA-1883）的数字展示：带号金额（2 位小数、千分位，零不带号）、带号百分比、按正负取 tone。数字都是 strategy 侧算好的
// 十进制串，这里只格式化。
import {
  formatOfficialQuote,
  formatPercent,
  formatSignedPercent,
  safeBN,
  withQuoteSign,
} from "@sigla/shared-kernel";

import { pnlTone } from "../../platform/format/usd";
import type { SignedTone } from "../../ui";

export function signedQuote(value: string): string {
  return withQuoteSign(formatOfficialQuote(value), value);
}

export function signedPct(value: string): string {
  return `${formatSignedPercent(value, 2)}%`;
}

export function toneOf(value: string): SignedTone {
  return pnlTone(safeBN(value));
}

/** 百分比（2 位小数）；指标缺席（如不满 30 天的年化类）为「—」。 */
export function pctOrDash(value: string | null): string {
  return value === null ? "—" : `${formatPercent(value, 2)}%`;
}

/** 比值（2 位小数，不带 %）；缺席为「—」。 */
export function ratioOrDash(value: string | null): string {
  return value === null ? "—" : formatPercent(value, 2);
}
