// SIGLA-545：读数行 Vol 口径——base 资产数量（HL candle `v` = "volume (base unit)"），
// 千位以上走紧凑阶梯、以下最多 4 位小数且**不补零**（`szDecimals` 补零会把 `12` 印成 `12.0000`，
// 而 `szDecimals=0` 的市场又会把 `0.5` 截成 `0`——两头都不适合这一格）。
import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_NUMBER_FORMAT, numberFormatConfig } from "@sigla/shared-kernel";

import { formatReadoutVolume } from "./chartReadoutFormat";

describe("formatReadoutVolume", () => {
  it("千位以上换成紧凑量级（对齐设计稿的 1.29M）", () => {
    expect(formatReadoutVolume("1290000")).toBe("1.29M");
    expect(formatReadoutVolume("2500")).toBe("2.5K");
  });

  it("千位以下最多 4 位小数，且不补尾零", () => {
    expect(formatReadoutVolume("12")).toBe("12");
    expect(formatReadoutVolume("0.5813")).toBe("0.5813");
    expect(formatReadoutVolume("0.5")).toBe("0.5");
    expect(formatReadoutVolume("999.58135")).toBe("999.5814");
  });

  it("dust 量退到有效数字，不印成 0", () => {
    expect(formatReadoutVolume("0.00001234")).toBe("0.0000123");
  });

  it("非数值 → —（不臆造 0）", () => {
    expect(formatReadoutVolume("")).toBe("—");
    expect(formatReadoutVolume("abc")).toBe("—");
  });

  describe("数字格式偏好（SIGLA-1084）", () => {
    afterEach(() => numberFormatConfig.set(DEFAULT_NUMBER_FORMAT));

    it("千位以下 / dust / 紧凑三条路都按偏好档出小数点", () => {
      numberFormatConfig.set("1 234,56");
      expect(formatReadoutVolume("999.58135")).toBe("999,5814");
      expect(formatReadoutVolume("0.00001234")).toBe("0,0000123");
      expect(formatReadoutVolume("1290000")).toBe("1,29M");
    });
  });
});
