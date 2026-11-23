import { describe, expect, it } from "vitest";

import { encodeChaseCloid } from "../../../domain/calculators/chaseCloid";
import { Order, type OrderFields } from "../../../domain/entities/Order";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import {
  findChartOrderLineModifyReplacement,
  prepareChartOrderLineModify,
} from "./chartOrderLineModify";

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 4,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 42,
    coin: "ETH",
    side: "sell",
    limitPrice: "1600",
    size: "0.5",
    originalSize: "0.5",
    timestamp: 1,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...overrides,
  });
}

describe("prepareChartOrderLineModify", () => {
  it("普通 Limit 拖线只改 limit price，并保留 size/reduceOnly/TIF", () => {
    const plan = prepareChartOrderLineModify({
      order: order({ side: "sell", reduceOnly: true, tif: "Alo" }),
      market: ETH,
      rawPrice: 1601.23,
    });

    expect(plan).toMatchObject({
      status: "ready",
      oid: 42,
      order: {
        a: ETH.assetIndex,
        b: false,
        p: ETH.roundToValidTick("1601.23", "sell"),
        s: ETH.formatSize("0.5"),
        r: true,
        t: { limit: { tif: "Alo" } },
      },
    });
  });

  it("Chase 腿（按 cloid 解码判）→ blocked unsupportedOrderType，官方不提供拖线改单（SIGLA-1316）", () => {
    const startedAt = Date.UTC(2026, 0, 2);
    const cloid = encodeChaseCloid({
      startedAt,
      nonce: 1,
      totalSize: "0.5",
      szDecimals: ETH.szDecimals,
      reduceOnly: false,
      legIndex: 0,
    });
    const plan = prepareChartOrderLineModify({
      order: order({ cloid, timestamp: startedAt + 1_000 }),
      market: ETH,
      rawPrice: 1601.23,
    });
    expect(plan).toEqual({ status: "blocked", reason: "unsupportedOrderType" });
  });

  // 方向锁（ADR-0134 决策 1 / SIGLA-744）：拖线落点是 TradingView 浮点裸价，必然经常非法。
  // ETH（szDecimals=4）受 5 sig figs 约束，1601.23 的合法邻居是 1601.2 / 1601.3。
  // 方向随**原单方向**：sell 单向上取（不比意图便宜）、buy 单向下取（不比意图贵）。
  // 改造前两向都无条件 FLOOR ⇒ 把卖单拖到 1601.23 会挂成 1601.2，少收。
  it("方向锁：sell 单拖线落在非法价时向上取到最近合法 tick", () => {
    const plan = prepareChartOrderLineModify({
      order: order({ side: "sell" }),
      market: ETH,
      rawPrice: 1601.23,
    });
    expect(plan).toMatchObject({ status: "ready", order: { b: false, p: "1601.3" } });
  });

  it("方向锁：buy 单拖线落在非法价时向下取到最近合法 tick", () => {
    const plan = prepareChartOrderLineModify({
      order: order({ side: "buy" }),
      market: ETH,
      rawPrice: 1601.23,
    });
    expect(plan).toMatchObject({ status: "ready", order: { b: true, p: "1601.2" } });
  });

  it("规整后等于原有效价格时 no-op，不发 modify", () => {
    const plan = prepareChartOrderLineModify({
      order: order({ limitPrice: "1600" }),
      market: ETH,
      rawPrice: 1600,
    });

    expect(plan).toEqual({ status: "noop" });
  });

  it("触发单拖线只改 triggerPx，保留 limit price 与整仓 size=0", () => {
    const plan = prepareChartOrderLineModify({
      order: order({
        side: "sell",
        limitPrice: "1518",
        size: "0",
        originalSize: "0",
        reduceOnly: true,
        orderType: "Stop Limit",
        triggerCondition: "Price below 1650",
        triggerPrice: "1650",
        tif: null,
        isPositionTpsl: true,
      }),
      market: ETH,
      rawPrice: 1640,
      markPrice: "1700",
    });

    expect(plan).toMatchObject({
      status: "ready",
      order: {
        p: ETH.roundToValidTick("1518", "sell"),
        s: "0",
        r: true,
        t: {
          trigger: {
            isMarket: false,
            triggerPx: ETH.roundToValidTick("1640", "sell"),
            tpsl: "sl",
          },
        },
      },
    });
  });

  it("触发单新价会立即触发时阻断，不生成签名请求", () => {
    const plan = prepareChartOrderLineModify({
      order: order({
        side: "sell",
        orderType: "Stop Market",
        triggerCondition: "Price below 1650",
        triggerPrice: "1650",
        tif: null,
      }),
      market: ETH,
      rawPrice: 1800,
      markPrice: "1700",
    });

    expect(plan).toEqual({ status: "blocked", reason: "immediateTriggerRisk" });
  });
});

describe("findChartOrderLineModifyReplacement", () => {
  it("找到语义一致、目标价一致且更新的 successor order", () => {
    const original = order({
      oid: 42,
      timestamp: 100,
      side: "sell",
      reduceOnly: true,
      orderType: "Take Profit Market",
      triggerCondition: "Price above 1700",
      triggerPrice: "1700",
      tif: null,
      isPositionTpsl: true,
    });
    const replacement = order({
      oid: 43,
      timestamp: 101,
      side: "sell",
      reduceOnly: true,
      orderType: "Take Profit Market",
      triggerCondition: "Price above 1800",
      triggerPrice: "1800",
      tif: null,
      isPositionTpsl: true,
    });

    expect(
      findChartOrderLineModifyReplacement({
        orders: [original, replacement],
        original,
        market: ETH,
        targetPrice: "1800",
      }),
    ).toBe(replacement);
  });

  it("不把更早的同价挂单或语义不同的新挂单误认成 successor", () => {
    const original = order({ oid: 42, timestamp: 100 });
    const existingAtTarget = order({ oid: 41, timestamp: 99, limitPrice: "1800" });
    const wrongSide = order({ oid: 43, timestamp: 101, side: "buy", limitPrice: "1800" });

    expect(
      findChartOrderLineModifyReplacement({
        orders: [existingAtTarget, original, wrongSide],
        original,
        market: ETH,
        targetPrice: "1800",
      }),
    ).toBeUndefined();
  });
});
