const DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

const TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});

const UTC_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const UTC_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

function parseOutcomeTimestamp(value: string | undefined): Date | undefined {
  const match = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(value ?? "");
  if (match === null) return undefined;

  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  if (
    yearText === undefined ||
    monthText === undefined ||
    dayText === undefined ||
    hourText === undefined ||
    minuteText === undefined
  ) {
    return undefined;
  }

  const year = Number.parseInt(yearText, 10);
  const month = Number.parseInt(monthText, 10);
  const day = Number.parseInt(dayText, 10);
  const hour = Number.parseInt(hourText, 10);
  const minute = Number.parseInt(minuteText, 10);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));

  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute
  ) {
    return undefined;
  }

  return date;
}

/** HL Outcomes wire timestamp（`YYYYMMDD-HHMM`，UTC）→ epoch ms；非法日历值 → undefined，不伪造。 */
export function outcomeTimestampMs(value: string | undefined): number | undefined {
  return parseOutcomeTimestamp(value)?.getTime();
}

/** HL Outcomes wire timestamp → 本地日期与时间；非法日历值不伪造。 */
export function formatOutcomeTimestamp(value: string | undefined): string | undefined {
  const date = parseOutcomeTimestamp(value);
  if (date === undefined) return undefined;
  return `${DATE_FORMATTER.format(date)} at ${TIME_FORMATTER.format(date)}`;
}

/** HL Outcomes wire timestamp → 协议结算时刻（UTC）；非法日历值不伪造。 */
export function formatOutcomeTimestampUtc(value: string | undefined): string | undefined {
  const date = parseOutcomeTimestamp(value);
  if (date === undefined) return undefined;
  return `${UTC_DATE_FORMATTER.format(date)} ${UTC_TIME_FORMATTER.format(date)} UTC`;
}

const MONTH_ABBREVIATIONS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/**
 * HL Outcomes wire timestamp → OutcomeSlug 用的 UTC 时刻文本 `Mon D at H:MM AM|PM`（日不补零、
 * 12 小时制）。逐字对齐官方 slug 渲染（FINDINGS §1.2），不走 Intl——与 viewer 时区 / locale 无关。
 */
export function formatOutcomeTimestampSlugUtc(value: string | undefined): string | undefined {
  const date = parseOutcomeTimestamp(value);
  if (date === undefined) return undefined;
  const hours = date.getUTCHours();
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${MONTH_ABBREVIATIONS[date.getUTCMonth()]} ${date.getUTCDate()} at ${hours % 12 || 12}:${minutes} ${hours >= 12 ? "PM" : "AM"}`;
}
