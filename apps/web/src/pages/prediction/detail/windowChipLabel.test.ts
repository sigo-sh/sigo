import { describe, expect, it } from "vitest";

import { formatEndDate } from "@sigla/prediction/shell";

import { formatWindowChipLabel } from "./windowChipLabel";

/** daily 窗口终点 = ET 12:00pm（夏令时 = 16:00Z）。 */
const DAILY_END_ISO = "2026-07-28T16:00:00Z";
const DAILY_END_MS = Date.parse(DAILY_END_ISO);
const SYSTEM_LOCALE = Intl.DateTimeFormat().resolvedOptions().locale;

describe("formatWindowChipLabel — Instance strip 的 chip 标签（D2/D4/D9a）", () => {
  it.each(["5M", "15M", "1H", "4h"] as const)(
    "%s 档标**时刻**（本地时区、无时区缀）",
    (cadence) => {
      const label = formatWindowChipLabel(DAILY_END_MS, cadence);
      expect(label).toMatch(/\d{1,2}:\d{2}/);
      // 无时区缀：跟随本仓既有口径（倒计时 / `Ends` 全是不带 TZ 的本地时间，D9a）。
      expect(label).not.toMatch(/GMT|UTC|[+-]\d{2}:?\d{2}/);
    },
  );

  it("🔴 daily 档标**日期**而非时刻——一天一盘时「12:00 PM」四格全一样，毫无信息量", () => {
    const label = formatWindowChipLabel(DAILY_END_MS, "daily");
    expect(label).not.toContain(":");
    expect(label).toMatch(/\d{1,2}/);
  });

  it("🔴 daily 的日期与页面 `Ends` **同一时区口径**（D9a：同页两种时区并存才是真实误读源）", () => {
    // 东八区看这盘会显成「次日」——那是 D4 与 D9a 相撞处的取舍：宁可与 slug 名字差一天，
    // 也不能与同一页的 `Ends`/倒计时打架。这条断言就是那个取舍本身。
    expect(formatWindowChipLabel(DAILY_END_MS, "daily")).toBe(
      formatEndDate(DAILY_END_ISO, SYSTEM_LOCALE),
    );
  });

  it("非法 endMs → `—`（不渲一个假时刻）", () => {
    expect(formatWindowChipLabel(Number.NaN, "5M")).toBe("—");
  });
});
