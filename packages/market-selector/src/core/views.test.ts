import { describe, expect, it } from "vitest";

import { columnsForView, sortColumnOf, sortPresetForColumnClick } from "./views";

describe("表头即排序预设", () => {
  it("24h 涨跌表头在 gainers / losers 之间切换，其他预设点它先进 gainers", () => {
    expect(sortPresetForColumnClick("change24h", "gainers")).toBe("losers");
    expect(sortPresetForColumnClick("change24h", "losers")).toBe("gainers");
    expect(sortPresetForColumnClick("change24h", "volume")).toBe("gainers");
  });

  it("成交额 / OI 表头直接选中对应预设，不可排序的列返回 null", () => {
    expect(sortPresetForColumnClick("volume24h", "gainers")).toBe("volume");
    expect(sortPresetForColumnClick("openInterest", "volume")).toBe("openInterest");
    expect(sortPresetForColumnClick("lastPrice", "volume")).toBeNull();
    expect(sortPresetForColumnClick("market", "volume")).toBeNull();
  });

  it("预设 → 高亮列", () => {
    expect(sortColumnOf("volume")).toBe("volume24h");
    expect(sortColumnOf("gainers")).toBe("change24h");
    expect(sortColumnOf("losers")).toBe("change24h");
    expect(sortColumnOf("openInterest")).toBe("openInterest");
  });
});

describe("Outcome 列模板", () => {
  it("读模型有到期字段才出 Expiry 列", () => {
    expect(columnsForView("outcome", { outcomeExpiry: true }).at(-1)).toBe("expiry");
    expect(columnsForView("outcome")).not.toContain("expiry");
  });
});

describe("列模板引用稳定（ADR-0151 决策 1）", () => {
  it("同一视图每次交回同一数组，壳的行组件据此跳过重渲", () => {
    for (const view of [
      "all",
      "favorites",
      "search",
      "crypto",
      "tradfi",
      "spot",
      "outcome",
    ] as const) {
      expect(columnsForView(view)).toBe(columnsForView(view));
    }
    expect(columnsForView("outcome", { outcomeExpiry: true })).toBe(
      columnsForView("outcome", { outcomeExpiry: true }),
    );
  });
});
