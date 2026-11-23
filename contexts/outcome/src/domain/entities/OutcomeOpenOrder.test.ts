import { describe, expect, it } from "vitest";

import { OutcomeOpenOrder } from "./OutcomeOpenOrder";

describe("OutcomeOpenOrder", () => {
  it("用 BigNumber 派生 filled size 与剩余 order value", () => {
    const order = new OutcomeOpenOrder({
      oid: 1,
      coin: "#100",
      side: "buy",
      limitPrice: "0.1",
      size: "0.2",
      originalSize: "0.3",
      timestamp: 2,
      orderType: "Limit",
    });

    expect(order.filledSize.toFixed()).toBe("0.1");
    expect(order.orderValue.toFixed()).toBe("0.02");
  });

  it("hasLimitPrice：Market 为假（limitPx 仅滑点保护价），Limit 为真；triggerCondition 缺省 N/A", () => {
    const base = {
      oid: 1,
      coin: "#100",
      side: "buy",
      limitPrice: "0.6",
      size: "1",
      originalSize: "1",
      timestamp: 2,
    } as const;
    const market = new OutcomeOpenOrder({ ...base, orderType: "Market" });
    expect(market.hasLimitPrice).toBe(false);
    expect(market.triggerCondition).toBe("N/A");
    expect(new OutcomeOpenOrder({ ...base, orderType: "Limit" }).hasLimitPrice).toBe(true);
  });
});
