import { describe, expect, it } from "vitest";

import { formatBotListTime } from "./botListTime";

const NOW = Date.parse("2026-10-30T12:00:00Z");

describe("formatBotListTime", () => {
  it("同一天给时分，昨天给调用方文案，非法输入给空串", () => {
    expect(formatBotListTime("2026-10-30T11:00:00Z", "en-US", "Yesterday", NOW)).toMatch(
      /^\d\d:\d\d$/,
    );
    expect(formatBotListTime("2026-10-29T12:00:00Z", "en-US", "Yesterday", NOW)).toBe("Yesterday");
    expect(formatBotListTime("nope", "en-US", "Yesterday", NOW)).toBe("");
  });
  it("超过 6 天给日期而不是星期", () => {
    expect(formatBotListTime("2026-10-01T12:00:00Z", "en-US", "Yesterday", NOW)).toMatch(/Oct/);
  });
});
