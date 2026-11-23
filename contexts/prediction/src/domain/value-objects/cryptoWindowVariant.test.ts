import { describe, expect, it } from "vitest";

import { isAllowedWindowVariant, windowVariantForCadence } from "./cryptoWindowVariant";

describe("windowVariantForCadence", () => {
  it.each([
    ["5M", "fiveminute"],
    ["1H", "hourly"],
    ["daily", "daily"],
  ])("%s → %s", (cadence, variant) => {
    expect(windowVariantForCadence(cadence)).toBe(variant);
  });

  it("🔴 15M → `fifteen`，**不是** `fifteenminute`", () => {
    // 这条不是拼写洁癖，是金融正确性闸。实测（2026-07-21，同一个 15m 窗口）：
    //   variant=fifteen        → {openPrice: 65869.34813, closePrice: null,     completed:false, incomplete:true}  ← 直播态，自洽
    //   variant=fifteenminute  → {openPrice: 65913,       closePrice: 65922.86, completed:false, incomplete:true}  ← 另一组数，且自相矛盾
    // 上游对未知 variant **返 200 不返 400** ⇒ 写错的失败模式是「静默返回看起来像数据的错数据」，
    // 用户会照着一条错的 Price to Beat 参考线做交易判断。
    expect(windowVariantForCadence("15M")).toBe("fifteen");
    expect(windowVariantForCadence("15M")).not.toBe("fifteenminute");
  });

  it("认不出的 cadence → null（**不回退默认值**，宁可显 `—` 也不给错的锚）", () => {
    expect(windowVariantForCadence("4h")).toBeNull(); // 该端点不支持 4h
    expect(windowVariantForCadence("weekly")).toBeNull();
    expect(windowVariantForCadence(null)).toBeNull();
  });
});

describe("isAllowedWindowVariant", () => {
  it("白名单内放行", () => {
    for (const v of ["fiveminute", "fifteen", "hourly", "daily"]) {
      expect(isAllowedWindowVariant(v)).toBe(true);
    }
  });

  it("🔴 白名单外一律拒——代理不做开放转发器（SSRF）", () => {
    expect(isAllowedWindowVariant("fifteenminute")).toBe(false); // 上游会 200 + 错数据
    expect(isAllowedWindowVariant("bogus")).toBe(false);
    expect(isAllowedWindowVariant("")).toBe(false);
    expect(isAllowedWindowVariant("../../etc/passwd")).toBe(false);
  });
});
