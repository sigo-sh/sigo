import { describe, expect, it } from "vitest";

import { encodeChaseCloid } from "@sigla/trading-kernel";

import { SpotOpenOrder } from "./SpotOpenOrder";

describe("SpotOpenOrder", () => {
  it.each(["buy", "sell"] as const)("%s 的方向由读模型发布", (side) => {
    const order = new SpotOpenOrder({
      oid: 1,
      coin: "@1",
      side,
      limitPx: "2.5",
      sz: "5",
      origSz: "5",
      timestamp: 1,
      orderType: "Limit",
    });
    expect(order.isBuy).toBe(side === "buy");
  });
  it("用 BigNumber 精确派生订单价值与成交比例", () => {
    const order = new SpotOpenOrder({
      oid: 1,
      coin: "@1",
      side: "buy",
      limitPx: "9007199254740993.0000000001",
      sz: "0.0000000002",
      origSz: "0.0000000005",
      timestamp: 1,
      orderType: "Limit",
    });

    expect(order.orderValue.toFixed(20)).toBe("1801439.85094819860000000002");
    expect(order.filledPercent.toFixed(0)).toBe("60");
  });

  it("原始数量为零时保留既有 NaN 展示语义", () => {
    const order = new SpotOpenOrder({
      oid: 1,
      coin: "@1",
      side: "buy",
      limitPx: "1",
      sz: "0",
      origSz: "0",
      timestamp: 1,
      orderType: "Limit",
    });

    expect(order.filledPercent.toFixed(0)).toBe("NaN");
  });

  describe("isChaseLeg（SIGLA-1316：按 cloid 解码判，wire orderType 恒 Limit）", () => {
    it("cloid 能解出 Chase 元数据 → true", () => {
      const startedAt = Date.UTC(2026, 0, 2);
      const cloid = encodeChaseCloid({
        startedAt,
        nonce: 1,
        totalSize: "5",
        szDecimals: 4,
        reduceOnly: false,
        legIndex: 0,
      });
      const order = new SpotOpenOrder({
        oid: 1,
        coin: "@1",
        side: "buy",
        limitPx: "2.5",
        sz: "5",
        origSz: "5",
        timestamp: startedAt + 5_000,
        orderType: "Limit",
        cloid,
      });
      expect(order.isChaseLeg).toBe(true);
    });

    it("无 cloid → false", () => {
      const order = new SpotOpenOrder({
        oid: 1,
        coin: "@1",
        side: "buy",
        limitPx: "2.5",
        sz: "5",
        origSz: "5",
        timestamp: 1,
        orderType: "Limit",
      });
      expect(order.isChaseLeg).toBe(false);
    });
  });
});
