import { describe, expect, test } from "vitest";

import {
  canonicalTwapRunningTimeFields,
  carryTwapRunningTimeDraft,
  parseTwapRunningTime,
  splitTwapRunningTime,
  TWAP_MAX_MINUTES,
  TWAP_MIN_MINUTES,
} from "./twapRunningTime";

const fields = (days: string, hours: string, minutes: string) => ({ days, hours, minutes });

describe("TWAP Running Time", () => {
  test("边界常量：闭区间 [5, 10080] 分钟", () => {
    expect(TWAP_MIN_MINUTES).toBe(5);
    expect(TWAP_MAX_MINUTES).toBe(10_080);
  });

  test("三格相加为总分钟数", () => {
    expect(parseTwapRunningTime(fields("1", "2", "3")).totalMinutes).toBe(1440 + 120 + 3);
  });

  test("空、非数字、负数都按 0 计", () => {
    expect(parseTwapRunningTime(fields("", "abc", "-5")).totalMinutes).toBe(0);
    expect(parseTwapRunningTime(fields("", "abc", "30")).totalMinutes).toBe(30);
  });

  test.each([
    ["4m 非法", fields("", "", "4"), 4, false],
    ["5m 合法", fields("", "", "5"), 5, true],
    ["10079m 合法（6d 23h 59m）", fields("6", "23", "59"), 10_079, true],
    ["10080m 合法（7d）", fields("7", "", ""), 10_080, true],
    ["10081m 非法（7d 1m）", fields("7", "", "1"), 10_081, false],
    ["空非法", fields("", "", ""), 0, false],
    ["0 非法", fields("0", "0", "0"), 0, false],
  ])("%s", (_, input, totalMinutes, valid) => {
    expect(parseTwapRunningTime(input)).toMatchObject({ totalMinutes, valid });
  });

  test("10000h 非法且不截断、不夹取", () => {
    expect(parseTwapRunningTime(fields("", "10000", ""))).toMatchObject({
      totalMinutes: 600_000,
      valid: false,
    });
  });

  describe("规范拆分（供组级进位）", () => {
    test("99m → 1h 39m", () => {
      const rt = parseTwapRunningTime(fields("", "", "99"));
      expect(rt.parts).toEqual({ days: 0, hours: 1, minutes: 39 });
      expect(canonicalTwapRunningTimeFields(rt)).toEqual(fields("", "1", "39"));
    });

    test("100h → 4d 4h", () => {
      const rt = parseTwapRunningTime(fields("", "100", ""));
      expect(rt.parts).toEqual({ days: 4, hours: 4, minutes: 0 });
      expect(canonicalTwapRunningTimeFields(rt)).toEqual(fields("4", "4", ""));
    });

    test.each([
      fields("", "", "99"),
      fields("", "100", ""),
      fields("1", "25", "61"),
      fields("", "10000", ""),
      fields("", "", "30"),
      fields("", "", ""),
    ])("拆分前后总分钟数相等：%o", (input) => {
      const before = parseTwapRunningTime(input);
      const after = parseTwapRunningTime(canonicalTwapRunningTimeFields(before));
      expect(after.totalMinutes).toBe(before.totalMinutes);
      expect(after.valid).toBe(before.valid);
    });

    test("已规范的三格拆分后原样不变", () => {
      const rt = parseTwapRunningTime(fields("", "", "30"));
      expect(canonicalTwapRunningTimeFields(rt)).toEqual(fields("", "", "30"));
    });

    test("总分钟为 0 时三格全空", () => {
      expect(canonicalTwapRunningTimeFields(parseTwapRunningTime(fields("0", "", "")))).toEqual(
        fields("", "", ""),
      );
    });
  });

  describe("草稿组级进位（SIGLA-907）", () => {
    const draft = (d: string, h: string, m: string) => ({
      side: "buy",
      twapRunningDays: d,
      twapRunningHours: h,
      twapRunningMinutes: m,
    });

    test("三格换成规范拆分，其余字段原样", () => {
      expect(carryTwapRunningTimeDraft(draft("", "", "99"))).toEqual(draft("", "1", "39"));
    });

    test("已是规范形时返回原引用", () => {
      const current = draft("4", "4", "");
      expect(carryTwapRunningTimeDraft(current)).toBe(current);
    });
  });

  describe("总分钟数拆分（确认页回显冻结的 m）", () => {
    test.each([
      [30, { days: 0, hours: 0, minutes: 30 }],
      [99, { days: 0, hours: 1, minutes: 39 }],
      [6000, { days: 4, hours: 4, minutes: 0 }],
      [TWAP_MAX_MINUTES, { days: 7, hours: 0, minutes: 0 }],
      [0, { days: 0, hours: 0, minutes: 0 }],
      [-5, { days: 0, hours: 0, minutes: 0 }],
    ])("%i 分钟 → %o", (total, parts) => {
      expect(splitTwapRunningTime(total)).toEqual(parts);
    });

    test("与三格解析的 parts 同一口径", () => {
      const rt = parseTwapRunningTime(fields("1", "25", "61"));
      expect(splitTwapRunningTime(rt.totalMinutes)).toEqual(rt.parts);
    });
  });
});
