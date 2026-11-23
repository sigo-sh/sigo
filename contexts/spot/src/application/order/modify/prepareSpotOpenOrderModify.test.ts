import { describe, expect, it } from "vitest";

import type { Cloid } from "@sigla/shared-kernel";
import { encodeChaseCloid } from "@sigla/trading-kernel";

import { SpotMarket } from "../../../domain/entities/SpotMarket";
import { SpotOpenOrder, type SpotOpenOrderTif } from "../../../domain/entities/SpotOpenOrder";
import {
  prepareSpotOpenOrderModify,
  spotOpenOrderModifyBlocker,
} from "./prepareSpotOpenOrderModify";

// PURR/USDC：szDecimals=0 → 价格最多 8 位小数；assetIndex 0 → a = 10000。
const PURR = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "PURR/USDC",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0xc1fb593aeffbeb02f85e0308e9956a90",
  isCanonical: true,
  isStrict: true,
});
// HYPE-like：szDecimals=2 → 价格 ≤ 6 位小数 ∧ 5 位有效数字。
const HYPE = new SpotMarket({
  name: "HYPE",
  tokenIdx: 1105,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: false,
});

const CLOID = "0x00000000000000000000000000000001" as Cloid;

function makeOrder(overrides: Partial<ConstructorParameters<typeof SpotOpenOrder>[0]> = {}) {
  return new SpotOpenOrder({
    oid: 42,
    coin: "PURR/USDC",
    side: "buy",
    limitPx: "3.682",
    sz: "4",
    origSz: "4",
    timestamp: 1,
    orderType: "Limit",
    tif: "Gtc",
    ...overrides,
  });
}

