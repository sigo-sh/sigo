// 时间分隔的文案（ADR-0365 §8，两壳共用）：今天 / 昨天 / 更早的月日 + 24 小时制时刻；
// 同日后续分隔（`withDay = false`）只写时刻。分隔插在哪由 `chatTimeMarksOf` 算。
import { sameLocalDay } from "./grouping";

export function chatTimeMarkLabel({
  iso,
  withDay,
  now,
  locale,
  todayLabel,
  yesterdayLabel,
}: {
  readonly iso: string;
  readonly withDay: boolean;
  readonly now: number;
  readonly locale: string;
  readonly todayLabel: string;
  readonly yesterdayLabel: string;
}): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);
  if (!withDay) return time;
  if (sameLocalDay(at, now)) return `${todayLabel} ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameLocalDay(at, yesterday.getTime())) return `${yesterdayLabel} ${time}`;
  const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(at);
  return `${day} ${time}`;
}
