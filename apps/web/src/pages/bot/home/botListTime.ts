// Bot 首页「Latest from your bots」时间列（稿 `web-bot`）：今天 HH:mm / 昨天 / 近 6 天星期缩写 / 更远日期。
import { deviceTimeZone, relativeDay } from "@sigla/routines/shell";

/** `yesterday` 文案由调用方给（走 Lingui）；其余用 Intl 按 locale 出。 */
export function formatBotListTime(
  iso: string,
  locale: string,
  yesterdayLabel: string,
  now: number = Date.now(),
): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const tz = deviceTimeZone();
  const day = relativeDay(at, now, tz);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone: tz, ...options }).format(at);
  switch (day.kind) {
    case "today":
    case "tomorrow":
      return format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    case "yesterday":
      return yesterdayLabel;
    case "weekday":
      return format({ weekday: "short" });
    case "date":
      return format({ month: "short", day: "numeric" });
  }
}
