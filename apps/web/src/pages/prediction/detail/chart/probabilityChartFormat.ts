/**
 * probabilityChartFormat — 概率图专属的**纯格式化**（派生已在 @sigla/prediction domain 完成）。
 *
 * 与卡片的 `formatChancePercent`（整数档 `54%`）区分：图上末端标签官方是**一位小数**（`57.9%`），
 * Y 轴刻度则是整数档（`60%`）。只做舍入/单位，不做任何派生。
 *
 * ⚠️ `Intl.DateTimeFormat` 一律**模块级建一次**：轴刻度每次重渲逐个 tick 调、hover 读数每次
 * 鼠标移动调——在这种热路径里 `new Intl.*` 是实打实的开销（react-doctor js-hoist-intl）。
 * 入参恒 `undefined` locale（取运行时默认），故提到模块级不改变行为。
 */
import type BigNumber from "bignumber.js";

import { formatRatioPercent } from "@sigla/shared-kernel";

/** 末端标签 / hover 读数：一位小数（官方形态 `57.9%`）。 */
export function formatChanceDetailed(chance: BigNumber): string {
  return `${formatRatioPercent(chance, 1)}%`;
}

/** Y 轴刻度：整数档（官方 `0% 15% 30% 45% 60%`）。 */
export function formatAxisPercent(chance: BigNumber): string {
  return `${formatRatioPercent(chance, 0)}%`;
}

const DAY_SECONDS = 86_400;
/** 跨度 > 90 天 → 只印月份（官方 ALL 档形态 `Sep Oct Nov`）。 */
const MONTH_SPAN_SECONDS = 90 * DAY_SECONDS;
/** 跨度 > 2 天 → 印月/日；更短 → 印时:分。 */
const DAY_SPAN_SECONDS = 2 * DAY_SECONDS;

const monthFormat = new Intl.DateTimeFormat(undefined, { month: "short" });
const monthDayFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const hourMinuteFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const hoverTimestampFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** X 轴刻度：`Sep` / `Jul`（跨度大）或 `Jul 16` / `08:00`（跨度小）——按时间跨度选粒度。 */
export function makeTimeTickFormatter(spanSeconds: number): (date: Date) => string {
  if (spanSeconds > MONTH_SPAN_SECONDS) return (date) => monthFormat.format(date);
  if (spanSeconds > DAY_SPAN_SECONDS) return (date) => monthDayFormat.format(date);
  return (date) => hourMinuteFormat.format(date);
}

/** hover 十字线顶部时间戳：`Jun 9, 8:00 AM`（官方形态）。 */
export function formatHoverTimestamp(date: Date): string {
  return hoverTimestampFormat.format(date);
}
