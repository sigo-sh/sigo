import { describe, expect, it } from "vitest";

import { projectUnderlyingPricePoint } from "./UnderlyingPricePoint";

describe("projectUnderlyingPricePoint", () => {
  it("e18 定点串 → 标的价（÷1e18），全程 BigNumber", () => {
    const point = projectUnderlyingPricePoint({
      timestampMs: 1784612379000,
      fullAccuracyValue: "65519049110000000000000",
      value: "65519.04911",
    });
    expect(point?.timestampMs).toBe(1784612379000);
    expect(point?.price.toFixed()).toBe("65519.04911");
  });

  it("🔴 定点串优先于浮点——两者不一致时取定点（D10 金融算术硬规则）", () => {
    // 蓄意让两个字段矛盾：真取错了字段，断言会直接指出来。
    const point = projectUnderlyingPricePoint({
      timestampMs: 1,
      fullAccuracyValue: "1000000000000000000", // = 1
      value: "999", // 若被优先取用则是 999
    });
    expect(point?.price.toFixed()).toBe("1");
  });

  it("小数标的（XRP/DOGE 一类）不丢精度", () => {
    // 实测值：doge/usd 的 e18 定点。
    const point = projectUnderlyingPricePoint({
      timestampMs: 1,
      fullAccuracyValue: "72720733571075110",
      value: "0.0727207335710751",
    });
    expect(point?.price.toFixed()).toBe("0.07272073357107511");
  });

  it("回填点（无定点串）退浮点——已知的精度分层", () => {
    const point = projectUnderlyingPricePoint({
      timestampMs: 1784612319000,
      fullAccuracyValue: null,
      value: "65514.95046",
    });
    expect(point?.price.toFixed()).toBe("65514.95046");
  });

  it("两个来源皆缺 / 皆非法 → null（调用方丢点，不崩）", () => {
    expect(
      projectUnderlyingPricePoint({ timestampMs: 1, fullAccuracyValue: null, value: null }),
    ).toBeNull();
    // 防 BigNumber("abc") = NaN 静默流进图轴。
    expect(
      projectUnderlyingPricePoint({ timestampMs: 1, fullAccuracyValue: "abc", value: null }),
    ).toBeNull();
  });

  it("定点串非法时退浮点，而不是整点丢弃", () => {
    const point = projectUnderlyingPricePoint({
      timestampMs: 1,
      fullAccuracyValue: "not-a-number",
      value: "42",
    });
    expect(point?.price.toFixed()).toBe("42");
  });
});
