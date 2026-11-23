import { safeBN, withThousands } from "@sigla/shared-kernel";

import type { ChartRange } from "../types";

const timestampFormatters = new Map<string, Intl.DateTimeFormat>();

/** 时间窗 → tooltip 时间粒度（SIGLA-1285）：24h 只显时刻，7D 日期+时刻，30D/All 只显日期。 */
function getTimestampFormatOptions(range: ChartRange): Intl.DateTimeFormatOptions {
  if (range === "day") {
    return { hour: "2-digit", minute: "2-digit" };
  }
  if (range === "week") {
    return { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
  }
  return { year: "numeric", month: "short", day: "numeric" };
}

export function formatPortfolioAxisValue(value: number): string {
  return withThousands(safeBN(String(value)).decimalPlaces(0).toFixed());
}

/** Y 轴刻度列宽的字符估算：recharts nice 外扩会比 `plotValues` 的极值多顶一位数字，预留 2 个字符余量。 */
const AXIS_CHAR_WIDTH_PX = 7;
const AXIS_PADDING_PX = 22;
const AXIS_MIN_WIDTH_PX = 52;

export function getPortfolioAxisWidth(plotValues: readonly number[]): number {
  if (plotValues.length === 0) return AXIS_MIN_WIDTH_PX;

  const longest =
    Math.max(
      formatPortfolioAxisValue(Math.min(...plotValues)).length,
      formatPortfolioAxisValue(Math.max(...plotValues)).length,
    ) + 2;

  return Math.max(AXIS_MIN_WIDTH_PX, longest * AXIS_CHAR_WIDTH_PX + AXIS_PADDING_PX);
}

export function formatPortfolioChartTimestamp(
  timestamp: number,
  locale: string,
  range: ChartRange,
): string {
  const cacheKey = `${locale}:${range}`;
  let formatter = timestampFormatters.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, getTimestampFormatOptions(range));
    timestampFormatters.set(cacheKey, formatter);
  }

  return formatter.format(timestamp);
}
