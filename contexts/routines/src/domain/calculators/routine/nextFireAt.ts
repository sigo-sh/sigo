import type { ScheduleTrigger } from "../../value-objects/routine/trigger";

// 定时触发器的下一次触发时刻（SIGLA-1648 §1.5 `routines.next_fire_at`）。
//
// 纯函数：输入 trigger 与当前 UTC 时刻，输出严格晚于 now 的下一个 UTC 时刻。时区换算只靠
// `Intl.DateTimeFormat`（Workers / Node / Hermes 都带完整 ICU），不引时区库。
//
// DST 两种边界的取法（与 cron 系统的通行做法一致）：
// - 跳变缺口（如 Europe/Berlin 3 月 02:30 不存在）→ 顺延缺口长度，触发在 03:30 本地；
// - 重复时段（10 月 02:30 出现两次）→ 取第一次，同一天不会触发两遍。

const DAY_MS = 86_400_000;
/** weekly 最坏要看 7 天后；再多一天兜住「今天的时刻已过」。 */
const LOOKAHEAD_DAYS = 8;

export function nextFireAt(trigger: ScheduleTrigger, nowUtc: Date): Date {
  const [hour, minute] = trigger.time.split(":").map((part) => Number.parseInt(part, 10)) as [
    number,
    number,
  ];
  const today = wallClockAt(nowUtc, trigger.tz);

  for (let offset = 0; offset < LOOKAHEAD_DAYS; offset += 1) {
    // 用 UTC 日历做纯日期加法（不受任何时区影响），再取 ISO 星期。
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    if (!matchesCadence(trigger, isoWeekday(day))) continue;

    const fireAt = zonedToUtc(
      {
        year: day.getUTCFullYear(),
        month: day.getUTCMonth() + 1,
        day: day.getUTCDate(),
        hour,
        minute,
      },
      trigger.tz,
    );
    if (fireAt.getTime() > nowUtc.getTime()) return fireAt;
  }
  // ScheduleTriggerSchema 保证 cadence / weekday 组合可达，走到这里只能是绕过了 schema。
  throw new Error(`nextFireAt: no fire time within ${LOOKAHEAD_DAYS} days`);
}

function matchesCadence(trigger: ScheduleTrigger, weekday: number): boolean {
  switch (trigger.cadence) {
    case "daily":
      return true;
    case "weekdays":
      return weekday <= 5;
    case "weekly":
      return weekday === trigger.weekday;
  }
}

function isoWeekday(utcDate: Date): number {
  const jsDay = utcDate.getUTCDay();
  return jsDay === 0 ? 7 : jsDay;
}

export interface WallClock {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(tz);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatterCache.set(tz, formatter);
  }
  return formatter;
}

function wallClockAt(instant: Date, tz: string): WallClock & { readonly second: number } {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(tz).formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = Number.parseInt(part.value, 10);
  }
  return {
    year: parts["year"]!,
    month: parts["month"]!,
    day: parts["day"]!,
    hour: parts["hour"]!,
    minute: parts["minute"]!,
    second: parts["second"]!,
  };
}

/** 该时区在 instant 时刻相对 UTC 的偏移（毫秒，东正西负）。 */
function offsetMs(instant: Date, tz: string): number {
  const w = wallClockAt(instant, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  // formatToParts 只到秒：把 instant 的毫秒部分补回来再相减。
  return asUtc - (instant.getTime() - instant.getUTCMilliseconds());
}

function sameWallClock(a: WallClock, b: WallClock): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute
  );
}

/** 本地墙钟 → UTC 时刻。偏移只取目标前后各一天的两个值，足以覆盖任何单次 DST 切换。 */
export function zonedToUtc(wall: WallClock, tz: string): Date {
  const naive = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const offsets = [
    ...new Set([offsetMs(new Date(naive - DAY_MS), tz), offsetMs(new Date(naive + DAY_MS), tz)]),
  ];

  const exact = offsets
    .map((offset) => naive - offset)
    .filter((candidate) => sameWallClock(wallClockAt(new Date(candidate), tz), wall))
    .sort((a, b) => a - b);
  if (exact.length > 0) return new Date(exact[0]!);

  // 缺口：用切换前（较小）的偏移换算，得到「顺延缺口长度」后的时刻。
  const gapOffset = Math.min(...offsets);
  return new Date(naive - gapOffset);
}
