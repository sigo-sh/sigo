import { describe, expect, it } from "vitest";

import {
  ATTACHED_TPSL_MAX_SLIPPAGE_BPS,
  clampMaxSlippageBps,
  CLOSE_POSITION_MAX_SLIPPAGE_BPS,
  DEFAULT_MAX_SLIPPAGE_BPS,
  effectiveMarketSlippageRate,
  MARKET_TPSL_MAX_SLIPPAGE_BPS,
  maxSlippageBpsToPercent,
  normalizeMaxSlippagePercentInput,
  percentToMaxSlippageBps,
  POSITION_TPSL_MAX_SLIPPAGE_BPS,
  TRIGGER_MARKET_MAX_SLIPPAGE_BPS,
} from "./HyperliquidSlippagePolicy";

describe("HL 固定滑点上限", () => {
  it("对齐官方实测值", () => {
    expect(DEFAULT_MAX_SLIPPAGE_BPS).toBe(800);
    expect(TRIGGER_MARKET_MAX_SLIPPAGE_BPS).toBe(1000);
    expect(CLOSE_POSITION_MAX_SLIPPAGE_BPS).toBe(800);
    expect(ATTACHED_TPSL_MAX_SLIPPAGE_BPS).toBe(1000);
    expect(POSITION_TPSL_MAX_SLIPPAGE_BPS).toBe(1000);
    expect(MARKET_TPSL_MAX_SLIPPAGE_BPS).toBe(POSITION_TPSL_MAX_SLIPPAGE_BPS);
  });
});

describe("clampMaxSlippageBps", () => {
  it("夹到 0.01%–100% 用户偏好区间；低于下界（0 / 负数，旧 bug 存档）回落默认 8%", () => {
    expect(clampMaxSlippageBps(1)).toBe(1);
    expect(clampMaxSlippageBps(0)).toBe(DEFAULT_MAX_SLIPPAGE_BPS);
    expect(clampMaxSlippageBps(0.9)).toBe(DEFAULT_MAX_SLIPPAGE_BPS);
    expect(clampMaxSlippageBps(-5)).toBe(DEFAULT_MAX_SLIPPAGE_BPS);
    expect(clampMaxSlippageBps(10_000)).toBe(10_000);
    expect(clampMaxSlippageBps(99_999)).toBe(10_000);
    expect(clampMaxSlippageBps(Number.POSITIVE_INFINITY)).toBe(10_000);
    expect(clampMaxSlippageBps(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_MAX_SLIPPAGE_BPS);
    expect(clampMaxSlippageBps(800)).toBe(800);
  });

  it("非整数向下取整、NaN 回落默认", () => {
    expect(clampMaxSlippageBps(800.9)).toBe(800);
    expect(clampMaxSlippageBps(Number.NaN)).toBe(DEFAULT_MAX_SLIPPAGE_BPS);
  });
});

describe("百分比 ↔ bps", () => {
  it("bps → 官方两位小数口径", () => {
    expect(maxSlippageBpsToPercent(800)).toBe("8.00");
    expect(maxSlippageBpsToPercent(1)).toBe("0.01");
    expect(maxSlippageBpsToPercent(1000)).toBe("10.00");
    expect(maxSlippageBpsToPercent(10_000)).toBe("100.00");
  });

  it("输入串 → bps", () => {
    expect(percentToMaxSlippageBps("8")).toBe(800);
    expect(percentToMaxSlippageBps("8.00")).toBe(800);
    expect(percentToMaxSlippageBps("0.5")).toBe(50);
    expect(percentToMaxSlippageBps("12.345")).toBe(1234);
    expect(percentToMaxSlippageBps("300")).toBe(10_000);
  });

  it("下界 0.01%：规整后为 0 bps 的输入拒收（官方拒 0），0.01 接受为 1 bps", () => {
    expect(percentToMaxSlippageBps("0")).toBeNull();
    expect(percentToMaxSlippageBps("0.00")).toBeNull();
    expect(percentToMaxSlippageBps("0.001")).toBeNull();
    expect(percentToMaxSlippageBps("0.01")).toBe(1);
    expect(percentToMaxSlippageBps("0.019")).toBe(1);
  });

  it("空 / 非法 / 负输入 → null（不臆造值）", () => {
    expect(percentToMaxSlippageBps("")).toBeNull();
    expect(percentToMaxSlippageBps("abc")).toBeNull();
    expect(percentToMaxSlippageBps("-3")).toBeNull();
  });
});

describe("effectiveMarketSlippageRate", () => {
  it("buy 使用完整用户偏好，sell 最高只使用 70%", () => {
    expect(effectiveMarketSlippageRate("buy", 10_000).toString()).toBe("1");
    expect(effectiveMarketSlippageRate("sell", 10_000).toString()).toBe("0.7");
    expect(effectiveMarketSlippageRate("sell", 6_999).toString()).toBe("0.6999");
  });

  it("低于下界（0 bps）按默认 8% 处理，不产出保护价 = mid 的单", () => {
    expect(effectiveMarketSlippageRate("buy", 0).toString()).toBe("0.08");
    expect(effectiveMarketSlippageRate("sell", 0).toString()).toBe("0.08");
    expect(effectiveMarketSlippageRate("buy", 1).toString()).toBe("0.0001");
  });
});

describe("normalizeMaxSlippagePercentInput", () => {
  it.each([
    ["150", "100.00"],
    ["100.01", "100.00"],
    ["12.34", "12.34"],
    ["12.", "12."],
    ["", ""],
  ])("%s → %s", (input, expected) => {
    expect(normalizeMaxSlippagePercentInput(input)).toBe(expected);
  });

  it.each(["abc", "-1", "1e2", "0.5abc"])("拒绝非法编辑串 %s", (input) => {
    expect(normalizeMaxSlippagePercentInput(input)).toBeNull();
  });

  it("超过两位小数整拒、不截断（SIGLA-1314：粘贴 1.234 值不变，不再静默变成 1.23）", () => {
    expect(normalizeMaxSlippagePercentInput("12.345")).toBeNull();
    expect(normalizeMaxSlippagePercentInput("1.234")).toBeNull();
  });
});
