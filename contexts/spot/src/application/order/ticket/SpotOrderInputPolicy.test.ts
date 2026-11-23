import { describe, expect, it } from "vitest";

import { SpotMarket } from "../../../domain/entities/SpotMarket";
import {
  acceptsSpotOrderPriceInput,
  acceptsSpotOrderQuoteInput,
  acceptsSpotOrderSizeInput,
  acceptsSpotScaleSizeSkewInput,
  acceptsSpotScaleTotalOrdersInput,
} from "./SpotOrderInputPolicy";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 1105,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: false,
});

describe("SpotOrderInputPolicy — SIGLA-808", () => {
  it("允许空值和小数点等编辑中间态", () => {
    expect(acceptsSpotOrderPriceInput(market, "")).toBe(true);
    expect(acceptsSpotOrderPriceInput(market, ".")).toBe(true);
    expect(acceptsSpotOrderSizeInput(market, "0.")).toBe(true);
  });

  it("价格超过 HL 精度轴（小数位上限 ∧ 5 位有效数字）时拒绝进入草稿", () => {
    expect(acceptsSpotOrderPriceInput(market, "25.567")).toBe(true);
    expect(acceptsSpotOrderPriceInput(market, "25.5678")).toBe(false);
  });

  it("整数价不受 5 位有效数字约束（陷阱见 SIGLA-808 票面）", () => {
    expect(acceptsSpotOrderPriceInput(market, "809055")).toBe(true);
  });

  it("尾随零计入 8 − szDecimals 小数位上限；尾随点仅在还能接非零小数时保留（SIGLA-1119）", () => {
    expect(acceptsSpotOrderPriceInput(market, "0.000000")).toBe(true);
    expect(acceptsSpotOrderPriceInput(market, "0.0000000")).toBe(false);
    expect(acceptsSpotOrderPriceInput(market, "12345.")).toBe(false);
    expect(acceptsSpotOrderPriceInput(market, "1234.")).toBe(true);
  });

  it("数量超过市场 szDecimals 时拒绝进入草稿", () => {
    expect(acceptsSpotOrderSizeInput(market, "0.01")).toBe(true);
    expect(acceptsSpotOrderSizeInput(market, "0.001")).toBe(false);
  });

  it("size 输入框切 quote(计价币) 档时，超 2 位小数拒绝进入草稿", () => {
    expect(acceptsSpotOrderQuoteInput("")).toBe(true);
    expect(acceptsSpotOrderQuoteInput(".")).toBe(true);
    expect(acceptsSpotOrderQuoteInput("25.56")).toBe(true);
    expect(acceptsSpotOrderQuoteInput("25.567")).toBe(false);
  });
});

describe("SpotOrderInputPolicy — Scale 输入边界（SIGLA-1127）", () => {
  it("Total Orders 只收 1..100 整数", () => {
    expect(acceptsSpotScaleTotalOrdersInput("")).toBe(true);
    expect(acceptsSpotScaleTotalOrdersInput("100")).toBe(true);
    expect(acceptsSpotScaleTotalOrdersInput("1000")).toBe(false);
    expect(acceptsSpotScaleTotalOrdersInput("0")).toBe(false);
  });

  it("Size Skew 最多 2 位小数且 ≤ 100", () => {
    expect(acceptsSpotScaleSizeSkewInput("1.23")).toBe(true);
    expect(acceptsSpotScaleSizeSkewInput("1.234")).toBe(false);
    expect(acceptsSpotScaleSizeSkewInput("1000")).toBe(false);
  });

  it("szDecimals=0 的市场（PURR/USDC）拒收小数点：14.5 逐键停在 14", () => {
    const purr = new SpotMarket({
      name: "PURR",
      tokenIdx: 1,
      assetIndex: 0,
      wsCoin: "PURR/USDC",
      szDecimals: 0,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0xc1fb593aeffbeb02f85e0308e9956a90",
      isCanonical: true,
      isStrict: false,
    });
    expect(acceptsSpotOrderSizeInput(purr, "14")).toBe(true);
    expect(acceptsSpotOrderSizeInput(purr, "14.")).toBe(false);
    expect(acceptsSpotOrderSizeInput(purr, ".")).toBe(false);
  });
});
