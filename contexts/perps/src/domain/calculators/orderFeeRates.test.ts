import { describe, expect, it } from "vitest";

import { carriesBuilderFee, orderFeeRates, type OrderFeeKind } from "./orderFeeRates";

const hlBaseTier = { takerRate: "0.00045", makerRate: "0.00015" };

describe("orderFeeRates", () => {
  // testnet 成交实测（2026-09-28）：同一基础档账户，taker 实扣 0.095%、maker 实扣 0.065%。
  it("带 builder 的单：两档各叠加 0.05% builder fee，与 testnet 实扣费率一致", () => {
    expect(orderFeeRates(hlBaseTier, "limit")).toEqual({
      takerRate: "0.00095",
      makerRate: "0.00065",
    });
  });

  it.each<OrderFeeKind>([
    "limit",
    "market",
    "scale",
    "chase",
    "stopLimit",
    "stopMarket",
    "takeLimit",
    "takeMarket",
    "trigger",
  ])("%s 走 order action → 收 builder fee", (kind) => {
    expect(carriesBuilderFee(kind)).toBe(true);
    expect(orderFeeRates(hlBaseTier, kind).takerRate).toBe("0.00095");
  });

  it.each<OrderFeeKind>(["twap", "trailingStop"])(
    "%s 的 action 协议上无 builder 字段 → 原样返回 HL 费率",
    (kind) => {
      expect(carriesBuilderFee(kind)).toBe(false);
      expect(orderFeeRates(hlBaseTier, kind)).toEqual(hlBaseTier);
    },
  );

  it("maker 返佣档叠加 builder fee 后按净额返回（可由返佣翻成付费）", () => {
    expect(orderFeeRates({ takerRate: "0.00019", makerRate: "-0.00003" }, "limit")).toEqual({
      takerRate: "0.00069",
      makerRate: "0.00047",
    });
  });

  it("只返回费率两档，不透传 userFees 的其它字段", () => {
    const userFees = { ...hlBaseTier, dailyUserVlm: [] };

    expect(Object.keys(orderFeeRates(userFees, "twap"))).toEqual(["takerRate", "makerRate"]);
  });
});
