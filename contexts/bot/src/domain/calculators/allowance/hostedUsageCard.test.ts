import { describe, expect, it } from "vitest";

import { hostedUsageCard, hostedUsageHistory } from "./hostedUsageCard";

const NOW = new Date("2026-11-04T10:00:00.000Z");
const USAGE = {
  usedRatio: "0.28",
  exhausted: false,
  resetsAt: "2026-11-05T00:00:00.000Z",
  starterExpiresAt: null,
  routinesPausedUntil: null,
  history: [],
  computerRunSecondsToday: null,
};

describe("hostedUsageCard：设置 / 用量页的每日额度卡", () => {
  it("已用百分比向下取整；< 80% 常规、≥ 80% 预警、耗尽恒 100", () => {
    expect(hostedUsageCard(USAGE, NOW)).toMatchObject({ usedPercent: 28, tone: "normal" });
    expect(hostedUsageCard({ ...USAGE, usedRatio: "0.999" }, NOW)).toMatchObject({
      usedPercent: 99,
      tone: "low",
    });
    expect(hostedUsageCard({ ...USAGE, usedRatio: "1", exhausted: true }, NOW)).toMatchObject({
      usedPercent: 100,
      tone: "exhausted",
    });
  });

  it("新人加赠剩余天数：不足一天进一；整天不进；没有 / 已到期 → null", () => {
    const days = (starterExpiresAt: string | null) =>
      hostedUsageCard({ ...USAGE, starterExpiresAt }, NOW).welcomeBonusDaysLeft;
    expect(days("2026-11-11T09:59:59.000Z")).toBe(7);
    expect(days("2026-11-11T10:00:00.000Z")).toBe(7);
    expect(days("2026-11-04T10:00:01.000Z")).toBe(1);
    expect(days("2026-11-04T10:00:00.000Z")).toBe(null);
    expect(days(null)).toBe(null);
  });
});

describe("hostedUsageHistory：托管用量的近 7 日柱", () => {
  it("每天的已用百分比向下取整、柱高同值；只有今天（最后一根）高亮", () => {
    expect(
      hostedUsageHistory([
        { day: "2026-11-02", usedRatio: "1" },
        { day: "2026-11-03", usedRatio: "0" },
        { day: "2026-11-04", usedRatio: "0.2899" },
      ]),
    ).toEqual([
      { day: "2026-11-02", usedPercent: 100, today: false },
      { day: "2026-11-03", usedPercent: 0, today: false },
      { day: "2026-11-04", usedPercent: 28, today: true },
    ]);
  });
});
