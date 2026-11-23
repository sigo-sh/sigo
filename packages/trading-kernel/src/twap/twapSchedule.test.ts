import { describe, expect, test } from "vitest";

import {
  computeTwapSchedule,
  estimateTwapSuborders,
  TWAP_MIN_SUBORDER_NOTIONAL,
  TWAP_SUBORDER_INTERVAL_SECONDS,
} from "./twapSchedule";

describe("estimateTwapSuborders（官方客户端 estimate）", () => {
  test("常量：子单间隔 30 秒、每子单最小名义值 10", () => {
    expect(TWAP_SUBORDER_INTERVAL_SECONDS).toBe(30);
    expect(TWAP_MIN_SUBORDER_NOTIONAL).toBe(10);
  });

  // 官方 spike 样本：size=50，px≈4.6024，UI Size per Suborder 逐一对拍。
  test.each([
    [1, 3, "16.67"],
    [2, 5, "10.00"],
    [3, 7, "7.14"],
    [4, 9, "5.56"],
    [5, 11, "4.55"],
    [10, 21, "2.38"],
    [30, 61, "2.17"],
  ])("%i 分钟 → %i 片、每片 %s", (totalMinutes, numberOfOrders, sizePerSuborder) => {
    const estimate = estimateTwapSuborders({ totalMinutes, size: "50", price: "4.6024" });
    expect(estimate.numberOfOrders).toBe(numberOfOrders);
    expect(estimate.sizePerSuborder.toFixed(2)).toBe(sizePerSuborder);
  });

  test("负时长按 0 计：只有起点一片，不除零", () => {
    const estimate = estimateTwapSuborders({ totalMinutes: -1, size: "50", price: "4.6024" });
    expect(estimate.numberOfOrders).toBe(1);
    expect(estimate.sizePerSuborder.toFixed()).toBe("50");
  });

  test("总量本身低于 10 名义值时封顶在总量", () => {
    expect(
      estimateTwapSuborders({
        totalMinutes: 30,
        size: "0.05",
        price: "71.48",
      }).sizePerSuborder.toFixed(),
    ).toBe("0.05");
  });

  test("缺价格时退回裸均分", () => {
    expect(
      estimateTwapSuborders({ totalMinutes: 30, size: "100" }).sizePerSuborder.toFixed(4),
    ).toBe("1.6393");
  });

  test("非数字 size / price 不污染派生", () => {
    expect(
      estimateTwapSuborders({
        totalMinutes: 30,
        size: "abc",
        price: "abc",
      }).sizePerSuborder.toFixed(),
    ).toBe("0");
  });
});

describe("computeTwapSchedule（非法时长照常估算）", () => {
  test("合法时长：总分钟 + 子单估算", () => {
    const s = computeTwapSchedule(
      { days: "", hours: "", minutes: "30" },
      { size: "1.5", price: "71.48" },
    );
    expect(s).toMatchObject({ totalMinutes: 30, valid: true, numberOfOrders: 61 });
    expect(s.sizePerSuborder.toFixed(4)).toBe("0.1399");
  });

  test("非法时长：valid=false 但仍产出估算值（官方同式）", () => {
    const s = computeTwapSchedule(
      { days: "", hours: "", minutes: "4" },
      { size: "10", price: "71.48" },
    );
    expect(s).toMatchObject({ totalMinutes: 4, valid: false, numberOfOrders: 9 });
    expect(s.sizePerSuborder.toFixed(4)).toBe("1.1111");
  });

  test("三格全空：0 分钟、1 片、valid=false，子单量 = min(总量, 10÷价)", () => {
    const s = computeTwapSchedule(
      { days: "", hours: "", minutes: "" },
      { size: "10", price: "71.48" },
    );
    expect(s).toMatchObject({ totalMinutes: 0, valid: false, numberOfOrders: 1 });
    expect(s.sizePerSuborder.toFixed()).toBe("10");
  });

  test("缺 size 时子单量为 0", () => {
    expect(
      computeTwapSchedule({ days: "", hours: "", minutes: "30" }).sizePerSuborder.toFixed(),
    ).toBe("0");
  });
});
