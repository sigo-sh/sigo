// Routine 表单的定时触发器（SIGLA-1660）：表单态 ↔ `ScheduleTrigger` 的纯换算 + 时区候选。已存 Routine 的下一次触发时刻由
// 服务端按 IANA 时区 + DST 算（`next_fire_at`）；表单里「Next run」注释（SIGLA-1684）按草稿现算，只作预览、不提交。
import type { ScheduleTrigger } from "../../value-objects/routine/trigger";

export type ScheduleCadence = ScheduleTrigger["cadence"];

export interface ScheduleDraft {
  readonly cadence: ScheduleCadence;
  /** `HH:mm`（24h）。 */
  readonly time: string;
  /** ISO 星期 1 = 周一 … 7 = 周日；只在 weekly 时提交。 */
  readonly weekday: number;
  readonly tz: string;
}

export const ISO_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** 设备时区（IANA 名）；拿不到时退回 UTC。 */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
}

export function defaultScheduleDraft(tz: string): ScheduleDraft {
  return { cadence: "daily", time: "08:00", weekday: 1, tz };
}

export function draftOf(trigger: ScheduleTrigger): ScheduleDraft {
  return {
    cadence: trigger.cadence,
    time: trigger.time,
    weekday: trigger.weekday ?? 1,
    tz: trigger.tz,
  };
}

/** weekday 只对 weekly 有意义：其余档不带（服务端 schema 拒绝带 weekday 的 daily / weekdays）。 */
export function triggerOf(draft: ScheduleDraft): ScheduleTrigger {
  return {
    type: "schedule",
    v: 1,
    cadence: draft.cadence,
    time: draft.time,
    tz: draft.tz,
    ...(draft.cadence === "weekly" ? { weekday: draft.weekday } : {}),
  };
}

export function splitTime(time: string): { readonly hour: string; readonly minute: string } {
  const [hour = "08", minute = "00"] = time.split(":");
  return { hour, minute };
}

const pad = (value: number) => String(value).padStart(2, "0");

/** `TimePicker` 只认 Date：草稿「HH:mm」落到 `base` 那天的本地时分（日期部分无意义）。 */
export function dateOfTime(time: string, base: Date): Date {
  const { hour, minute } = splitTime(time);
  const date = new Date(base);
  date.setHours(Number.parseInt(hour, 10), Number.parseInt(minute, 10), 0, 0);
  return date;
}

/** `TimePicker` 回传的 Date → 草稿「HH:mm」（取本地时分）。 */
export function timeOfDate(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 常用时区（交易者集中地）；候选 = 设备时区 + 当前值 + UTC + 这些，去重保序。 */
const COMMON_TIME_ZONES = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Taipei",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Dubai",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Istanbul",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "Australia/Sydney",
] as const;

export function timeZoneOptions(current: string, device: string): readonly string[] {
  return [...new Set([device, current, "UTC", ...COMMON_TIME_ZONES])];
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/** UTC 午夜表示的日历日 → ISO 星期（1 = 周一 … 7 = 周日）。 */
export function isoWeekdayOf(day: Date): number {
  const weekday = day.getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

const ZONED_FORMATS = new Map<string, Intl.DateTimeFormat>();

/** 某时刻在 `tz` 的墙钟年月日时分。 */
export function zonedParts(instant: number, tz: string) {
  let format = ZONED_FORMATS.get(tz);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    });
    ZONED_FORMATS.set(tz, format);
  }
  const parts = format.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number.parseInt(parts.find((item) => item.type === type)?.value ?? "0", 10);
  return {
    year: part("year"),
    month: part("month"),
    day: part("day"),
    hour: part("hour"),
    minute: part("minute"),
  };
}

/** `tz` 的墙钟日期 + 时分 → UTC 时刻（偏移按该时刻再校一遍，跨 DST 也落在当地墙钟上）。 */
function zonedToInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz: string,
) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (instant: number) => {
    const p = zonedParts(instant, tz);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - instant;
  };
  return wall - offsetAt(wall - offsetAt(wall));
}

/** 草稿的下一次触发时刻（ms）：从 `tz` 的今天起找第一个频率匹配、且晚于 `now` 的墙钟时刻。 */
export function nextFireOf(draft: ScheduleDraft, now: number): number {
  const { hour, minute } = splitTime(draft.time);
  const today = zonedParts(now, draft.tz);
  for (let offset = 0; offset <= 7; offset += 1) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    const isoWeekday = isoWeekdayOf(date);
    const matches =
      draft.cadence === "daily" ||
      (draft.cadence === "weekdays" && isoWeekday <= 5) ||
      (draft.cadence === "weekly" && isoWeekday === draft.weekday);
    if (!matches) continue;
    const instant = zonedToInstant(
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      date.getUTCDate(),
      Number.parseInt(hour, 10),
      Number.parseInt(minute, 10),
      draft.tz,
    );
    if (instant > now) return instant;
  }
  // 七天内必有匹配日；兜底给一周后，不抛
  return now + 7 * DAY_MS;
}
