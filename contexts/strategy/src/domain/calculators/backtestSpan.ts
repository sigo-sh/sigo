import type { TimeRange } from "../archive/coverage";

// 回测跨度的读法（SIGLA-1881 web 策略页，SIGLA-2189 下沉给两壳共用）：请求区间按天取整，再粗分成「年 / 月 / 天」给「Last 6 months」
// 这类文案用。天数是时间跨度，不是金融值。

const DAY_MS = 24 * 60 * 60 * 1000;

/** 回测请求的跨度（天，至少 1）。 */
export function backtestSpanDays(range: TimeRange): number {
  // eslint-disable-next-line no-restricted-syntax -- 毫秒跨度换天数，时间量不是金融值（financial-arithmetic.md「时间戳 / 毫秒」例外）
  return Math.max(1, Math.round((range.to - range.from) / DAY_MS));
}

/** 跨度的粗略单位：≥ 360 天按年、≥ 28 天按月，其余按天。 */
export function spanUnit(days: number): {
  readonly unit: "year" | "month" | "day";
  readonly count: number;
} {
  // eslint-disable-next-line no-restricted-syntax -- 天数粗分成年，时间量不是金融值
  if (days >= 360) return { unit: "year", count: Math.max(1, Math.round(days / 365)) };
  // eslint-disable-next-line no-restricted-syntax -- 天数粗分成月，时间量不是金融值
  if (days >= 28) return { unit: "month", count: Math.max(1, Math.round(days / 30.44)) };
  return { unit: "day", count: days };
}
