// 带方向的数 → tone（SIGLA-1605）：方向词汇与 BigNumber 符号统一投到 `ui` 的 tone 轴，色再由 `toneClass` 单门给。
// 纯推导、React-free，住格式化层（不放 `ui`：格式化模块与其单测不该为了一个函数拖进 ui 入口整棵原生依赖）。
import type BigNumber from "bignumber.js";

import type { SignedTone } from "../../ui";

/** 内核 / 视图模型给出的方向词汇（各 context 用词不一）。 */
export type Trend = "up" | "down" | "positive" | "negative" | "flat" | "neutral" | "muted";

/** 方向词汇 → tone：涨 `long` / 跌 `short`，其余（平 / 无数据）`neutral`。 */
export function trendTone(trend: Trend): SignedTone {
  if (trend === "up" || trend === "positive") return "long";
  if (trend === "down" || trend === "negative") return "short";
  return "neutral";
}

/**
 * 价格 tick 方向 → tone：最新价是读数不是带符号数，持平给 `undefined`（主文字色），不落 `neutral` 的弱化色。
 * 涨跌幅这类带符号数照常走 {@link trendTone}（持平 = `neutral`）。
 */
export function priceDirectionTone(direction: "up" | "down" | "flat"): SignedTone | undefined {
  return direction === "flat" ? undefined : trendTone(direction);
}

/**
 * 带符号数值 → tone（展示着色，非金融算术）：正 `long` / 负 `short`；零（含 `negated()` 出的 -0）、缺省、
 * 非有限值，以及绝对值小于 `zeroBand`（舍位后会印成零的那一截，见 `usd.ts` 的显示零带）为 `neutral`——
 * 印出 `0.00` 却染红绿，等于用颜色说了数字没说的方向。
 */
export function signTone(
  value: BigNumber | null | undefined,
  zeroBand: BigNumber.Value = 0,
): SignedTone {
  if (value === null || value === undefined || !value.isFinite() || value.isZero()) {
    return "neutral";
  }
  if (value.abs().isLessThan(zeroBand)) return "neutral";
  return value.isPositive() ? "long" : "short";
}
