// 挂单可改字段矩阵（SIGLA-514）：卡面铅笔的判据必须与内核计划器 `prepareOpenOrderModify` 同口径。
//
// 两条断言成对，缺一不可：
//   - 判为可改的格，计划器对一个合法新值必须给出 `ready`（有入口 ⇒ 真的能提交）；
//   - 判为不可改的格，计划器必须 `blocked / unsupportedOrderType`（无入口 ⇒ 本来也提交不了）。
// 于是「假入口」与「藏起了本可改的格」两个方向同时被钉住——只测其中一边会漏掉另一边。
import { describe, expect, it } from "vitest";

import { type OrderFields } from "@sigla/perps";
import { encodeChaseCloid, Order, PerpMarket, prepareOpenOrderModify } from "@sigla/perps/testing";

import { canModifyOrderField } from "./orderModifyFields";

const BTC = new PerpMarket({
  coin: "BTC",
  assetIndex: 1,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 700,
    coin: "BTC",
    side: "buy",
    limitPrice: "60000",
    size: "0.001",
    originalSize: "0.001",
    timestamp: 1_770_000_000_000,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...overrides,
  });
}

/** 触发单固定字段：真实 limit 50000、trigger 90000，HL tif 为 null。 */
function trigger(orderType: string, overrides: Partial<OrderFields> = {}): Order {
  return order({
    orderType,
    triggerCondition: "Price above 90000",
    triggerPrice: "90000",
    limitPrice: "50000",
    tif: null,
    ...overrides,
  });
}

/** 整仓 TP/SL：HL 回 sz="0" 的跟随仓位哨兵。 */
function wholePosition(orderType: string): Order {
  return trigger(orderType, {
    size: "0",
    originalSize: "0",
    reduceOnly: true,
    isPositionTpsl: true,
  });
}

/** Chase 腿：wire orderType 恒 Limit，靠 cloid 解码判——官方不提供 Modify（SIGLA-1316）。 */
function chaseLeg(): Order {
  const startedAt = Date.UTC(2026, 0, 2);
  const cloid = encodeChaseCloid({
    startedAt,
    nonce: 1,
    totalSize: "0.001",
    szDecimals: BTC.szDecimals,
    reduceOnly: false,
    legIndex: 0,
  });
  return order({ cloid, timestamp: startedAt + 1_000 });
}

const CASES: ReadonlyArray<readonly [string, Order, boolean, boolean]> = [
  ["普通 Limit GTC", order(), true, true],
  ["普通 Limit ALO", order({ tif: "Alo" }), true, true],
  ["Stop Limit", trigger("Stop Limit"), true, true],
  ["Take Profit Limit", trigger("Take Profit Limit"), true, true],
  ["Stop Market", trigger("Stop Market"), false, true],
  ["Take Profit Market", trigger("Take Profit Market"), false, true],
  ["整仓 Stop Market TP/SL", wholePosition("Stop Market"), false, false],
  ["整仓 Stop Limit TP/SL", wholePosition("Stop Limit"), true, false],
  ["Chase 腿", chaseLeg(), false, false],
];

describe("canModifyOrderField 字段矩阵", () => {
  it.each(CASES)("%s 的可改矩阵", (_label, o, price, size) => {
    expect(canModifyOrderField(o, "price")).toBe(price);
    expect(canModifyOrderField(o, "size")).toBe(size);
  });

  it.each(CASES)("%s：与 prepareOpenOrderModify 的裁决一致", (_label, o) => {
    // 新值一律与原值不同，排除 noop 干扰；size 用一个 lot 上的合法量。
    for (const [field, rawInput] of [
      ["price", "61000"],
      ["size", "0.002"],
    ] as const) {
      const plan = prepareOpenOrderModify({ order: o, market: BTC, edits: { [field]: rawInput } });
      if (canModifyOrderField(o, field)) {
        expect(plan.status).toBe("ready");
      } else {
        expect(plan).toEqual({ status: "blocked", reason: "unsupportedOrderType" });
      }
    }
  });
});
