import { describe, expect, it } from "vitest";

import {
  acceptsScaleSizeSkewInput,
  acceptsScaleTotalOrdersInput,
  SCALE_MAX_ORDERS,
} from "./scaleInput";

describe("acceptsScaleTotalOrdersInput（SIGLA-1127）", () => {
  it("空串是中间态，1..100 整数通过", () => {
    expect(acceptsScaleTotalOrdersInput("")).toBe(true);
    expect(acceptsScaleTotalOrdersInput("1")).toBe(true);
    expect(acceptsScaleTotalOrdersInput("10")).toBe(true);
    expect(acceptsScaleTotalOrdersInput(String(SCALE_MAX_ORDERS))).toBe(true);
  });

  it("0、前导零、超上限、非数字一律拒收（逐键 1000 停在 100）", () => {
    for (const bad of ["0", "00", "05", "101", "1000", "1.5", "-1", "abc", "1e2", " 1"]) {
      expect(acceptsScaleTotalOrdersInput(bad), bad).toBe(false);
    }
  });
});

describe("acceptsScaleSizeSkewInput（SIGLA-1127）", () => {
  it("中间态与合法值通过", () => {
    for (const ok of [
      "",
      ".",
      "1",
      "1.",
      "1.2",
      "1.23",
      "0",
      "0.5",
      ".5",
      "100",
      "100.",
      "100.00",
    ]) {
      expect(acceptsScaleSizeSkewInput(ok), ok).toBe(true);
    }
  });

  it("超过 2 位小数拒收（1.234 停在 1.23）", () => {
    expect(acceptsScaleSizeSkewInput("1.234")).toBe(false);
    expect(acceptsScaleSizeSkewInput(".123")).toBe(false);
  });

  it("超过 100 拒收", () => {
    for (const bad of ["101", "1000", "100.01", "100.5", "999999999999999999999"]) {
      expect(acceptsScaleSizeSkewInput(bad), bad).toBe(false);
    }
  });

  it("非数字 / 负号 / 多点拒收", () => {
    for (const bad of ["-1", "a", "1.2.3", "1e2", ".."]) {
      expect(acceptsScaleSizeSkewInput(bad), bad).toBe(false);
    }
  });
});
