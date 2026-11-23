import { describe, expect, it } from "vitest";

import { spotOrderFeeRates } from "./spotOrderFeeRates";

const hlSpotBaseTier = { takerRate: "0.0007", makerRate: "0.0004" };

describe("spotOrderFeeRates", () => {
  // testnet PURR/USDC 实测（2026-09-28）：卖出 taker 实扣 0.12% = 0.07% + 0.05% builder fee。
  it.each(["limit", "market", "chase", "scale"])("%s 卖单两档叠加 0.05% builder fee", (kind) => {
    expect(spotOrderFeeRates(hlSpotBaseTier, { side: "sell", kind })).toEqual({
      takerRate: "0.0012",
      makerRate: "0.0009",
    });
  });

  // 同一实测：买入 taker 实扣 0.07%，回执无 builderFee 字段。
  it.each(["limit", "market", "chase", "scale", "twap"])("%s 买单不收 builder fee", (kind) => {
    expect(spotOrderFeeRates(hlSpotBaseTier, { side: "buy", kind })).toEqual(hlSpotBaseTier);
  });

  it("TWAP 卖单协议上无 builder 字段 → 原样返回 HL 费率", () => {
    expect(spotOrderFeeRates(hlSpotBaseTier, { side: "sell", kind: "twap" })).toEqual(
      hlSpotBaseTier,
    );
  });

  it("缺档保持缺席，不补 0", () => {
    expect(spotOrderFeeRates({ takerRate: "0.0007" }, { side: "sell", kind: "limit" })).toEqual({
      takerRate: "0.0012",
    });
    expect(spotOrderFeeRates({}, { side: "sell", kind: "limit" })).toEqual({});
  });
});
