// 个人主页交易表现的展示格式化：BigNumber → 字符串（金额四门在 `@/platform/format/amountFormat`），这里只加着色语义。
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import {
  formatPercent,
  formatSignedPercent,
  formatSignedUsd,
  formatUsd,
  signedTone,
} from "@/platform/format/amountFormat";

export type Tone = "up" | "down" | undefined;

export const toneClassName = (tone: Tone): string =>
  tone === "up" ? "text-long" : tone === "down" ? "text-short" : "text-muted-foreground";

export const usd = (value: BigNumber): string => formatUsd(value.toFixed());
export const signedUsd = (value: BigNumber): string => formatSignedUsd(value.toFixed());
export const pct = (value: BigNumber): string => formatPercent(value.toFixed());
export const signedPct = (value: BigNumber): string => formatSignedPercent(value.toFixed());
export const toneOf = (value: BigNumber): Tone => signedTone(value.toFixed());

/** 读模型的涨跌三态 → 文字色。 */
export const rowTone = (tone: "up" | "down" | "neutral"): Tone =>
  tone === "up" ? "up" : tone === "down" ? "down" : undefined;
