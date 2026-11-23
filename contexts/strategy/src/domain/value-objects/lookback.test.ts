import { describe, expect, it } from "vitest";

import { resolveLookback } from "./lookback";

// 相对区间（spec §4）：「最近 N 天 / 周 / 月 / 年」在发起回测时换算成 `[from, to)`，终点 = 发起时刻，按 UTC 日历往回数。

const at = (iso: string) => Date.parse(iso);

describe("相对区间 → 具体起止时刻", () => {
  it("天 / 周按固定时长往回数", () => {
    const now = at("2025-04-01T00:00:00Z");
    expect(resolveLookback(now, { amount: 3, unit: "days" })).toEqual({
      from: at("2025-03-29T00:00:00Z"),
      to: now,
    });
    expect(resolveLookback(now, { amount: 2, unit: "weeks" })).toEqual({
      from: at("2025-03-18T00:00:00Z"),
      to: now,
    });
  });

  it("月 / 年按 UTC 日历往回数，保留时刻", () => {
    const now = at("2025-04-01T06:30:00Z");
    expect(resolveLookback(now, { amount: 3, unit: "months" }).from).toBe(
      at("2025-01-01T06:30:00Z"),
    );
    expect(resolveLookback(now, { amount: 1, unit: "years" }).from).toBe(
      at("2024-04-01T06:30:00Z"),
    );
  });

  it("目标月没有这一天：落到目标月最后一天（不溢出到下个月）", () => {
    expect(resolveLookback(at("2025-03-31T12:00:00Z"), { amount: 1, unit: "months" }).from).toBe(
      at("2025-02-28T12:00:00Z"),
    );
    expect(resolveLookback(at("2024-02-29T00:00:00Z"), { amount: 1, unit: "years" }).from).toBe(
      at("2023-02-28T00:00:00Z"),
    );
    expect(resolveLookback(at("2025-01-31T00:00:00Z"), { amount: 11, unit: "months" }).from).toBe(
      at("2024-02-29T00:00:00Z"),
    );
  });
});
