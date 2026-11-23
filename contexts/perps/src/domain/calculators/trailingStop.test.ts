import { describe, expect, it } from "vitest";

import {
  parseTrailingStopTriggerCondition,
  resolveTrailingRetracement,
  TRAILING_RETRACEMENT_PERCENT_MAX_DECIMALS,
  TRAILING_RETRACEMENT_PERCENT_PRESETS,
  trailingRetracementWire,
} from "./trailingStop";

describe("resolveTrailingRetracement", () => {
  it("percent 档解析成 pct 判别分支，原样保留用户串", () => {
    expect(resolveTrailingRetracement({ value: "20", unit: "percent" })).toEqual({
      kind: "percent",
      percent: "20",
    });
  });

  it("absolute 档解析成 px 判别分支", () => {
    expect(resolveTrailingRetracement({ value: "300", unit: "absolute" })).toEqual({
      kind: "absolute",
      priceDelta: "300",
    });
  });

  it.each([
    ["空串", ""],
    ["非数字（BigNumber 会得 NaN）", "abc"],
    ["零", "0"],
    ["负数", "-5"],
  ])("%s 判非法回 null", (_label, value) => {
    expect(resolveTrailingRetracement({ value, unit: "percent" })).toBeNull();
    expect(resolveTrailingRetracement({ value, unit: "absolute" })).toBeNull();
  });

  it("percent 档超过 wire 可表达的 4 位小数判非法（不静默四舍五入用户输入）", () => {
    expect(resolveTrailingRetracement({ value: "20.00001", unit: "percent" })).toBeNull();
    expect(resolveTrailingRetracement({ value: "20.0001", unit: "percent" })).toEqual({
      kind: "percent",
      percent: "20.0001",
    });
  });

  it("absolute 档不受 4 位小数约束（它是价差不是百分比）", () => {
    expect(resolveTrailingRetracement({ value: "0.000001", unit: "absolute" })).toEqual({
      kind: "absolute",
      priceDelta: "0.000001",
    });
  });
});

describe("trailingRetracementWire", () => {
  // 逐字取自 FINDINGS 变体 1：`"retracement":{"pct":"20.0000%"}`。
  it('percent → 带 % 后缀、恰好 4 位小数（不是 0.2、也不是 "20"）', () => {
    expect(trailingRetracementWire({ kind: "percent", percent: "20" })).toEqual({
      pct: "20.0000%",
    });
  });

  it("percent 小数位补齐到 4 位", () => {
    expect(trailingRetracementWire({ kind: "percent", percent: "5.5" })).toEqual({
      pct: "5.5000%",
    });
  });

  // 逐字取自 FINDINGS 变体 2：`"retracement":{"px":"300"}`。
  it("absolute → 裸串，不补零、不带单位", () => {
    expect(trailingRetracementWire({ kind: "absolute", priceDelta: "300" })).toEqual({
      px: "300",
    });
  });

  it("absolute 归一掉指数记法与冗余零（BigNumber 十进制定点）", () => {
    expect(trailingRetracementWire({ kind: "absolute", priceDelta: "1e2" })).toEqual({ px: "100" });
    expect(trailingRetracementWire({ kind: "absolute", priceDelta: "0300.50" })).toEqual({
      px: "300.5",
    });
  });
});

describe("parseTrailingStopTriggerCondition", () => {
  // 逐字取自 testnet 实测抓包（`window.__hlTap`，channel `openOrders`）。
  it('未激活「above」→ pending，取 activation 价与回撤%（不管末尾 "best waiting"）', () => {
    const parsed = parseTrailingStopTriggerCondition(
      "Activation above 2800, retracement 10%, best waiting",
    );
    expect(parsed?.state).toBe("pending");
    if (parsed?.state === "pending") {
      expect(parsed.activationPrice.toFixed()).toBe("2800");
      expect(parsed.retracementPercent.toFixed()).toBe("10");
    }
  });

  it("未激活「below」→ pending，取 activation 价与回撤%", () => {
    const parsed = parseTrailingStopTriggerCondition(
      "Activation below 2000, retracement 10%, best waiting",
    );
    expect(parsed?.state).toBe("pending");
    if (parsed?.state === "pending") {
      expect(parsed.activationPrice.toFixed()).toBe("2000");
      expect(parsed.retracementPercent.toFixed()).toBe("10");
    }
  });

  it("已激活「immediate」→ active，取回撤% + best 追踪价（best 供 tooltip 用，主展示位另拿 triggerPx）", () => {
    const parsed = parseTrailingStopTriggerCondition(
      "Activation immediate, retracement 10%, best 2453.7",
    );
    expect(parsed?.state).toBe("active");
    if (parsed?.state === "active") {
      expect(parsed.retracementPercent.toFixed()).toBe("10");
      expect(parsed.bestPrice.toFixed()).toBe("2453.7");
    }
  });

  it("HL 改了文案格式（解析不上）→ null，调用方兜底原串直出", () => {
    expect(parseTrailingStopTriggerCondition("N/A")).toBeNull();
    expect(parseTrailingStopTriggerCondition("Price below 1800")).toBeNull();
    expect(parseTrailingStopTriggerCondition("")).toBeNull();
  });
});

describe("常量", () => {
  it("percent 档快捷值 = 官方表单的 5% / 10%", () => {
    expect(TRAILING_RETRACEMENT_PERCENT_PRESETS).toEqual(["5", "10"]);
  });

  it("wire 的百分比小数位是 4", () => {
    expect(TRAILING_RETRACEMENT_PERCENT_MAX_DECIMALS).toBe(4);
  });
});
