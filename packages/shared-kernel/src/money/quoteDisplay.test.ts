import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_NUMBER_FORMAT, NUMBER_FORMATS, numberFormatConfig } from "../number/numberFormat";
import {
  formatCapacityQuote,
  formatInputQuote,
  formatOfficialQuote,
  formatWireQuote,
  withQuoteSign,
  withThousands,
} from "./quoteDisplay";

/**
 * 四门锁的是**方向**，不是「能不能格式化」——所以用例按门分表，同一组入参在四张表里给出
 * 不同期望值，任何一门的 rounding mode 被改动都会红。
 * 见 ADR-0132 决策 1。
 */

/** [入参, 期望值] —— 覆盖 .005 / .004 / .995 三类边界 + 负数 + 零 + 超大数（千分位）。 */
type Case = readonly [string, string];

const OFFICIAL_CASES: readonly Case[] = [
  // 与官方 HL 前端逐位一致：spike 实测值（docs/spikes/hl-display-rounding/FINDINGS.md）
  ["7.757796", "7.76"],
  // .005 边界向上（HALF_UP 在 .5 上远离零）
  ["1.005", "1.01"],
  // .004 边界向下
  ["1.004", "1.00"],
  // .995 进位到整数
  ["0.995", "1.00"],
  // 负数：HALF_UP 远离零 / 不进位
  ["-1.005", "-1.01"],
  ["-1.004", "-1.00"],
  // 零补足 2dp，不带号
  ["0", "0.00"],
  // 超大数带千分位
  ["1234567.891", "1,234,567.89"],
];

const CAPACITY_CASES: readonly Case[] = [
  // 容量门 FLOOR：spike 实测的反例锚点——8.057 显示 8.05，永不夸大可用量
  ["8.057", "8.05"],
  ["1.005", "1.00"],
  ["1.004", "1.00"],
  ["0.995", "0.99"],
  // FLOOR 朝 -Infinity：负数两例都向下
  ["-1.005", "-1.01"],
  ["-1.004", "-1.01"],
  ["0", "0.00"],
  ["1234567.899", "1,234,567.89"],
];

// 协议量化门与容量门同向（三个 FLOOR 门共享「不能向上」不变量），期望表共用入参。
const WIRE_CASES: readonly Case[] = CAPACITY_CASES;

// 输入门 = 容量门去掉千分位（返回可被 NumberField 的 parse 读回的裸串）。
const INPUT_CASES: readonly Case[] = [
  ["8.057", "8.05"],
  ["1.005", "1.00"],
  ["1.004", "1.00"],
  ["0.995", "0.99"],
  ["-1.005", "-1.01"],
  ["-1.004", "-1.01"],
  ["0", "0.00"],
  ["1234567.899", "1234567.89"],
];

describe("formatOfficialQuote —— 镜像权威值（HALF_UP + 千分位）", () => {
  it.each(OFFICIAL_CASES)("%s → %s", (input, expected) => {
    expect(formatOfficialQuote(input)).toBe(expected);
  });
});

describe("formatCapacityQuote —— 容量上限（FLOOR + 千分位）", () => {
  it.each(CAPACITY_CASES)("%s → %s", (input, expected) => {
    expect(formatCapacityQuote(input)).toBe(expected);
  });
});

describe("formatWireQuote —— 协议量化（FLOOR + 千分位）", () => {
  it.each(WIRE_CASES)("%s → %s", (input, expected) => {
    expect(formatWireQuote(input)).toBe(expected);
  });
});

describe("formatInputQuote —— 输入回填（FLOOR，无千分位）", () => {
  it.each(INPUT_CASES)("%s → %s", (input, expected) => {
    expect(formatInputQuote(input)).toBe(expected);
  });

  it("输出不含千分位（可被 NumberField 的 parse 原样读回）", () => {
    // ⚠️ 这条规则的本体在 `packages/uikit/src/lib/number-input.ts`（isInsertedChunkAcceptable
    // 的标准十进制正则）。kernel 不依赖 uikit，故此处只能复刻规则而非绑定它——
    // number-input.ts 改了不会让本用例红，改那边时记得回头对一眼。
    const STRICT_DECIMAL = /^-?\d*(?:\.\d*)?$/;
    for (const [input, expected] of INPUT_CASES) {
      const formatted = formatInputQuote(input);
      expect(formatted).not.toContain(",");
      expect(STRICT_DECIMAL.test(formatted)).toBe(true);
      // 读回不丢值（parse 后与门的输出等值）
      expect(new BigNumber(formatted).toString()).toBe(new BigNumber(expected).toString());
    }
  });

  it("与容量门同向（凡会被用户提交回去的展示值，方向都不能向上）", () => {
    for (const [input] of INPUT_CASES) {
      expect(formatInputQuote(input)).toBe(formatCapacityQuote(input).replace(/,/g, ""));
    }
  });
});

