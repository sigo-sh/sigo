import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import {
  acceptsOrderPriceInput,
  acceptsOrderQuoteInput,
  acceptsOrderScaleSizeSkewInput,
  acceptsOrderScaleTotalOrdersInput,
  acceptsOrderSizeInput,
} from "./OrderInputPolicy";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

describe("OrderInputPolicy — SIGLA-68", () => {
  it("允许空值和小数点等编辑中间态", () => {
    expect(acceptsOrderPriceInput(market, "")).toBe(true);
    expect(acceptsOrderPriceInput(market, ".")).toBe(true);
    expect(acceptsOrderSizeInput(market, "0.")).toBe(true);
  });

  it("价格超过 HL 5 位有效数字时拒绝进入草稿", () => {
    expect(acceptsOrderPriceInput(market, "1880.1")).toBe(true);
    expect(acceptsOrderPriceInput(market, "1880.12")).toBe(false);
  });

  it("数量超过市场 szDecimals 时拒绝进入草稿", () => {
    expect(acceptsOrderSizeInput(market, "0.1234")).toBe(true);
    expect(acceptsOrderSizeInput(market, "0.12345")).toBe(false);
  });

  it("价格框只保留仍可继续输入合法价格的尾随点（SIGLA-388 语义，SIGLA-1119 推广到全部价格框）", () => {
    expect(acceptsOrderPriceInput(market, "9999999912345678901234567890")).toBe(true);
    expect(acceptsOrderPriceInput(market, "99999999.")).toBe(false);
    expect(acceptsOrderPriceInput(market, "1234.")).toBe(true);
  });

  it("尾随零计入小数位上限（ETH 6-4 = 2 位，SIGLA-1119）", () => {
    expect(acceptsOrderPriceInput(market, "0.00")).toBe(true);
    expect(acceptsOrderPriceInput(market, "0.000")).toBe(false);
    expect(acceptsOrderPriceInput(market, "1.500")).toBe(false);
  });

  it("SOL（szDecimals 2，4 位小数）：尾随零到第 5 位被拒，非零小数的 5 sig figs 不回归", () => {
    const sol = new PerpMarket({
      coin: "SOL",
      assetIndex: 5,
      szDecimals: 2,
      maxLeverage: 20,
      onlyIsolated: false,
      isDelisted: false,
    });
    expect(acceptsOrderPriceInput(sol, "0.0000")).toBe(true);
    expect(acceptsOrderPriceInput(sol, "0.00000")).toBe(false);
    expect(acceptsOrderPriceInput(sol, "1.5000")).toBe(true);
    expect(acceptsOrderPriceInput(sol, "1.50000")).toBe(false);
    expect(acceptsOrderPriceInput(sol, "0.12345")).toBe(false);
    expect(acceptsOrderPriceInput(sol, "150.123")).toBe(false);
  });

  it("size 输入框切 quote(USDC) 档时，超 2 位小数拒绝进入草稿", () => {
    expect(acceptsOrderQuoteInput("")).toBe(true);
    expect(acceptsOrderQuoteInput(".")).toBe(true);
    expect(acceptsOrderQuoteInput("2323.22")).toBe(true);
    expect(acceptsOrderQuoteInput("2323.223")).toBe(false);
    expect(acceptsOrderQuoteInput("2300.00092222")).toBe(false);
  });
});

describe("OrderInputPolicy — Scale 输入边界（SIGLA-1127）", () => {
  it("Total Orders 只收 1..100 整数：逐键 1000 停在 100，0 拒收", () => {
    expect(acceptsOrderScaleTotalOrdersInput("")).toBe(true);
    expect(acceptsOrderScaleTotalOrdersInput("100")).toBe(true);
    expect(acceptsOrderScaleTotalOrdersInput("101")).toBe(false);
    expect(acceptsOrderScaleTotalOrdersInput("1000")).toBe(false);
    expect(acceptsOrderScaleTotalOrdersInput("0")).toBe(false);
  });

  it("Size Skew 最多 2 位小数且 ≤ 100；中间态放行", () => {
    for (const ok of ["", ".", "1.", "1.23", "100", "100.00"]) {
      expect(acceptsOrderScaleSizeSkewInput(ok), ok).toBe(true);
    }
    for (const bad of ["1.234", "101", "1000", "100.01"]) {
      expect(acceptsOrderScaleSizeSkewInput(bad), bad).toBe(false);
    }
  });

  it("szDecimals=0 的市场拒收小数点：14. / 14.5 都不进 draft", () => {
    const whole = new PerpMarket({
      coin: "WHOLE",
      assetIndex: 2,
      szDecimals: 0,
      maxLeverage: 5,
      onlyIsolated: false,
      isDelisted: false,
    });
    expect(acceptsOrderSizeInput(whole, "14")).toBe(true);
    expect(acceptsOrderSizeInput(whole, "")).toBe(true);
    expect(acceptsOrderSizeInput(whole, ".")).toBe(false);
    expect(acceptsOrderSizeInput(whole, "14.")).toBe(false);
    expect(acceptsOrderSizeInput(whole, "14.5")).toBe(false);
  });
});
