// Routine 面的相对时间（SIGLA-1684，iOS 闹钟形态）：列表行「next tomorrow 08:00」/「Last ran today 08:00」、表单「Next run」注释。
// 只判日历日落在哪一档（今天 / 明天 / 昨天 / 前后 6 天的星期 / 更远给日期），文案与时分格式在 `routineCopy`。
import { DAY_MS, isoWeekdayOf, zonedParts } from "./routineSchedule";

export type RelativeDay =
  | { readonly kind: "today" | "tomorrow" | "yesterday" | "date" }
  /** ISO 星期 1 = 周一 … 7 = 周日。 */
  | { readonly kind: "weekday"; readonly weekday: number };

/** `instant` 相对 `now` 在 `tz` 里差几个日历日。 */
export function relativeDay(instant: number, now: number, tz: string): RelativeDay {
  const dayOf = (at: number) => {
    const parts = zonedParts(at, tz);
    return Date.UTC(parts.year, parts.month - 1, parts.day);
  };
  const target = dayOf(instant);
  // 两端都是 UTC 零点（整日毫秒数），差值恰为 DAY_MS 的整数倍，除法精确，无需取整
  const days = (target - dayOf(now)) / DAY_MS;
  if (days === 0) return { kind: "today" };
  if (days === 1) return { kind: "tomorrow" };
  if (days === -1) return { kind: "yesterday" };
  if (Math.abs(days) > 6) return { kind: "date" };
  return { kind: "weekday", weekday: isoWeekdayOf(new Date(target)) };
}
