import { describe, expect, it } from "vitest";

import { ChaseOrder, countActiveChaseOrders, hasActiveChaseOrder } from "./ChaseOrder";

describe("ChaseOrder", () => {
  it("用已成交名义额除以已成交数量派生均价", () => {
    const order = new ChaseOrder({
      totalSize: "0.25",
      remainingSize: "0.15",
      filledNotional: "200",
      side: "buy",
      status: "active",
    });

    expect(order.averageFillPrice?.toFixed()).toBe("2000");
    expect(order.isBuy).toBe(true);
    expect(order.isActive).toBe(true);
    expect(order.isCompleted).toBe(false);
  });

  it("用 BigNumber 派生零成交、部分成交与全部成交百分比", () => {
    const orderForRemainingSize = (remainingSize: string) =>
      new ChaseOrder({
        totalSize: "0.3",
        remainingSize,
        filledNotional: "0",
        side: "buy",
        status: "active",
      });

    expect(orderForRemainingSize("0.3").completionPercent.toFixed()).toBe("0");
    expect(orderForRemainingSize("0.2").completionPercent.toFixed(2)).toBe("33.33");
    expect(orderForRemainingSize("0").completionPercent.toFixed()).toBe("100");
  });

  it("只在结束时间权威时派生总运行时长", () => {
    const base = {
      totalSize: "1",
      remainingSize: "0",
      filledNotional: "100",
      side: "buy" as const,
      status: "completed" as const,
      createdAt: 1_000,
    };

    expect(new ChaseOrder({ ...base, endedAt: 69_000 }).totalRuntimeMs).toBe(68_000);
    expect(new ChaseOrder(base).totalRuntimeMs).toBeNull();
  });

  it("无成交时均价为空", () => {
    const order = new ChaseOrder({
      totalSize: "0.25",
      remainingSize: "0.25",
      filledNotional: "0",
      side: "sell",
      status: "completed",
    });

    expect(order.averageFillPrice).toBeNull();
    expect(order.isBuy).toBe(false);
    expect(order.isActive).toBe(false);
    expect(order.isCompleted).toBe(true);
  });

  it("活跃计数随会话状态变化", () => {
    const base = {
      totalSize: "1",
      remainingSize: "1",
      filledNotional: "0",
      side: "buy" as const,
    };

    expect(
      countActiveChaseOrders([
        { ...base, status: "active" },
        { ...base, status: "completed" },
        { ...base, status: "stopped" },
      ]),
    ).toBe(1);
    expect(countActiveChaseOrders([{ ...base, status: "stopped" }])).toBe(0);
  });

  it("只按 active + coin + side 命中同向会话", () => {
    const base = {
      totalSize: "1",
      remainingSize: "1",
      filledNotional: "0",
      market: { coin: "BTC" },
    };
    const sessions = [
      { ...base, side: "buy" as const, status: "active" as const },
      { ...base, side: "sell" as const, status: "stopped" as const },
    ];

    expect(hasActiveChaseOrder(sessions, "BTC", "buy")).toBe(true);
    expect(hasActiveChaseOrder(sessions, "BTC", "sell")).toBe(false);
    expect(hasActiveChaseOrder(sessions, "ETH", "buy")).toBe(false);
  });
});
