import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_NUMBER_FORMAT,
  isNumberFormat,
  NUMBER_FORMATS,
  numberFormatConfig,
  numberSeparators,
  relocalizeIntlNumber,
  withThousands,
  type NumberFormat,
} from "./numberFormat";

afterEach(() => {
  numberFormatConfig.set(DEFAULT_NUMBER_FORMAT);
});

/** 四档对同一组 canonical 入参的期望输出（`\u00a0` = 不换行空格）。 */
const CASES: ReadonlyArray<readonly [NumberFormat, string, string]> = [
  ["1,234.56", "-1234567.891", "-1,234,567.891"],
  ["1.234,56", "-1234567.891", "-1.234.567,891"],
  ["1234,56", "-1234567.891", "-1234567,891"],
  ["1 234,56", "-1234567.891", "-1\u00a0234\u00a0567,891"],
  ["1,234.56", "+1234.50", "+1,234.50"],
  ["1.234,56", "+1234.50", "+1.234,50"],
  ["1.234,56", "999", "999"],
  ["1.234,56", "1000", "1.000"],
  ["1 234,56", "0.0001", "0,0001"],
];

describe("withThousands（数字格式门面）", () => {
  it.each(CASES)("%s 档：%s → %s", (format, input, expected) => {
    numberFormatConfig.set(format);
    expect(withThousands(input)).toBe(expected);
  });

  it("缺省档是 1,234.56", () => {
    expect(numberFormatConfig.get()).toBe("1,234.56");
    expect(withThousands("1234567.5")).toBe("1,234,567.5");
  });

  it("非数字串原样透传（`--` / 空串）", () => {
    numberFormatConfig.set("1.234,56");
    expect(withThousands("--")).toBe("--");
    expect(withThousands("")).toBe("");
  });
});

describe("numberSeparators", () => {
  it.each([
    ["1,234.56", ",", "."],
    ["1.234,56", ".", ","],
    ["1234,56", "", ","],
    ["1 234,56", "\u00a0", ","],
  ] as const)("%s 档 → group %j / decimal %j", (format, group, decimal) => {
    numberFormatConfig.set(format);
    expect(numberSeparators()).toEqual({ group, decimal });
  });
});

describe("numberFormatConfig 订阅", () => {
  it("set 新值通知订阅者，同值不通知", () => {
    const seen: NumberFormat[] = [];
    const stop = numberFormatConfig.subscribe((format) => seen.push(format));
    numberFormatConfig.set("1.234,56");
    numberFormatConfig.set("1.234,56");
    numberFormatConfig.set("1234,56");
    stop();
    numberFormatConfig.set("1 234,56");
    expect(seen).toEqual(["1.234,56", "1234,56"]);
  });
});

describe("relocalizeIntlNumber（Intl 产物换成偏好分隔符）", () => {
  it("de-DE compact：只换数字间的分隔符，保留语言后缀里的点", () => {
    const formatted = new Intl.NumberFormat("de-DE", {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(1234567);
    expect(formatted).toContain("1,2");
    expect(relocalizeIntlNumber(formatted, "de-DE")).toBe(formatted.replace("1,2", "1.2"));
  });

  it("en-US 分组串 → 1.234,56 档", () => {
    numberFormatConfig.set("1.234,56");
    expect(relocalizeIntlNumber("1,234,567.5K", "en-US")).toBe("1.234.567,5K");
  });

  it("默认档 + en-US 原样", () => {
    expect(relocalizeIntlNumber("$1.2K", "en-US")).toBe("$1.2K");
  });
});

describe("isNumberFormat", () => {
  it("只认四档", () => {
    for (const format of NUMBER_FORMATS) expect(isNumberFormat(format)).toBe(true);
    expect(isNumberFormat("de-DE")).toBe(false);
    expect(isNumberFormat(undefined)).toBe(false);
  });
});
