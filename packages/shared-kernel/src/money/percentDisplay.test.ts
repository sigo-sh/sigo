import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  formatPercent,
  formatRatioPercent,
  formatSignedPercent,
  percentToRatio,
  ratioToPercent,
} from "./percentDisplay";
import { withQuoteSign, withThousands } from "./quoteDisplay";

/**
 * formatPercent 是 quote 闸的**无量纲值出口**（ADR-0132 决策 5）。
 * 锁三件事：位数必填、方向 HALF_UP、输出是可被两个正交装饰继续加工的裸串。
 */

/** [入参, 位数, 期望值] —— 覆盖 .005 / .0005 边界 + 负数 + 零 + 大数。 */
type Case = readonly [string, number, string];

const CASES: readonly Case[] = [
  // 位数随场景变：资金费率 4 位、手续费率 3 位、涨跌幅 2 位、盘口占比 1 位、整数占比 0 位
  ["0.0125", 4, "0.0125"],
  ["0.0375", 3, "0.038"],
  ["12.345", 2, "12.35"],
  ["61.25", 1, "61.3"],
  ["61.5", 0, "62"],
  // HALF_UP 在 .5 上远离零（与镜像门同向；无提交语义，纯展示）
  ["1.005", 2, "1.01"],
  ["1.004", 2, "1.00"],
  ["-1.005", 2, "-1.01"],
  ["-1.004", 2, "-1.00"],
  // 零补足位数，不带号
  ["0", 2, "0.00"],
  // 大数不自带千分位（要千分位套 withThousands）
  ["1234.5678", 2, "1234.57"],
];

describe("formatPercent —— 无量纲值展示（HALF_UP，位数必填）", () => {
  it.each(CASES)("%s @ %i dp → %s", (input, decimals, expected) => {
    expect(formatPercent(input, decimals)).toBe(expected);
  });

  it("位数是必填参数（签名收两参，不给默认值把语义决策藏起来）", () => {
    expect(formatPercent.length).toBe(2);
  });

  it("方向是 HALF_UP 而非 FLOOR（与三个 FLOOR 门刻意不同：百分比不参与提交）", () => {
    expect(formatPercent("0.0375", 3)).toBe("0.038");
    expect(formatPercent("-0.0375", 3)).toBe("-0.038");
  });

  it("safeBN 守卫：非法串 / 空串 → 补足位数的零（不泄漏 NaN）", () => {
    expect(formatPercent("abc", 2)).toBe("0.00");
    expect(formatPercent("", 2)).toBe("0.00");
    expect(formatPercent("", 4)).toBe("0.0000");
  });

  it("接 string / number / BigNumber 三种 Numeric", () => {
    expect(formatPercent(12.345, 2)).toBe("12.35");
    expect(formatPercent(new BigNumber("12.345"), 2)).toBe("12.35");
  });

  it("输出是裸串：不带 % / 不带千分位（单位与分组由 callsite 决定）", () => {
    const formatted = formatPercent("1234.5678", 2);
    expect(formatted).not.toContain("%");
    expect(formatted).not.toContain(",");
  });

  it("与两个正交装饰可组合（千分位 / 带号）", () => {
    expect(withThousands(formatPercent("1234.5678", 2))).toBe("1,234.57");
    expect(withQuoteSign(formatPercent("12.345", 2), "12.345")).toBe("+12.35");
    expect(withQuoteSign(formatPercent("-12.345", 2), "-12.345")).toBe("-12.35");
  });
});

describe("formatSignedPercent —— 带符号展示（零按非负处理，SIGLA-1288）", () => {
  it.each([
    ["12.345", 2, "+12.35"],
    ["-12.345", 2, "-12.35"],
    ["0", 2, "+0.00"],
  ])("%s @ %i dp → %s", (input, decimals, expected) => {
    expect(formatSignedPercent(input, decimals)).toBe(expected);
  });

  it("与 withQuoteSign 的零语义刻意不同：withQuoteSign 零不带号", () => {
    expect(withQuoteSign(formatPercent("0", 2), "0")).toBe("0.00");
    expect(formatSignedPercent("0", 2)).toBe("+0.00");
  });

  it("可继续套 withThousands（大数分组）", () => {
    expect(withThousands(formatSignedPercent("1234.5678", 2))).toBe("+1,234.57");
  });

  it("负零（如 0 除以负数）也按非负展示，不因 isNegative() 恒真漏判", () => {
    const negativeZero = new BigNumber(0).dividedBy(-5);
    expect(negativeZero.isNegative()).toBe(true);
    expect(formatSignedPercent(negativeZero, 2)).toBe("+0.00");
  });
});

describe("formatRatioPercent —— 比率入参，内部 ×100（ADR-0331 §4）", () => {
  it.each([
    ["0.0125", 2, "1.25"],
    ["0.5", 0, "50"],
    ["1", 1, "100.0"],
    ["0.12345", 2, "12.35"],
    // 零：补足位数，不带号
    ["0", 2, "0.00"],
    // 负数：沿用 HALF_UP 远离零
    ["-0.5", 1, "-50.0"],
    ["-0.12345", 2, "-12.35"],
  ])("%s @ %i dp → %s", (input, decimals, expected) => {
    expect(formatRatioPercent(input, decimals)).toBe(expected);
  });

  it("BigNumber / number 入参同结果；×100 在 BigNumber 内，不吃浮点误差", () => {
    expect(formatRatioPercent(new BigNumber("0.07"), 2)).toBe("7.00");
    // 浮点 0.07 * 100 === 7.000000000000001
    expect(formatRatioPercent(0.07, 2)).toBe("7.00");
  });

  it("-0（0 除以负数）展示为 0.00，不带负号", () => {
    const negativeZero = new BigNumber(0).dividedBy(-5);
    expect(negativeZero.isNegative()).toBe(true);
    expect(formatRatioPercent(negativeZero, 2)).toBe("0.00");
  });

  it("safeBN 守卫：NaN / 非法串 / 空串 / null / undefined → 补足位数的零", () => {
    expect(formatRatioPercent(Number.NaN, 2)).toBe("0.00");
    expect(formatRatioPercent("abc", 2)).toBe("0.00");
    expect(formatRatioPercent("", 2)).toBe("0.00");
    expect(formatRatioPercent(null as unknown as string, 2)).toBe("0.00");
    expect(formatRatioPercent(undefined as unknown as string, 2)).toBe("0.00");
  });

  it("非有限值：safeBN 不拦 ±Infinity，原样透出（钉住现行为，别指望本函数兜底）", () => {
    expect(formatRatioPercent(Number.POSITIVE_INFINITY, 2)).toBe("Infinity");
    expect(formatRatioPercent(Number.NEGATIVE_INFINITY, 2)).toBe("-Infinity");
  });

  it("位数必填；与 formatPercent(ratio×100) 等价", () => {
    expect(formatRatioPercent.length).toBe(2);
    expect(formatRatioPercent("0.3333", 1)).toBe(formatPercent("33.33", 1));
  });
});

describe("ratioToPercent / percentToRatio —— 比率 ↔ 百分数值（不格式化）", () => {
  it("互为逆运算，保持 BigNumber 精度", () => {
    expect(ratioToPercent("0.0125").toFixed()).toBe("1.25");
    expect(percentToRatio("1.25").toFixed()).toBe("0.0125");
    expect(percentToRatio(ratioToPercent("0.3333")).toFixed()).toBe("0.3333");
  });

  it("非数值走 safeBN 守卫", () => {
    expect(ratioToPercent("").toFixed()).toBe("0");
    expect(percentToRatio("abc").toFixed()).toBe("0");
  });
});
