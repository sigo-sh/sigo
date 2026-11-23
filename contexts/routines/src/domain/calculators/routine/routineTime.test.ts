import { describe, expect, it } from "vitest";

import { relativeDay } from "./routineTime";

describe("relativeDay：Routine 列表 / 表单里的相对日（按设备时区的日历日）", () => {
  const at = (iso: string) => Date.parse(iso);
  // 上海 10-26 周一 18:00
  const now = at("2026-10-26T10:00:00Z");
  const tz = "Asia/Shanghai";

  it("同一日历日 ⇒ today，早于 now 也算", () => {
    expect(relativeDay(at("2026-10-26T00:00:00Z"), now, tz)).toEqual({ kind: "today" });
  });

  it("跨午夜按当地日历日：UTC 同日但上海已是次日 ⇒ tomorrow", () => {
    expect(relativeDay(at("2026-10-26T16:30:00Z"), now, tz)).toEqual({ kind: "tomorrow" });
  });

  it("前一日 ⇒ yesterday", () => {
    expect(relativeDay(at("2026-10-25T14:45:00Z"), now, tz)).toEqual({ kind: "yesterday" });
  });

  it("前后 6 天内 ⇒ 星期（ISO 1 = 周一）", () => {
    expect(relativeDay(at("2026-10-29T00:00:00Z"), now, tz)).toEqual({
      kind: "weekday",
      weekday: 4,
    });
    expect(relativeDay(at("2026-10-22T00:00:00Z"), now, tz)).toEqual({
      kind: "weekday",
      weekday: 4,
    });
  });

  it("更远 ⇒ 日期", () => {
    expect(relativeDay(at("2026-11-05T00:00:00Z"), now, tz)).toEqual({ kind: "date" });
  });
});
