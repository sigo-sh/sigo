import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  clampPriceToTick,
  filledFraction,
  isLimitCentsInputWithinTickPrecision,
  isPriceOnTick,
  orderCost,
  payoutIfWin,
  roundPriceToTick,
  sharesFromAmount,
} from "./orderMath";

describe("orderMath", () => {
  it("orderCost：shares × 价（十进制精确，不走 float）", () => {
    // 0.1 + 0.2 类 float 陷阱的下单版：33 × 0.62 在 float 下是 20.459999999999997
    expect(orderCost("33", "0.62").toString()).toBe("20.46");
    expect(orderCost(new BigNumber("1250"), "0.0135").toString()).toBe("16.875");
  });

  it("sharesFromAmount：金额 ÷ 价", () => {
    expect(sharesFromAmount("20.46", "0.62").toString()).toBe("33");
    expect(sharesFromAmount("100", "0.4").toString()).toBe("250");
  });

  it("sharesFromAmount：价 ≤ 0 → 0（防除零泄漏 Infinity 进 UI）", () => {
    expect(sharesFromAmount("100", "0").toString()).toBe("0");
    expect(sharesFromAmount("100", "-0.5").toString()).toBe("0");
  });

  it("payoutIfWin：赢家每股结算 $1", () => {
    expect(payoutIfWin("33").toString()).toBe("33");
  });

  it("filledFraction：已成交 ÷ 原始量", () => {
    expect(filledFraction("320", "800").toString()).toBe("0.4");
    expect(filledFraction("0", "1000").toString()).toBe("0");
    expect(filledFraction("1500", "1500").toString()).toBe("1");
  });

  it("filledFraction：原始量 ≤ 0 → 0（防除零，不泄漏 NaN/Infinity）", () => {
    expect(filledFraction("0", "0").toString()).toBe("0");
    expect(filledFraction("10", "0").toString()).toBe("0");
  });

  it("filledFraction：matched > original 如实透出（不静默夹 1，掩盖数据反常）", () => {
    expect(filledFraction("1200", "1000").toString()).toBe("1.2");
  });

  it("roundPriceToTick：就近对齐到 per-market tick 网格", () => {
    expect(roundPriceToTick("0.6234", "0.01").toString()).toBe("0.62");
    expect(roundPriceToTick("0.6254", "0.01").toString()).toBe("0.63");
    expect(roundPriceToTick("0.62345", "0.001").toString()).toBe("0.623");
  });

  it("roundPriceToTick：认 0.0025 这类非常规 tick（官方 SDK 类型没覆盖但真实存在）", () => {
    expect(roundPriceToTick("0.6234", "0.0025").toString()).toBe("0.6225");
    expect(roundPriceToTick("0.624", "0.0025").toString()).toBe("0.625");
  });

  it("roundPriceToTick：越界夹回 [tick, 1 − tick]", () => {
    expect(roundPriceToTick("0", "0.01").toString()).toBe("0.01");
    expect(roundPriceToTick("1", "0.01").toString()).toBe("0.99");
    expect(roundPriceToTick("1.5", "0.001").toString()).toBe("0.999");
  });

  it("roundPriceToTick：tick ≤ 0（未到位）→ 原样返回，不臆造网格", () => {
    expect(roundPriceToTick("0.6234", "0").toString()).toBe("0.6234");
  });

  it("clampPriceToTick：区间内原样、区间外夹回", () => {
    expect(clampPriceToTick("0.5", "0.01").toString()).toBe("0.5");
    expect(clampPriceToTick("0.001", "0.01").toString()).toBe("0.01");
    expect(clampPriceToTick("0.999", "0.01").toString()).toBe("0.99");
  });

  it("isPriceOnTick：网格上且区间内才为真", () => {
    expect(isPriceOnTick("0.62", "0.01")).toBe(true);
    expect(isPriceOnTick("0.625", "0.01")).toBe(false);
    expect(isPriceOnTick("0.625", "0.0025")).toBe(true);
    expect(isPriceOnTick("0", "0.01")).toBe(false);
    expect(isPriceOnTick("1", "0.01")).toBe(false);
    expect(isPriceOnTick("0.62", "0")).toBe(false);
  });

  it("isLimitCentsInputWithinTickPrecision：tick 1¢ → 美分文本不许带小数", () => {
    expect(isLimitCentsInputWithinTickPrecision("62", "0.01")).toBe(true);
    expect(isLimitCentsInputWithinTickPrecision("62.", "0.01")).toBe(true);
    expect(isLimitCentsInputWithinTickPrecision("62.3", "0.01")).toBe(false);
  });

  it("isLimitCentsInputWithinTickPrecision：0.0025 tick → 美分文本许 2 位小数（不要求落网格）", () => {
    // 62.34¢ 精度合法（2 位小数）但不在 0.0025 网格上——网格判定留给提交期 isPriceOnTick。
    expect(isLimitCentsInputWithinTickPrecision("62.34", "0.0025")).toBe(true);
    expect(isLimitCentsInputWithinTickPrecision("62.345", "0.0025")).toBe(false);
    expect(isPriceOnTick("0.6234", "0.0025")).toBe(false);
  });

  it("isLimitCentsInputWithinTickPrecision：tick 未知（null）→ 闸不生效", () => {
    expect(isLimitCentsInputWithinTickPrecision("62.345678", null)).toBe(true);
  });

  it("isLimitCentsInputWithinTickPrecision：tick ≤ 0（脏值）→ 闸不生效，不臆造精度", () => {
    expect(isLimitCentsInputWithinTickPrecision("62.345678", "0")).toBe(true);
  });

  it("脏输入经 safeBN 兜底 0（不泄漏 NaN）", () => {
    expect(orderCost("abc", "0.62").toString()).toBe("0");
    expect(sharesFromAmount("abc", "0.62").toString()).toBe("0");
    expect(payoutIfWin("").toString()).toBe("0");
  });
});
