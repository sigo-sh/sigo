import { describe, expect, it } from "vitest";

import {
  dateOfTime,
  defaultScheduleDraft,
  draftOf,
  nextFireOf,
  splitTime,
  timeOfDate,
  timeZoneOptions,
  triggerOf,
} from "./routineSchedule";

describe("Routine 表单的定时触发器", () => {
  it("weekly 带 weekday，其余档不带", () => {
    const draft = defaultScheduleDraft("Asia/Shanghai");
    expect(triggerOf(draft)).toEqual({
      type: "schedule",
      v: 1,
      cadence: "daily",
      time: "08:00",
      tz: "Asia/Shanghai",
    });
    expect(triggerOf({ ...draft, cadence: "weekly", weekday: 7, time: "20:00" })).toEqual({
      type: "schedule",
      v: 1,
      cadence: "weekly",
      time: "20:00",
      tz: "Asia/Shanghai",
      weekday: 7,
    });
    expect(triggerOf({ ...draft, cadence: "weekdays", weekday: 3 })).not.toHaveProperty("weekday");
  });

  it("触发器 → 表单态往返", () => {
    const trigger = {
      type: "schedule",
      v: 1,
      cadence: "weekly",
      time: "20:00",
      weekday: 7,
      tz: "Europe/Berlin",
    } as const;
    expect(triggerOf(draftOf(trigger))).toEqual(trigger);
    expect(draftOf({ ...trigger, cadence: "daily", weekday: undefined }).weekday).toBe(1);
  });

  it("HH:mm 拆成时 / 分", () => {
    expect(splitTime("09:35")).toEqual({ hour: "09", minute: "35" });
  });

  it("TimePicker 的 Date ↔ 草稿 HH:mm 往返，补零", () => {
    const date = dateOfTime("07:05", new Date(2026, 9, 26, 18, 30));
    expect(date.getHours()).toBe(7);
    expect(timeOfDate(date)).toBe("07:05");
  });

  it("时区候选：设备时区在首、当前值保留、去重", () => {
    const options = timeZoneOptions("America/Denver", "Asia/Shanghai");
    expect(options[0]).toBe("Asia/Shanghai");
    expect(options).toContain("America/Denver");
    expect(options.filter((tz) => tz === "Asia/Shanghai")).toHaveLength(1);
  });
});

describe("nextFireOf：表单里「Next run」注释的下一次触发时刻（按草稿的 IANA 时区）", () => {
  const at = (iso: string) => Date.parse(iso);
  const shanghaiDaily = {
    cadence: "daily",
    time: "08:00",
    weekday: 1,
    tz: "Asia/Shanghai",
  } as const;

  it("当地今天的时刻已过 ⇒ 明天", () => {
    // 10:00Z = 上海 18:00
    expect(nextFireOf(shanghaiDaily, at("2026-10-26T10:00:00Z"))).toBe(at("2026-10-27T00:00:00Z"));
  });

  it("当地今天的时刻未到 ⇒ 今天", () => {
    // 23:00Z = 上海 27 日 07:00
    expect(nextFireOf(shanghaiDaily, at("2026-10-26T23:00:00Z"))).toBe(at("2026-10-27T00:00:00Z"));
  });

  it("工作日：周五晚 ⇒ 下周一", () => {
    const draft = { ...shanghaiDaily, cadence: "weekdays" } as const;
    expect(nextFireOf(draft, at("2026-10-30T10:00:00Z"))).toBe(at("2026-11-02T00:00:00Z"));
  });

  it("每周日 20:00 纽约：跨夏令时结束按当地墙钟（EST = UTC-5）", () => {
    const draft = { cadence: "weekly", time: "20:00", weekday: 7, tz: "America/New_York" } as const;
    expect(nextFireOf(draft, at("2026-10-26T12:00:00Z"))).toBe(at("2026-11-02T01:00:00Z"));
  });
});
