import { describe, expect, it } from "vitest";

import { PerpMarket } from "../entities/PerpMarket";
import { validatePreSubmit } from "./PreSubmitValidator";

// ETH-like 市场：szDecimals=4 → priceMaxDecimals = 6-4 = 2；min notional $10。
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

describe("validatePreSubmit", () => {
  it("合法限价单 → 无违规（3000.1 = 5 sig figs、1 位小数 ≤2、notional 30 ≥10）", () => {
    expect(validatePreSubmit(market, { price: "3000.1", size: "0.01" })).toEqual([]);
  });

  it("价格 ≤ 0 → nonPositivePrice，且不报 tick", () => {
    expect(validatePreSubmit(market, { price: "0", size: "0.01" })).toContain("nonPositivePrice");
    expect(validatePreSubmit(market, { price: "0", size: "0.01" })).not.toContain(
      "invalidPriceTick",
    );
  });

  it("数量 ≤ 0 → nonPositiveSize", () => {
    expect(validatePreSubmit(market, { price: "3000", size: "0" })).toContain("nonPositiveSize");
  });

  it("价格超精度（>2 位小数）→ invalidPriceTick", () => {
    expect(validatePreSubmit(market, { price: "3000.123", size: "0.01" })).toContain(
      "invalidPriceTick",
    );
  });

  it("数量超 szDecimals（>4 位）→ invalidSizeLot", () => {
    expect(validatePreSubmit(market, { price: "3000", size: "0.00001" })).toContain(
      "invalidSizeLot",
    );
  });

  it("notional < $10 → belowMinNotional", () => {
    // 0.001 × 3000 = 3 < 10
    expect(validatePreSubmit(market, { price: "3000", size: "0.001" })).toContain(
      "belowMinNotional",
    );
  });

  it("NaN 价格 → nonPositivePrice（safeBN 守卫，不抛）", () => {
    expect(validatePreSubmit(market, { price: "abc", size: "0.01" })).toContain("nonPositivePrice");
  });
});
