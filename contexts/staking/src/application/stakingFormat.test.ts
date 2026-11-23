import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_NUMBER_FORMAT, numberFormatConfig } from "@sigla/shared-kernel";

import { formatHypeActionAmount } from "./stakingFormat";

afterEach(() => numberFormatConfig.set(DEFAULT_NUMBER_FORMAT));

describe("Action History 金额", () => {
  it.each([
    ["0.1", "0.1"],
    ["0.02", "0.02"],
    ["1.566736", "1.566736"],
    ["10000.0", "10,000"],
    ["0.00000001", "0.00000001"],
    ["9007199254740993.12345678", "9,007,199,254,740,993.12345678"],
  ])("%s 去尾零且保留精度 → %s", (input, expected) => {
    expect(formatHypeActionAmount(input)).toBe(expected);
  });

  it("保留 de-DE 数字分隔符偏好", () => {
    numberFormatConfig.set("1.234,56");
    expect(formatHypeActionAmount("1234.5")).toBe("1.234,5");
  });
});
