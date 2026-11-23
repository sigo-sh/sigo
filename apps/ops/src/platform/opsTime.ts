/**
 * 运营台的时间格式化（SIGLA-2344 / 2345 / 2347；review B9 合并为一份）：日期 / UTC 时刻 / 相对时间 / 剩余时限 / 期限。
 * 全部按 UTC 显示（运营跨时区协作，审计以 UTC 为准）。只做格式化，判定都在服务端。
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const SHORT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const FULL = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const STAMP = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});
const CLOCK = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});
const SECONDS = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** `Nov 12` */
export function shortDate(iso: string): string {
  return SHORT.format(new Date(iso));
}

/** `Oct 30, 2026` */
export function fullDate(iso: string): string {
  return FULL.format(new Date(iso));
}

/** `Nov 12, 14:06 UTC` */
export function stampUtc(iso: string): string {
  return `${STAMP.format(new Date(iso))} UTC`;
}

/** `14:06`（UTC） */
export function clockLabel(iso: string): string {
  return CLOCK.format(new Date(iso));
}

/** 「When (UTC)」两行：`Nov 12` / `14:22:05`。 */
export function whenUtc(iso: string): { readonly date: string; readonly time: string } {
  const at = new Date(iso);
  return { date: SHORT.format(at), time: SECONDS.format(at) };
}

/** `Just now` / `5m ago` / `5h ago` / `Yesterday` / `13 days ago`。 */
export function agoLabel(iso: string, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / MINUTE_MS));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${String(minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)}h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "Yesterday" : `${String(days)} days ago`;
}

/**
 * 剩余时限。两种写法照稿：
 *  * `clock`（举报 / 申诉 SLA）：`21h 40m`，超时 `Overdue 1h 20m`；
 *  * `days`（撤权剩余）：`6 days 23 hours` / `5 hours`，不足一小时 `Less than an hour`。
 */
export function timeLeftLabel(
  deadlineMs: number,
  nowMs: number,
  style: "clock" | "days" = "clock",
): string {
  const ms = deadlineMs - nowMs;
  if (style === "days") {
    const left = Math.max(0, ms);
    const days = Math.floor(left / DAY_MS);
    const hours = Math.floor((left % DAY_MS) / HOUR_MS);
    const parts: string[] = [];
    if (days > 0) parts.push(days === 1 ? "1 day" : `${String(days)} days`);
    if (hours > 0) parts.push(hours === 1 ? "1 hour" : `${String(hours)} hours`);
    return parts.length === 0 ? "Less than an hour" : parts.join(" ");
  }
  const minutes = Math.floor(ms / MINUTE_MS);
  if (minutes < 0) {
    const over = -minutes;
    return `Overdue ${over >= 60 ? `${String(Math.floor(over / 60))}h ` : ""}${String(over % 60)}m`;
  }
  return `${String(Math.floor(minutes / 60))}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/** 剩余时限的颜色档：超时红、临近（< warnMinutes）黄。 */
export function timeLeftTone(
  deadlineMs: number,
  nowMs: number,
  warnMinutes: number,
): "overdue" | "soon" | "normal" {
  const minutes = (deadlineMs - nowMs) / MINUTE_MS;
  if (minutes < 0) return "overdue";
  return minutes < warnMinutes ? "soon" : "normal";
}

/** 期限文案：`10 minutes` / `1 hour` / `7 days`（处置记录的「Timed out · …」）。 */
export function spanOf(fromIso: string, untilIso: string): string {
  const ms = Date.parse(untilIso) - Date.parse(fromIso);
  if (ms >= DAY_MS) {
    const days = Math.round(ms / DAY_MS);
    return days === 1 ? "1 day" : `${String(days)} days`;
  }
  if (ms >= HOUR_MS) {
    const hours = Math.round(ms / HOUR_MS);
    return hours === 1 ? "1 hour" : `${String(hours)} hours`;
  }
  const minutes = Math.max(1, Math.round(ms / MINUTE_MS));
  return minutes === 1 ? "1 minute" : `${String(minutes)} minutes`;
}
