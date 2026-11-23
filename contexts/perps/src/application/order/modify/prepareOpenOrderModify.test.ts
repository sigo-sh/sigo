import { describe, expect, it } from "vitest";

import { encodeChaseCloid } from "../../../domain/calculators/chaseCloid";
import { Order, type OrderFields } from "../../../domain/entities/Order";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { prepareOpenOrderModify } from "./prepareOpenOrderModify";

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

/** 触发单 fixture：orderType 决定 tpsl / isMarket，limitPrice 对 Market 变体 = 滑点保护价。 */
function triggerOrder(orderType: string, overrides: Partial<OrderFields> = {}): Order {
  return order({
    orderType,
    triggerCondition: orderType.startsWith("Stop") ? "Price below 1900" : "Price above 2900",
    triggerPrice: orderType.startsWith("Stop") ? "1900" : "2900",
    limitPrice: orderType.startsWith("Stop") ? "1890" : "2890",
    tif: null,
    size: "0.01",
    originalSize: "0.01",
    ...overrides,
  });
}

describe("prepareOpenOrderModify", () => {
  describe("price 改单", () => {
    it("改价：只换 p，保留 size/reduceOnly/TIF，size 回填剩余量", () => {
      const plan = prepareOpenOrderModify({
        order: order({ reduceOnly: true, tif: "Alo" }),
        market: ETH,
        edits: { price: "1601.23" },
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

    it("规整后等于原价 → noop", () => {
      const plan = prepareOpenOrderModify({
        order: order({ limitPrice: "1600" }),
        market: ETH,
        edits: { price: "1600" },
      });
      expect(plan).toEqual({ status: "noop" });
    });

    it("价格非法（NaN）→ blocked invalidInput", () => {
      const plan = prepareOpenOrderModify({
        order: order(),
        market: ETH,
        edits: { price: "abc" },
      });
      expect(plan).toEqual({ status: "blocked", reason: "invalidInput" });
    });

    it("价格 ≤ 0 → blocked invalidInput", () => {
      const plan = prepareOpenOrderModify({
        order: order(),
        market: ETH,
        edits: { price: "0" },
      });
      expect(plan).toEqual({ status: "blocked", reason: "invalidInput" });
    });
  });

  describe("size 改单", () => {
    it("改量：只换 s，保留原 limit price", () => {
      const plan = prepareOpenOrderModify({
        order: order(),
        market: ETH,
        edits: { size: "1.25" },
      });

      expect(plan).toMatchObject({
        status: "ready",
        oid: 42,
        order: {
          p: ETH.roundToValidTick("1600", "sell"),
          s: ETH.formatSize("1.25"),
          t: { limit: { tif: "Gtc" } },
        },
      });
    });

    it("规整后等于原剩余量 → noop", () => {
      const plan = prepareOpenOrderModify({
        order: order({ size: "0.5" }),
        market: ETH,
        edits: { size: "0.5" },
      });
      expect(plan).toEqual({ status: "noop" });
    });

    it("size sub-lot 截断为 0 → blocked invalidInput（不抛错）", () => {
      const plan = prepareOpenOrderModify({
        order: order(),
        market: ETH,
        // szDecimals=4，0.00001 截断到 lot = 0
        edits: { size: "0.00001" },
      });
      expect(plan).toEqual({ status: "blocked", reason: "invalidInput" });
    });

    it("size 非法（NaN）→ blocked invalidInput", () => {
      const plan = prepareOpenOrderModify({
        order: order(),
        market: ETH,
        edits: { size: "" },
      });
      expect(plan).toEqual({ status: "blocked", reason: "invalidInput" });
    });
  });

  describe("联合改单（Edit Order 同屏改价改量）", () => {
    it("同时改价改量 → 一份 body 同时换 p 与 s，两格都标记已改", () => {
      const plan = prepareOpenOrderModify({
        order: order(),
        market: ETH,
        edits: { price: "1601.23", size: "1.25" },
      });

      expect(plan).toMatchObject({
        status: "ready",
        oid: 42,
        order: {
          p: ETH.roundToValidTick("1601.23", "sell"),
          s: ETH.formatSize("1.25"),
          t: { limit: { tif: "Gtc" } },
        },
        priceChanged: true,
        sizeChanged: true,
      });
    });

    it("只有一格规整后变了 → 另一格沿用原值、标记未改", () => {
      const plan = prepareOpenOrderModify({
        order: order(),
        market: ETH,
        edits: { price: "1600", size: "1.25" },
      });

      expect(plan).toMatchObject({
        status: "ready",
        order: { p: ETH.roundToValidTick("1600", "sell"), s: ETH.formatSize("1.25") },
        priceChanged: false,
        sizeChanged: true,
      });
    });

    it("两格规整后都等于原值 → noop", () => {
      const plan = prepareOpenOrderModify({
        order: order(),
        market: ETH,
        edits: { price: "1600", size: "0.5" },
      });
      expect(plan).toEqual({ status: "noop" });
    });

    it("任一格非法 → blocked invalidInput（另一格合法也不放行）", () => {
      const plan = prepareOpenOrderModify({
        order: order(),
        market: ETH,
        edits: { price: "1601", size: "" },
      });
      expect(plan).toEqual({ status: "blocked", reason: "invalidInput" });
    });

    it("一格都没给 → noop", () => {
      expect(prepareOpenOrderModify({ order: order(), market: ETH, edits: {} })).toEqual({
        status: "noop",
      });
    });

    it("ready 带出将要提交那份 body 的 Order Value（p × s，BigNumber）", () => {
      const plan = prepareOpenOrderModify({
        order: order(),
        market: ETH,
        edits: { price: "1601", size: "1.25" },
      });
      if (plan.status !== "ready") throw new Error("expected ready");
      expect(plan.notional?.toFixed()).toBe("2001.25");
    });

    it("整仓 TP/SL 改价 → Order Value 不可计算（null，不投影成 0）", () => {
      const plan = prepareOpenOrderModify({
        // 整仓 TP/SL 哨兵 = reduceOnly + TP/SL trigger + 双零 size（`Order.closesEntirePosition`）。
        order: triggerOrder("Take Profit Limit", {
          size: "0",
          originalSize: "0",
          reduceOnly: true,
          isPositionTpsl: true,
        }),
        market: ETH,
        edits: { price: "2880" },
      });
      expect(plan).toMatchObject({ status: "ready", order: { s: "0" }, notional: null });
    });

    it("触发市价单改量 → Order Value 不可计算（p 是滑点保护价，不是成交价）", () => {
      const plan = prepareOpenOrderModify({
        order: triggerOrder("Stop Market", { limitPrice: "1757.2" }),
        market: ETH,
        edits: { size: "0.02" },
      });
      expect(plan).toMatchObject({ status: "ready", notional: null });
    });

    it("触发单同时改价改量 → triggerPx 原样回传", () => {
      const plan = prepareOpenOrderModify({
        order: triggerOrder("Stop Limit"),
        market: ETH,
        edits: { price: "1880", size: "0.02" },
      });
      expect(plan).toMatchObject({
        status: "ready",
        order: {
          p: ETH.roundToValidTick("1880", "sell"),
          s: ETH.formatSize("0.02"),
          t: { trigger: { triggerPx: ETH.roundToValidTick("1900", "sell") } },
        },
      });
    });
  });

  describe("订单类型", () => {
    it("触发单不因 tif === null 被判 unsupportedTif", () => {
      const plan = prepareOpenOrderModify({
        order: triggerOrder("Stop Limit"),
        market: ETH,
        edits: { price: "1880" },
      });
      expect(plan).toMatchObject({ status: "ready" });
    });

    it("未知触发单类型 → blocked unsupportedOrderType", () => {
      const plan = prepareOpenOrderModify({
        order: triggerOrder("Stop Limit", { orderType: "Made Up Trigger" }),
        market: ETH,
        edits: { price: "1880" },
      });
      expect(plan).toEqual({ status: "blocked", reason: "unsupportedOrderType" });
    });

    // SIGLA-373：516 的夹具按 `Trailing Stop` 当未知类型，实测字面量是 `Trailing Stop Market`
    // （FINDINGS §4）。改单（modify）540 未实测，保守起见继续阻断——这里钉的是实测字面量下
    // 仍然 blocked，而不是「字面量对不上所以碰巧 blocked」。
    it.each(["price", "size"] as const)(
      "Trailing Stop Market 改 %s → 继续 blocked unsupportedOrderType（modify 未实测）",
      (field) => {
        const plan = prepareOpenOrderModify({
          order: triggerOrder("Stop Limit", {
            orderType: "Trailing Stop Market",
            triggerCondition: "Activation immediate, retracement 20%, best 2418.9",
          }),
          market: ETH,
          edits: field === "price" ? { price: "1880" } : { size: "0.5" },
        });
        expect(plan).toEqual({ status: "blocked", reason: "unsupportedOrderType" });
      },
    );

    it("不支持的 TIF → blocked unsupportedTif", () => {
      const plan = prepareOpenOrderModify({
        order: order({ tif: null }),
        market: ETH,
        edits: { price: "1601" },
      });
      expect(plan).toEqual({ status: "blocked", reason: "unsupportedTif" });
    });
  });

  // wire 真值取自 SIGLA-195 官方 testnet 实测三笔 `POST /exchange`（ETH assetIndex 4, Short）。
  describe("触发单改单（SIGLA-195）", () => {
    it("Stop Limit 改 price → 只换 p（limitPx），triggerPx 原样回传", () => {
      const plan = prepareOpenOrderModify({
        order: triggerOrder("Stop Limit"),
        market: ETH,
        edits: { price: "1880" },
      });

      expect(plan).toMatchObject({
        status: "ready",
        oid: 42,
        order: {
          a: 4,
          b: false,
          p: ETH.roundToValidTick("1880", "sell"),
          r: false,
          s: ETH.formatSize("0.01"),
          t: {
            trigger: {
              isMarket: false,
              tpsl: "sl",
              triggerPx: ETH.roundToValidTick("1900", "sell"),
            },
          },
        },
      });
    });

    it("Stop Market 改 size → p 等于原单 limitPx（滑点保护价）而非 triggerPx", () => {
      const plan = prepareOpenOrderModify({
        order: triggerOrder("Stop Market", { limitPrice: "1757.2", triggerPrice: "1910" }),
        market: ETH,
        edits: { size: "0.02" },
      });

      expect(plan).toMatchObject({
        status: "ready",
        order: {
          p: ETH.roundToValidTick("1757.2", "sell"),
          s: ETH.formatSize("0.02"),
          t: {
            trigger: {
              isMarket: true,
              tpsl: "sl",
              triggerPx: ETH.roundToValidTick("1910", "sell"),
            },
          },
        },
      });
    });

    it("Take Profit Limit 改 price → tpsl = tp", () => {
      const plan = prepareOpenOrderModify({
        order: triggerOrder("Take Profit Limit"),
        market: ETH,
        edits: { price: "2880" },
      });

      expect(plan).toMatchObject({
        status: "ready",
        order: {
          p: ETH.roundToValidTick("2880", "sell"),
          t: {
            trigger: {
              isMarket: false,
              tpsl: "tp",
              triggerPx: ETH.roundToValidTick("2900", "sell"),
            },
          },
        },
      });
    });

    it("Take Profit Market 改 size → tpsl = tp 且 isMarket = true", () => {
      const plan = prepareOpenOrderModify({
        order: triggerOrder("Take Profit Market", { limitPrice: "3132.0" }),
        market: ETH,
        edits: { size: "0.02" },
      });

      expect(plan).toMatchObject({
        status: "ready",
        order: {
          p: ETH.roundToValidTick("3132.0", "sell"),
          s: ETH.formatSize("0.02"),
          t: {
            trigger: {
              isMarket: true,
              tpsl: "tp",
              triggerPx: ETH.roundToValidTick("2900", "sell"),
            },
          },
        },
      });
    });

    it("Market 变体的 price 编辑 → blocked unsupportedOrderType（官方表内该格无入口）", () => {
      const plan = prepareOpenOrderModify({
        order: triggerOrder("Stop Market", { limitPrice: "1757.2" }),
        market: ETH,
        edits: { price: "1880" },
      });
      expect(plan).toEqual({ status: "blocked", reason: "unsupportedOrderType" });
    });

    it("Chase 腿（按 cloid 解码判）→ blocked unsupportedOrderType，官方不提供 Modify（SIGLA-1316）", () => {
      const startedAt = Date.UTC(2026, 0, 2);
      const cloid = encodeChaseCloid({
        startedAt,
        nonce: 1,
        totalSize: "0.5",
        szDecimals: ETH.szDecimals,
        reduceOnly: false,
        legIndex: 0,
      });
      const plan = prepareOpenOrderModify({
        order: order({ cloid, timestamp: startedAt + 1_000 }),
        market: ETH,
        edits: { price: "1700" },
      });
      expect(plan).toEqual({ status: "blocked", reason: "unsupportedOrderType" });
    });

    it("整仓 TP/SL（size=0）改 size → blocked unsupportedOrderType（不抛 RangeError）", () => {
      const plan = prepareOpenOrderModify({
        order: triggerOrder("Take Profit Limit", {
          size: "0",
          originalSize: "0",
          isPositionTpsl: true,
        }),
        market: ETH,
        edits: { size: "0.02" },
      });
      expect(plan).toEqual({ status: "blocked", reason: "unsupportedOrderType" });
    });

    it("触发单改 price 规整后等于原 limitPx → noop", () => {
      const plan = prepareOpenOrderModify({
        order: triggerOrder("Stop Limit"),
        market: ETH,
        edits: { price: "1890" },
      });
      expect(plan).toEqual({ status: "noop" });
    });
  });
});
