/**
 * pUSD 单位换算——**提现路径上钱的精度边界**（ADR-0082 决策 14）。
 *
 * 为什么这条必须在纯函数层测：它是「屏幕上写 10.5，链上转出去多少」之间**唯一**的一步换算，
 * 而它的失败模式是**静默的**（转的钱和填的数不一样，没有任何一层会报错）。
 * 往返不掉精度这条尤其关键——「Max 提全额」的正确性完全落在它身上。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { pusdUnitsToBalance, sanitizePusdInput, toPusdBaseUnits } from "./pusd";

describe("sanitizePusdInput", () => {
  it("只留数字与一个小数点", () => {
    expect(sanitizePusdInput("12a.3b4")).toBe("12.34");
    expect(sanitizePusdInput("1.2.3")).toBe("1.23");
    expect(sanitizePusdInput("-5")).toBe("5");
  });

  it("小数最多 6 位（pUSD 精度，常量只有一份）", () => {
    expect(sanitizePusdInput("1.1234567")).toBe("1.123456");
    expect(sanitizePusdInput("1.123456")).toBe("1.123456");
  });

  it("正在打字的中间态原样放行（输入卫生 ≠ 校验）", () => {
    expect(sanitizePusdInput("")).toBe("");
    expect(sanitizePusdInput(".")).toBe(".");
    expect(sanitizePusdInput("0.")).toBe("0.");
  });
});

describe("toPusdBaseUnits", () => {
  it("整数 / 小数按 6 位定点放大", () => {
    expect(toPusdBaseUnits("1")).toBe(1_000_000n);
    expect(toPusdBaseUnits("0.5")).toBe(500_000n);
    expect(toPusdBaseUnits("10.25")).toBe(10_250_000n);
    expect(toPusdBaseUnits("0")).toBe(0n);
  });

  it("恰好 6 位小数不掉最后一位（边界）", () => {
    expect(toPusdBaseUnits("0.000001")).toBe(1n);
    expect(toPusdBaseUnits("1.234567")).toBe(1_234_567n);
  });

  it("🔴 超出 6 位一律截断而非四舍五入——多转出去的那一份是用户的钱", () => {
    expect(toPusdBaseUnits("1.2345678")).toBe(1_234_567n);
    // 0.9999999 四舍五入会变成 1.000000（多转），截断给 0.999999。
    expect(toPusdBaseUnits("0.9999999")).toBe(999_999n);
    // 小到 6 位以下 → 0（诚实：链上转不出这个量）。
    expect(toPusdBaseUnits("0.0000001")).toBe(0n);
  });

  it("🔴 全额往返不掉精度（Max 按钮的正确性全落在这条上）", () => {
    for (const raw of ["1000", "1000.123456", "12689119.11", "0.000001"]) {
      const balance = pusdUnitsToBalance(toPusdBaseUnits(raw).toString());
      expect(balance.toFixed()).toBe(new BigNumber(raw).toFixed());
    }
  });

  it("🔴 大额不走 Number（53 位有效位放不下的量仍精确）", () => {
    // 12,689,119.11 pUSD（实测 whale 账户）→ 12689119110000 基础单位。
    expect(toPusdBaseUnits("12689119.11")).toBe(12_689_119_110_000n);
    // 远超双精度整数上限的量：只要 BigNumber 全程，就一位不差。
    expect(toPusdBaseUnits("99999999999999.999999")).toBe(99_999_999_999_999_999_999n);
  });

  it('🔴 `"abc"` → NaN 防线：在这里炸，而不是让 BigInt(NaN) 抛一句看不懂的 SyntaxError', () => {
    expect(() => toPusdBaseUnits("abc")).toThrow(RangeError);
    expect(() => toPusdBaseUnits("")).toThrow(RangeError);
    expect(() => toPusdBaseUnits("-1")).toThrow(RangeError);
  });
});
