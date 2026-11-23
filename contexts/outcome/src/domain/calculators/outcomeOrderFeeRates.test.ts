import { describe, expect, it } from "vitest";

import { outcomeOrderFeeRates } from "./outcomeOrderFeeRates";

const hlSpotBaseTier = { takerRate: "0.0007", makerRate: "0.0004" };

describe("outcomeOrderFeeRates", () => {
  // 开仓结构性 0 费（HL docs：outcome trading only charges fees when closing）。
  it("买单恒 0 费，与 HL 费率档/是否就绪无关", () => {
    expect(outcomeOrderFeeRates(hlSpotBaseTier, { side: "buy" })).toEqual({
      takerRate: "0",
      makerRate: "0",
    });
    expect(outcomeOrderFeeRates(undefined, { side: "buy" })).toEqual({
      takerRate: "0",
      makerRate: "0",
    });
  });

  // testnet 实测（SIGLA-1383）：卖出两档叠加 0.05% builder fee。
  it("卖单两档叠加 0.05% builder fee", () => {
    expect(outcomeOrderFeeRates(hlSpotBaseTier, { side: "sell" })).toEqual({
      takerRate: "0.0012",
      makerRate: "0.0009",
    });
  });

  it("HL 费率未到时卖单为空档", () => {
    expect(outcomeOrderFeeRates(undefined, { side: "sell" })).toEqual({});
  });

  it("缺档保持缺席，不补 0", () => {
    expect(outcomeOrderFeeRates({ takerRate: "0.0007" }, { side: "sell" })).toEqual({
      takerRate: "0.0012",
    });
    expect(outcomeOrderFeeRates({}, { side: "sell" })).toEqual({});
  });
});
