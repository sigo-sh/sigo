import { describe, expect, it } from "vitest";

import { isSameLocalDay } from "./localDay";

describe("isSameLocalDay", () => {
  it("同一本地日的两个时刻为 true，跨日为 false", () => {
    const morning = new Date(2026, 10, 13, 8, 0).getTime();
    expect(isSameLocalDay(new Date(2026, 10, 13, 23, 59).getTime(), morning)).toBe(true);
    expect(isSameLocalDay(new Date(2026, 10, 14, 0, 1).getTime(), morning)).toBe(false);
  });
});
