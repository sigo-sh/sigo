import { describe, expect, it } from "vitest";

import { chatTimeMarkLabel } from "./timeLabel";

const labels = {
  now: new Date("2026-11-09T12:00:00").getTime(),
  locale: "en-US",
  todayLabel: "Today",
  yesterdayLabel: "Yesterday",
};

describe("chatTimeMarkLabel", () => {
  it("今天 / 昨天 / 更早分别出日期词", () => {
    expect(chatTimeMarkLabel({ ...labels, iso: "2026-11-09T08:00:00", withDay: true })).toBe(
      "Today 08:00",
    );
    expect(chatTimeMarkLabel({ ...labels, iso: "2026-11-08T08:00:00", withDay: true })).toBe(
      "Yesterday 08:00",
    );
    expect(chatTimeMarkLabel({ ...labels, iso: "2026-10-28T18:04:00", withDay: true })).toBe(
      "Oct 28 18:04",
    );
  });

  it("同日后续分隔只写时刻；非法时刻空串", () => {
    expect(chatTimeMarkLabel({ ...labels, iso: "2026-11-09T10:41:00", withDay: false })).toBe(
      "10:41",
    );
    expect(chatTimeMarkLabel({ ...labels, iso: "nope", withDay: true })).toBe("");
  });
});
