// 日期分隔文案：纯函数，按 `now` 判定今天 / 昨天，其余用本地日期。
// `withDay` 为 false 时只给时间（同日的消息时间标仍可能单独存在）。
const MONTH_DAY = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" });
const FULL_DATE = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
});
const HOUR_MINUTE = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" });

function startOfDay(time: number): number {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function dateDividerLabel({
  iso,
  withDay,
  now,
}: {
  readonly iso: string;
  readonly withDay: boolean;
  readonly now: number;
}): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (!withDay) return HOUR_MINUTE.format(date);
  const day = startOfDay(date.getTime());
  const today = startOfDay(now);
  const oneDay = 86_400_000;
  if (day === today) return "今天";
  if (day === today - oneDay) return "昨天";
  return date.getFullYear() === new Date(now).getFullYear()
    ? MONTH_DAY.format(date)
    : FULL_DATE.format(date);
}