describe("四门的入参守卫与零可选参数", () => {
  const GATES = [
    formatOfficialQuote,
    formatCapacityQuote,
    formatWireQuote,
    formatInputQuote,
  ] as const;

  it("签名无第二参数", () => {
    for (const gate of GATES) {
      expect(gate.length).toBe(1);
    }
  });

  it("safeBN 三守卫：非法串 / 空串 → 0.00（不泄漏 NaN）", () => {
    for (const gate of GATES) {
      expect(gate("abc")).toBe("0.00");
      expect(gate("")).toBe("0.00");
    }
  });

  it("接 string / number / BigNumber 三种 Numeric", () => {
    expect(formatOfficialQuote(7.757796)).toBe("7.76");
    expect(formatOfficialQuote(new BigNumber("7.757796"))).toBe("7.76");
    expect(formatCapacityQuote(8.057)).toBe("8.05");
    expect(formatCapacityQuote(new BigNumber("8.057"))).toBe("8.05");
  });

  it("number 字面量在 .005 边界上与等值 string 同结果（BigNumber 按十进制字面量解析）", () => {
    expect(formatOfficialQuote(1.005)).toBe(formatOfficialQuote("1.005"));
    expect(formatCapacityQuote(1.005)).toBe(formatCapacityQuote("1.005"));
  });
});

describe("withThousands —— 正交装饰：补千分位", () => {
  it.each([
    ["8.05", "8.05"],
    ["1234.56", "1,234.56"],
    ["1234567.89", "1,234,567.89"],
    ["-1234567.89", "-1,234,567.89"],
    ["0.00", "0.00"],
  ])("%s → %s", (input, expected) => {
    expect(withThousands(input)).toBe(expected);
  });

  it("输入门裸串补千分位即容量门（同 FLOOR、只差分组装饰）", () => {
    expect(withThousands(formatInputQuote("1234567.899"))).toBe(formatCapacityQuote("1234567.899"));
  });
});

describe("withQuoteSign —— 正交装饰：带号（PnL）", () => {
  it("正数加 +", () => {
    expect(withQuoteSign(formatOfficialQuote("12.34"), "12.34")).toBe("+12.34");
  });

  it("负数保留 -（不重复加号）", () => {
    expect(withQuoteSign(formatOfficialQuote("-12.34"), "-12.34")).toBe("-12.34");
  });

  it("零不加号", () => {
    expect(withQuoteSign(formatOfficialQuote("0"), "0")).toBe("0.00");
  });

  it("符号取自原始值而非格式化串（舍位后为零的极小正数仍带 +）", () => {
    expect(withQuoteSign(formatCapacityQuote("0.001"), "0.001")).toBe("+0.00");
  });

  it("与 withThousands 顺序无关（两装饰正交，带号串照样补千分位）", () => {
    const raw = "1234567.899";
    expect(withThousands(withQuoteSign(formatInputQuote(raw), raw))).toBe("+1,234,567.89");
    expect(withQuoteSign(withThousands(formatInputQuote(raw)), raw)).toBe("+1,234,567.89");
  });
});

describe("四门随数字格式偏好切换（SIGLA-1038）", () => {
  afterEach(() => {
    numberFormatConfig.set(DEFAULT_NUMBER_FORMAT);
  });

  /** [档位, official, capacity, wire]，入参 -1234567.891（四档对同一负数大数）。 */
  it.each([
    ["1,234.56", "-1,234,567.89", "-1,234,567.90", "-1,234,567.90"],
    ["1.234,56", "-1.234.567,89", "-1.234.567,90", "-1.234.567,90"],
    ["1234,56", "-1234567,89", "-1234567,90", "-1234567,90"],
    ["1 234,56", "-1\u00a0234\u00a0567,89", "-1\u00a0234\u00a0567,90", "-1\u00a0234\u00a0567,90"],
  ] as const)("%s 档", (format, official, capacity, wire) => {
    numberFormatConfig.set(format);
    expect(formatOfficialQuote("-1234567.891")).toBe(official);
    expect(formatCapacityQuote("-1234567.891")).toBe(capacity);
    expect(formatWireQuote("-1234567.891")).toBe(wire);
  });

  it("输入门恒回 canonical 裸串，不受偏好影响（parse 读回不变量）", () => {
    for (const format of NUMBER_FORMATS) {
      numberFormatConfig.set(format);
      expect(formatInputQuote("1234567.899")).toBe("1234567.89");
    }
  });

  it("HALF_UP 与 FLOOR 方向不因档位改变", () => {
    numberFormatConfig.set("1.234,56");
    expect(formatOfficialQuote("1.005")).toBe("1,01");
    expect(formatCapacityQuote("1.009")).toBe("1,00");
  });
});