describe("prepareSpotOpenOrderModify", () => {
  it("改价：a = 10000 + spot index，body 回传原方向 / 量 / TIF，r 恒 false", () => {
    const plan = prepareSpotOpenOrderModify({
      market: PURR,
      order: makeOrder(),
      edits: { price: "3.6" },
    });
    expect(plan).toMatchObject({
      status: "ready",
      oid: 42,
      priceChanged: true,
      sizeChanged: false,
      order: { a: 10000, b: true, p: "3.6", s: "4", r: false, t: { limit: { tif: "Gtc" } } },
    });
  });

  it("改量：价沿用原值，s 按 szDecimals 规整", () => {
    const plan = prepareSpotOpenOrderModify({
      market: HYPE,
      order: makeOrder({ coin: "@107", limitPx: "20.5", sz: "1.5" }),
      edits: { size: "2.789" },
    });
    expect(plan).toMatchObject({
      status: "ready",
      priceChanged: false,
      sizeChanged: true,
      order: { a: 10107, p: "20.5", s: "2.78" },
    });
  });

  it.each<SpotOpenOrderTif>(["Gtc", "Ioc", "Alo", "FrontendMarket"])("TIF %s 原样透传", (tif) => {
    const plan = prepareSpotOpenOrderModify({
      market: PURR,
      order: makeOrder({ tif }),
      edits: { price: "3.6" },
    });
    expect(plan.status === "ready" && plan.order.t).toEqual({ limit: { tif } });
  });

  it("原单带 cloid ⇒ 透传；不带 ⇒ body 无 c 字段", () => {
    const withCloid = prepareSpotOpenOrderModify({
      market: PURR,
      order: makeOrder({ cloid: CLOID }),
      edits: { price: "3.6" },
    });
    expect(withCloid.status === "ready" && withCloid.order.c).toBe(CLOID);
    const without = prepareSpotOpenOrderModify({
      market: PURR,
      order: makeOrder(),
      edits: { price: "3.6" },
    });
    expect(without.status === "ready" && "c" in without.order).toBe(false);
  });

  it("价格按原单方向规整：buy floor / sell ceil（5 位有效数字）", () => {
    const buy = prepareSpotOpenOrderModify({
      market: HYPE,
      order: makeOrder({ coin: "@107", side: "buy", limitPx: "20", sz: "1" }),
      edits: { price: "20.12379" },
    });
    expect(buy.status === "ready" && buy.order.p).toBe("20.123");
    const sell = prepareSpotOpenOrderModify({
      market: HYPE,
      order: makeOrder({ coin: "@107", side: "sell", limitPx: "20", sz: "1" }),
      edits: { price: "20.12321" },
    });
    expect(sell.status === "ready" && sell.order.p).toBe("20.124");
  });

  it("同值 / 规整后同值 ⇒ noop，不发请求", () => {
    expect(
      prepareSpotOpenOrderModify({ market: PURR, order: makeOrder(), edits: { price: "3.682" } }),
    ).toEqual({ status: "noop" });
    expect(
      prepareSpotOpenOrderModify({ market: PURR, order: makeOrder(), edits: { size: "4.9" } }),
    ).toEqual({ status: "noop" });
  });

  it.each(["", "abc", "0", "-1"])("非法价格 %j ⇒ blocked invalidInput", (price) => {
    expect(
      prepareSpotOpenOrderModify({ market: PURR, order: makeOrder(), edits: { price } }),
    ).toEqual({ status: "blocked", reason: "invalidInput" });
  });

  it.each(["", "abc", "0", "0.4"])("非法 / sub-lot 数量 %j ⇒ blocked invalidInput", (size) => {
    expect(
      prepareSpotOpenOrderModify({ market: PURR, order: makeOrder(), edits: { size } }),
    ).toEqual({ status: "blocked", reason: "invalidInput" });
  });

  it("非 limit 订单类型 ⇒ blocked unsupportedOrderType", () => {
    const plan = prepareSpotOpenOrderModify({
      market: PURR,
      order: makeOrder({ orderType: "Stop Limit" }),
      edits: { price: "3.6" },
    });
    expect(plan).toEqual({ status: "blocked", reason: "unsupportedOrderType" });
  });

  it("Chase 腿 ⇒ blocked unsupportedOrderType（官方撤腿即终止会话）", () => {
    const startedAt = Date.UTC(2026, 0, 2);
    const cloid = encodeChaseCloid({
      startedAt,
      nonce: 1,
      totalSize: "5",
      szDecimals: 0,
      reduceOnly: false,
      legIndex: 0,
    });
    const order = makeOrder({ cloid, timestamp: startedAt });
    expect(order.isChaseLeg).toBe(true);
    expect(prepareSpotOpenOrderModify({ market: PURR, order, edits: { price: "3.6" } })).toEqual({
      status: "blocked",
      reason: "unsupportedOrderType",
    });
  });

  it.each([null, "LiquidationMarket"] as const)(
    "tif 不可回传（%s）⇒ blocked unsupportedTif，不猜 Gtc",
    (tif) => {
      expect(
        prepareSpotOpenOrderModify({
          market: PURR,
          order: makeOrder({ tif }),
          edits: { price: "3.6" },
        }),
      ).toEqual({ status: "blocked", reason: "unsupportedTif" });
    },
  );

  it("线上帧没带 tif（缺省）⇒ blocked unsupportedTif，不猜 Gtc", () => {
    const { tif: _omitted, ...rest } = {
      oid: 42,
      coin: "PURR/USDC",
      side: "buy" as const,
      limitPx: "3.682",
      sz: "4",
      origSz: "4",
      timestamp: 1,
      orderType: "Limit",
      tif: "Gtc" as const,
    };
    const order = new SpotOpenOrder(rest);
    expect(order.tif).toBeUndefined();
    expect(prepareSpotOpenOrderModify({ market: PURR, order, edits: { price: "3.6" } })).toEqual({
      status: "blocked",
      reason: "unsupportedTif",
    });
  });

  it("两格同给 ⇒ 一份 body（modify 换新 oid，不拆两次发）", () => {
    const plan = prepareSpotOpenOrderModify({
      market: PURR,
      order: makeOrder(),
      edits: { price: "3.6", size: "5" },
    });
    expect(plan).toMatchObject({
      status: "ready",
      priceChanged: true,
      sizeChanged: true,
      order: { p: "3.6", s: "5" },
    });
    expect(plan.status === "ready" && plan.notional.toFixed()).toBe("18");
  });

  it("spotOpenOrderModifyBlocker：可改 ⇒ null，供壳决定要不要铅笔", () => {
    expect(spotOpenOrderModifyBlocker(makeOrder())).toBeNull();
    expect(spotOpenOrderModifyBlocker(makeOrder({ tif: null }))).toBe("unsupportedTif");
  });
});
