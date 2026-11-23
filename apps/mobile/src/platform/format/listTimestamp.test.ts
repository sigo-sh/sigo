import { describe, expect, it } from "vitest";

import { formatListTimestamp, formatThreadTimestamp } from "./listTimestamp";

const NOW = new Date(2026, 10, 5, 12, 0).getTime();
const fmt = (d: Date) =>
  formatListTimestamp({
    iso: d.toISOString(),
    now: NOW,
    locale: "en-US",
    yesterdayLabel: "Yesterday",
  });

describe("formatListTimestamp", () => {
  it("今天 = 时刻", () => expect(fmt(new Date(2026, 10, 5, 8, 0))).toBe("08:00"));
  it("昨天 = 标签", () => expect(fmt(new Date(2026, 10, 4, 23, 30))).toBe("Yesterday"));
  it("近 6 天 = 星期缩写", () => expect(fmt(new Date(2026, 10, 1, 9, 0))).toBe("Sun"));
  it("更早 = 月日", () => expect(fmt(new Date(2026, 9, 20, 9, 0))).toBe("Oct 20"));
  it("非法时间 = null", () =>
    expect(
      formatListTimestamp({ iso: "x", now: NOW, locale: "en-US", yesterdayLabel: "Yesterday" }),
    ).toBeNull());
});

const thread = (d: Date, withDay: boolean) =>
  formatThreadTimestamp({
    iso: d.toISOString(),
    now: NOW,
    locale: "en-US",
    todayLabel: "Today",
    yesterdayLabel: "Yesterday",
    withDay,
  });

describe("formatThreadTimestamp", () => {
  it("换日带日期和时刻", () => {
    expect(thread(new Date(2026, 10, 5, 8, 0), true)).toBe("Today 08:00");
    expect(thread(new Date(2026, 10, 4, 9, 30), true)).toBe("Yesterday 09:30");
    expect(thread(new Date(2026, 10, 1, 9, 0), true)).toBe("Sun 09:00");
    expect(thread(new Date(2026, 9, 20, 9, 0), true)).toBe("Oct 20 09:00");
  });

  it("同一天的下一条只留时刻", () =>
    expect(thread(new Date(2026, 10, 5, 10, 12), false)).toBe("10:12"));

  it("非法时间 = null", () =>
    expect(
      formatThreadTimestamp({
        iso: "x",
        now: NOW,
        locale: "en-US",
        todayLabel: "Today",
        yesterdayLabel: "Yesterday",
        withDay: true,
      }),
    ).toBeNull());
});
