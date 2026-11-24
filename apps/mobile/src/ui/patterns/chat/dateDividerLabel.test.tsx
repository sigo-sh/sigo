import { describe, expect, it } from "vitest";

import { dateDividerLabel } from "./dateDividerLabel.ts";

const NOW = new Date("2026-11-24T12:00:00+08:00").getTime();

describe("dateDividerLabel", () => {
  it("当天 → 今天，前一天 → 昨天", () => {
    expect(dateDividerLabel({ iso: "2026-11-24T08:00:00+08:00", withDay: true, now: NOW })).toBe(
      "今天",
    );
    expect(dateDividerLabel({ iso: "2026-11-23T23:00:00+08:00", withDay: true, now: NOW })).toBe(
      "昨天",
    );
  });

  it("同年更早 → 月日；跨年 → 年月日", () => {
    expect(
      dateDividerLabel({ iso: "2026-11-01T08:00:00+08:00", withDay: true, now: NOW }),
    ).toContain("11");
    expect(
      dateDividerLabel({ iso: "2025-11-01T08:00:00+08:00", withDay: true, now: NOW }),
    ).toContain("2025");
  });

  it("withDay=false 只给时间；非法 iso → 空串", () => {
    expect(
      dateDividerLabel({ iso: "2026-11-24T08:30:00+08:00", withDay: false, now: NOW }),
    ).toMatch(/08:30/);
    expect(dateDividerLabel({ iso: "nope", withDay: true, now: NOW })).toBe("");
  });
});
