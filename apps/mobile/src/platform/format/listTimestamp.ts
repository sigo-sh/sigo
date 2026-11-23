// 列表行与对话时间分隔共用的本地日历口径（SIGLA-1680 / SIGLA-1749）：
// 今天 · 昨天 · 近 6 天的星期缩写 · 更早的月日。列表行今天只留时刻、昨天不带时刻；
// 对话分隔在换日时带上时刻（Today 08:00 / Yesterday 09:30），同一天的下一条只留时刻。
const DAY_MS = 86_400_000;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 本地日历上 `at` 比 `now` 早几天（同一天或更晚 = 0）。 */
function calendarDaysBefore(at: number, now: number): number {
  return Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS);
}

export function sameLocalDay(a: number, b: number): boolean {
  return startOfDay(a) === startOfDay(b);
}

function clockTime(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);
}

function weekday(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "short" }).format(at);
}

function monthDay(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(at);
}

export function formatListTimestamp({
  iso,
  now = Date.now(),
  locale,
  yesterdayLabel,
}: {
  iso: string;
  now?: number;
  locale: string;
  yesterdayLabel: string;
}): string | null {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const days = calendarDaysBefore(at, now);
  if (days <= 0) return clockTime(at, locale);
  if (days === 1) return yesterdayLabel;
  if (days < 7) return weekday(at, locale);
  return monthDay(at, locale);
}

export function formatThreadTimestamp({
  iso,
  now = Date.now(),
  locale,
  todayLabel,
  yesterdayLabel,
  withDay,
}: {
  iso: string;
  now?: number;
  locale: string;
  todayLabel: string;
  yesterdayLabel: string;
  /** 换日（或这段时间的第一条）带上日期词；同一天的后续分隔只留时刻。 */
  withDay: boolean;
}): string | null {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const time = clockTime(at, locale);
  if (!withDay) return time;
  const days = calendarDaysBefore(at, now);
  if (days <= 0) return `${todayLabel} ${time}`;
  if (days === 1) return `${yesterdayLabel} ${time}`;
  if (days < 7) return `${weekday(at, locale)} ${time}`;
  return `${monthDay(at, locale)} ${time}`;
}
