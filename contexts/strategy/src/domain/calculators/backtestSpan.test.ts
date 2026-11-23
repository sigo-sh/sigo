import { describe, expect, it } from "vitest";

import { backtestSpanDays, spanUnit } from "./backtestSpan";

const DAY = 86_400_000;

describe("回测跨度", () => {
  it("请求区间按天取整，至少 1 天", () => {
    expect(backtestSpanDays({ from: 0, to: 183 * DAY })).toBe(183);
    expect(backtestSpanDays({ from: 0, to: 2 * 60 * 60 * 1000 })).toBe(1);
  });

  it("≥ 360 天按年、≥ 28 天按月，其余按天", () => {
    expect(spanUnit(365)).toEqual({ unit: "year", count: 1 });
    expect(spanUnit(183)).toEqual({ unit: "month", count: 6 });
    expect(spanUnit(91)).toEqual({ unit: "month", count: 3 });
    expect(spanUnit(7)).toEqual({ unit: "day", count: 7 });
  });
});
