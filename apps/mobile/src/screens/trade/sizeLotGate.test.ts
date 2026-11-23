// 数量框键入期闸的两档用例（SIGLA-807 续）——与 `priceTickQuantizer.test.ts` 对偶。
//
// 数量规则不受 5 位有效数字约束，纯 `szDecimals` 小数位上限，所以两档判据比价格侧简单：
// 小数位满了就钉死长度，整数部分永远还能长。
import { describe, expect, it } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { acceptsSizeInput, sizeInputMaxLength } from "./sizeLotGate";

// ETH szDecimals=4 ⇒ 数量最多 4 位小数（GIF 复现用的就是这个市场）。
const eth = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

// szDecimals=0 的市场：小数点是死路。
const whole = new PerpMarket({
  coin: "WHOLE",
  assetIndex: 2,
  szDecimals: 0,
  maxLeverage: 5,
  onlyIsolated: false,
  isDelisted: false,
});

describe("acceptsSizeInput", () => {
  it("放行中间态与合法 lot，挡住超精度", () => {
    expect(acceptsSizeInput("", eth)).toBe(true);
    expect(acceptsSizeInput(".", eth)).toBe(true);
    expect(acceptsSizeInput("2300.0005", eth)).toBe(true);
    expect(acceptsSizeInput("2300.00055", eth)).toBe(false);
  });

  it("尾随小数点：还能填进非零小数才算可继续编辑态", () => {
    expect(acceptsSizeInput("2300.", eth)).toBe(true);
    // szDecimals=0 ⇒ 小数点后填什么都非法，不该留着当中间态。
    expect(acceptsSizeInput("5.", whole)).toBe(false);
  });
});

describe("sizeInputMaxLength", () => {
  it("小数位满了就把长度钉死——GIF 复现的那一格", () => {
    // 屏上是 `2300.0005`（4 位小数满），再敲一位就是第 5 位。
    expect(sizeInputMaxLength("2300.0005", eth)).toBe("2300.0005".length);
  });

  it("还能再长时不设限，不误挡合法输入", () => {
    expect(sizeInputMaxLength("2300.000", eth)).toBeUndefined();
    // 整数部分永远还能长（0 位小数的 lot 恒合法）。
    expect(sizeInputMaxLength("23000005", eth)).toBeUndefined();
    expect(sizeInputMaxLength("999", whole)).toBeUndefined();
  });

  it("空值与单独小数点不设限，否则框会被长度 0 锁死", () => {
    expect(sizeInputMaxLength("", eth)).toBeUndefined();
    expect(sizeInputMaxLength(".", eth)).toBeUndefined();
  });
});
