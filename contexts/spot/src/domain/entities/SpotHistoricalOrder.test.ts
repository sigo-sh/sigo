import { describe, expect, it } from "vitest";

import { SpotHistoricalOrder } from "./SpotHistoricalOrder";

describe("SpotHistoricalOrder", () => {
  it("用 BigNumber 派生已成交量与剩余订单价值，并保留细粒度状态", () => {
    const order = new SpotHistoricalOrder({
      oid: 42,
      coin: "@0",
      side: "buy",
      limitPrice: "5.5",
      size: "2.1",
      originalSize: "3",
      timestamp: 1,
      orderType: "Limit",
      status: "insufficientSpotBalanceRejected",
      statusTimestamp: 2,
    });

    expect(order.filledSize.toFixed()).toBe("0.9");
    expect(order.orderValue.toFixed()).toBe("11.55");
  });

  const base = {
    oid: 1,
    coin: "@0",
    side: "buy",
    limitPrice: "4.9705",
    size: "3",
    originalSize: "3",
    timestamp: 1,
    status: "open",
    statusTimestamp: 2,
  } as const;

  it("hasLimitPrice：Limit 家族为真，FrontendMarket（Market）为假——limitPx 只是滑点保护价", () => {
    expect(new SpotHistoricalOrder({ ...base, orderType: "Limit" }).hasLimitPrice).toBe(true);
    expect(new SpotHistoricalOrder({ ...base, orderType: "Stop Limit" }).hasLimitPrice).toBe(true);
    expect(new SpotHistoricalOrder({ ...base, orderType: "Market" }).hasLimitPrice).toBe(false);
  });

  it("triggerCondition 原样透传 wire 值，缺省为非触发单 N/A", () => {
    expect(new SpotHistoricalOrder({ ...base, orderType: "Limit" }).triggerCondition).toBe("N/A");
    expect(
      new SpotHistoricalOrder({
        ...base,
        orderType: "Stop Limit",
        triggerCondition: "Price below 4.5",
      }).triggerCondition,
    ).toBe("Price below 4.5");
  });
});
