import type { ScheduleTrigger } from "../../value-objects/routine/trigger";
import { nextFireAt } from "./nextFireAt";

const at = (iso: string) => new Date(iso);
const berlin = (overrides: Partial<ScheduleTrigger> = {}): ScheduleTrigger => ({
  type: "schedule",
  v: 1,
  cadence: "daily",
  time: "08:00",
  tz: "Europe/Berlin",
  ...overrides,
});

// Europe/Berlin 2026：3 月 29 日 02:00 CET → 03:00 CEST；10 月 25 日 03:00 CEST → 02:00 CET。
describe("nextFireAt", () => {
  it("春季切换前一天：08:00 CET = 07:00Z", () => {
    expect(nextFireAt(berlin(), at("2026-03-27T12:00:00Z"))).toEqual(at("2026-03-28T07:00:00Z"));
  });

  it("春季切换当天：08:00 CEST = 06:00Z", () => {
    expect(nextFireAt(berlin(), at("2026-03-28T12:00:00Z"))).toEqual(at("2026-03-29T06:00:00Z"));
  });

  it("秋季切换前一天：08:00 CEST = 06:00Z", () => {
    expect(nextFireAt(berlin(), at("2026-10-23T12:00:00Z"))).toEqual(at("2026-10-24T06:00:00Z"));
  });

  it("秋季切换当天：08:00 CET = 07:00Z", () => {
    expect(nextFireAt(berlin(), at("2026-10-24T12:00:00Z"))).toEqual(at("2026-10-25T07:00:00Z"));
  });

  it("落在跳变缺口（02:30 不存在）：顺延到 03:30 CEST", () => {
    const trigger = berlin({ time: "02:30" });
    expect(nextFireAt(trigger, at("2026-03-28T12:00:00Z"))).toEqual(at("2026-03-29T01:30:00Z"));
  });

  it("落在重复时段（02:30 出现两次）：取第一次（CEST）", () => {
    const trigger = berlin({ time: "02:30" });
    expect(nextFireAt(trigger, at("2026-10-24T12:00:00Z"))).toEqual(at("2026-10-25T00:30:00Z"));
  });

  it("西半球同理：America/New_York 3 月 8 日切 EDT", () => {
    const trigger = berlin({ tz: "America/New_York", time: "09:30" });
    expect(nextFireAt(trigger, at("2026-03-07T20:00:00Z"))).toEqual(at("2026-03-08T13:30:00Z"));
  });

  it("恰在触发时刻：取下一次（严格晚于 now）", () => {
    expect(nextFireAt(berlin(), at("2026-10-24T06:00:00Z"))).toEqual(at("2026-10-25T07:00:00Z"));
  });

  it("今天的时刻未到：取今天", () => {
    expect(nextFireAt(berlin(), at("2026-10-24T05:59:00Z"))).toEqual(at("2026-10-24T06:00:00Z"));
  });

  it("weekdays：周五之后跳过周末到周一", () => {
    // 2026-10-23 是周五。
    const trigger = berlin({ cadence: "weekdays" });
    expect(nextFireAt(trigger, at("2026-10-23T12:00:00Z"))).toEqual(at("2026-10-26T07:00:00Z"));
  });

  it("weekly：复盘员默认周日 20:00", () => {
    const trigger = berlin({ cadence: "weekly", weekday: 7, time: "20:00" });
    // 2026-10-24 周六 → 10-25 周日（已切 CET）20:00 = 19:00Z。
    expect(nextFireAt(trigger, at("2026-10-24T12:00:00Z"))).toEqual(at("2026-10-25T19:00:00Z"));
    // 周日 20:00 刚过 → 下周日。
    expect(nextFireAt(trigger, at("2026-10-25T19:00:00Z"))).toEqual(at("2026-11-01T19:00:00Z"));
  });

  it("时区日期与 UTC 日期不同：按本地日历算", () => {
    // UTC 周日 23:00 = 东京周一 08:00；weekdays 08:00 东京应该就在这一刻之后的下一个工作日。
    const trigger = berlin({ tz: "Asia/Tokyo", cadence: "weekdays" });
    expect(nextFireAt(trigger, at("2026-10-25T22:00:00Z"))).toEqual(at("2026-10-25T23:00:00Z"));
  });
});
