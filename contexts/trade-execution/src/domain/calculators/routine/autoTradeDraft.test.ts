import { describe, expect, it } from "vitest";

import { autoTradeBudgetError, autoTradeDraftOf, autoTradeOf } from "./autoTradeDraft";

describe("autoTradeDraft", () => {
  it("关着：不校验预算，提交 null", () => {
    expect(autoTradeBudgetError({ enabled: false, budget: "abc" })).toBeNull();
    expect(autoTradeOf({ enabled: false, budget: "abc" })).toBeNull();
  });

  it("开着：预算必填、非数字 / 负数 / 科学计数非法，[$10, $10,000,000] 之外越界", () => {
    expect(autoTradeBudgetError({ enabled: true, budget: "" })).toBe("invalid");
    expect(autoTradeBudgetError({ enabled: true, budget: "1e3" })).toBe("invalid");
    expect(autoTradeBudgetError({ enabled: true, budget: "-20" })).toBe("invalid");
    // 前导零服务端不收：前端同样判非法，免得表单可提交、请求回 400
    expect(autoTradeBudgetError({ enabled: true, budget: "007" })).toBe("invalid");
    expect(autoTradeBudgetError({ enabled: true, budget: "9.99" })).toBe("below_min");
    expect(autoTradeBudgetError({ enabled: true, budget: "10000000.01" })).toBe("above_max");
    expect(autoTradeOf({ enabled: true, budget: "9" })).toBeUndefined();
  });

  it("合法：规范化去尾零", () => {
    expect(autoTradeOf({ enabled: true, budget: " 250.50 " })).toEqual({ budgetUsd: "250.5" });
  });

  it("现值 → 草稿", () => {
    expect(autoTradeDraftOf(null)).toEqual({ enabled: false, budget: "" });
    expect(autoTradeDraftOf({ budgetUsd: "500" })).toEqual({ enabled: true, budget: "500" });
  });
});
