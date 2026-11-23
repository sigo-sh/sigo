import type { TimeRange } from "../archive/coverage";
import { TIMEFRAME_MS } from "./timeframe";

// 相对区间（spec §4）：「最近 3 个月」这类区间在发起回测时就换算成具体的 `[from, to)`——终点 = 发起时刻，起点按 UTC 日历
// 往回数；之后再看这条回测，数据段不随时间漂移。超出可用数据的部分由回测用例截到归档里有数据的区间。

export const LOOKBACK_UNITS = ["days", "weeks", "months", "years"] as const;

export type LookbackUnit = (typeof LOOKBACK_UNITS)[number];

export interface Lookback {
  readonly amount: number;
  readonly unit: LookbackUnit;
}

/** 每种单位最多往回数多少（回测区间上限 10 年）。 */
export const MAX_LOOKBACK: Readonly<Record<LookbackUnit, number>> = {
  days: 3660,
  weeks: 522,
  months: 120,
  years: 10,
};

const DAY_MS = TIMEFRAME_MS["1d"];

/** 往回数 `months` 个 UTC 日历月；目标月没有这一天时落到该月最后一天（3-31 往回 1 个月 → 2-28 / 2-29）。 */
function monthsBefore(time: number, months: number): number {
  const date = new Date(time);
  const target = new Date(time);
  target.setUTCDate(1);
  target.setUTCMonth(date.getUTCMonth() - months);
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return target.getTime();
}

export function resolveLookback(now: number, lookback: Lookback): TimeRange {
  const { amount, unit } = lookback;
  switch (unit) {
    case "days":
      return { from: now - amount * DAY_MS, to: now };
    case "weeks":
      return { from: now - amount * 7 * DAY_MS, to: now };
    case "months":
      return { from: monthsBefore(now, amount), to: now };
    case "years":
      return { from: monthsBefore(now, amount * 12), to: now };
  }
}
