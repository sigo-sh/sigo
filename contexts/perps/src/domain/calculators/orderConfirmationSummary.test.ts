import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { computeTwapSchedule } from "@sigla/trading-kernel";

import { PerpMarket } from "../entities/PerpMarket";
import { summarizeOrderConfirmation } from "./orderConfirmationSummary";

function btcMarket(): PerpMarket {
  return new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function ethMarket(): PerpMarket {
  return new PerpMarket({
    coin: "ETH",
    assetIndex: 1,
    szDecimals: 4,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
}

const feeRates = { takerRate: "0.00045", makerRate: "0.00015" };

describe("summarizeOrderConfirmation", () => {
  it("TWAP confirmation 只发布已经按当前 side 坍缩的 trigger 与 price bound", () => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "twap",
        market: btcMarket(),
        side: "buy",
        size: "0.5",
        minutes: 30,
        randomize: true,
        reduceOnly: true,
        trigger: { price: "51000", above: true },
        priceBound: "52000",
      },
      referencePrice: "50000",
    });

    expect(summary.order).toEqual({
      kind: "twap",
      minutes: 30,
      sizePerSuborder: null,
      randomize: true,
      trigger: { price: "51000", above: true },
      priceBound: { kind: "max", value: "52000" },
    });
    expect(summary.reduceOnly).toBe(true);
  });

  it.each([
    // 均分档：0.5 / 61 子单
    { size: "0.5", price: "50000" },
    // min-slice 抬档：均分量 1/61 < 10 ÷ 100，每子单抬到 $10 名义值
    { size: "1", price: "100" },
  ])("TWAP：sizePerSuborder 与 computeTwapSchedule 同源（$size @ $price）", ({ size, price }) => {
    const twapSchedule = computeTwapSchedule(
      { days: "0", hours: "0", minutes: "30" },
      { size, price },
    );
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "twap",
        market: btcMarket(),
        side: "buy",
        size,
        minutes: twapSchedule.totalMinutes,
        randomize: false,
      },
      referencePrice: price,
      twapSchedule,
    });

    expect(summary.order.kind === "twap" && summary.order.sizePerSuborder?.toFixed()).toBe(
      twapSchedule.sizePerSuborder.toFixed(),
    );
  });

  it("TWAP：时长非法 / 估不出 / 无调度 ⇒ sizePerSuborder 为 null（不是 0）", () => {
    const request = {
      kind: "twap",
      market: btcMarket(),
      side: "buy",
      size: "0.5",
      minutes: 4,
      randomize: false,
    } as const;
    const invalid = computeTwapSchedule(
      { days: "0", hours: "0", minutes: "4" },
      { size: "0.5", price: "50000" },
    );
    const empty = computeTwapSchedule({ days: "0", hours: "0", minutes: "30" }, { size: "" });

    for (const twapSchedule of [invalid, empty, null, undefined]) {
      const summary = summarizeOrderConfirmation({ request, twapSchedule });
      expect(summary.order.kind === "twap" && summary.order.sizePerSuborder).toBeNull();
    }
  });

  it("GTC limit：完整协议开关 + 名义价值 + 最坏 taker 费", () => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "limit",
        market: btcMarket(),
        side: "buy",
        size: "0.5",
        price: "2000",
        tif: "Gtc",
      },
      feeRates,
    });

    expect(summary).toMatchObject({
      tif: "Gtc",
      reduceOnly: false,
      aggressiveLimitPriceSide: null,
      order: { kind: "limit", price: "2000" },
      fee: { tier: "taker", rate: "0.00045" },
    });
    expect(summary.orderValue?.toString()).toBe("1000");
    expect(summary.fee.estimated?.toString()).toBe("0.45");
  });

  it("ALO limit：只发布 TIF 且按 maker 费估算", () => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "limit",
        market: btcMarket(),
        side: "buy",
        size: "0.5",
        price: "2000",
        tif: "Alo",
      },
      feeRates,
    });

    expect(summary).toMatchObject({ tif: "Alo" });
    expect(summary).not.toHaveProperty("postOnly");
    expect(summary.fee.estimated?.toString()).toBe("0.15");
  });

  it.each([
    ["buy 穿 ask 超过 3%", "buy", "103.01", "Gtc", "ask"],
    ["sell 穿 bid 超过 3%", "sell", "96.99", "Gtc", "bid"],
    ["IOC buy 穿 ask 超过 3%", "buy", "103.01", "Ioc", "ask"],
    ["IOC sell 穿 bid 超过 3%", "sell", "96.99", "Ioc", "bid"],
    ["buy 恰好高于 ask 3%", "buy", "103", "Gtc", null],
    ["sell 恰好低于 bid 3%", "sell", "97", "Gtc", null],
    ["ALO 即使穿 ask 超过 3%", "buy", "103.01", "Alo", null],
  ] as const)("limit aggressive warning：%s", (_, side, price, tif, expectedSide) => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "limit",
        market: btcMarket(),
        side,
        size: "0.5",
        price,
        tif,
      },
      bbo: { bid: new BigNumber("100"), ask: new BigNumber("100") },
      feeRates,
    });

    expect(summary.aggressiveLimitPriceSide).toBe(expectedSide);
  });

  it.each([
    ["限价无效", "invalid", new BigNumber("100")],
    ["对手价缺失", "103.01", undefined],
    ["对手价非正数", "103.01", new BigNumber("0")],
  ] as const)("limit aggressive warning：%s 时不误报", (_, price, ask) => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "limit",
        market: btcMarket(),
        side: "buy",
        size: "0.5",
        price,
        tif: "Gtc",
      },
      bbo: { bid: new BigNumber("100"), ask },
      feeRates,
    });

    expect(summary.aggressiveLimitPriceSide).toBeNull();
  });

  it("market：无用户可选 TIF（wire 为 FrontendMarket，由类型 Tag 表达），按请求中点估算名义价值", () => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "market",
        market: btcMarket(),
        side: "sell",
        size: "0.25",
        mid: "2000",
        slippageBps: 50,
        reduceOnly: true,
      },
      feeRates,
    });

    expect(summary).toMatchObject({ tif: null, reduceOnly: true });
    expect(summary.fee.tier).toBe("taker");
    expect(summary.order).toEqual({ kind: "market", referencePrice: "2000" });
    expect(summary.orderValue?.toString()).toBe("500");
  });

  it.each([
    ["sl", "buy"],
    ["sl", "sell"],
    ["tp", "buy"],
    ["tp", "sell"],
  ] as const)("trigger-market %s %s：不从滑点保护价派生名义价值或费用", (tpsl, side) => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "trigger",
        market: ethMarket(),
        side,
        size: "0.01",
        triggerPrice: "2000",
        limitPrice: "2160",
        isMarket: true,
        tpsl,
      },
      feeRates,
    });

    expect(summary.orderValue).toBeUndefined();
    expect(summary.fee.estimated).toBeUndefined();
    expect(summary.order).toMatchObject({
      kind: "trigger",
      isMarket: true,
      executionPrice: "2160",
    });
    // SL 在 buy 侧、TP 在 sell 侧向上触发。
    expect(summary.order).toMatchObject({
      triggerAbove: tpsl === "sl" ? side === "buy" : side === "sell",
    });
  });

  it.each(["sl", "tp"] as const)("trigger-limit %s：继续按真实限价派生名义价值", (tpsl) => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "trigger",
        market: ethMarket(),
        side: "buy",
        size: "0.01",
        triggerPrice: "2000",
        limitPrice: "2010",
        isMarket: false,
        tpsl,
      },
      feeRates,
    });

    expect(summary.orderValue?.toString()).toBe("20.1");
    expect(summary.fee.estimated?.toString()).toBe("0.009045");
    expect(summary.order).toMatchObject({
      kind: "trigger",
      isMarket: false,
      executionPrice: "2010",
    });
  });

  it("缺少费率时 estimatedFee 保持 unavailable，不伪造为真零", () => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "limit",
        market: ethMarket(),
        side: "buy",
        size: "0.01",
        price: "2010",
        tif: "Gtc",
      },
    });

    expect(summary.orderValue?.toString()).toBe("20.1");
    expect(summary.fee.estimated).toBeUndefined();
  });

  it("TWAP：无 TIF，使用调用方提供的实时参考价", () => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "twap",
        market: btcMarket(),
        side: "buy",
        size: "0.5",
        minutes: 30,
        randomize: false,
      },
      referencePrice: "2100",
      feeRates,
    });

    expect(summary.tif).toBeNull();
    expect(summary.orderValue?.toString()).toBe("1050");
  });

  it("Scale：确认摘要发布逐腿舍入后的实际总量与首末腿", () => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "scale",
        market: ethMarket(),
        side: "buy",
        size: "0.05",
        totalOrders: "5",
        startPrice: "1850",
        endPrice: "1750",
        sizeSkew: "2",
        tif: "Gtc",
      },
      feeRates,
    });

    if (summary.order.kind !== "scale" || !summary.order.ladder)
      throw new Error("Expected Scale confirmation details");
    const scale = summary.order.ladder;
    expect(summary.size.toString()).toBe("0.0498");
    expect(summary.order.sizeSkew).toBe("2");
    expect(scale.numberOfOrders).toBe(5);
    expect(scale.start.price.toString()).toBe("1850");
    expect(scale.start.size.toString()).toBe("0.0066");
    expect(scale.end.price.toString()).toBe("1750");
    expect(scale.end.size.toString()).toBe("0.0133");
    expect(summary.orderValue?.toString()).toBe("89.2225");
  });

  // 🔒 SIGLA-495 对拍锁：确认摘要的 Order Value 必须是逐腿阶梯真值，不是 size × mark。
  it("Scale SIGLA-495 对拍：0.0004 BTC / 90k→91k / N=2 / skew=1 → 首末腿各 0.00020、Order Value 36.20", () => {
    const market = new PerpMarket({
      coin: "BTC",
      assetIndex: 0,
      szDecimals: 5,
      maxLeverage: 40,
      onlyIsolated: false,
      isDelisted: false,
    });
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "scale",
        market,
        side: "sell",
        size: "0.0004",
        totalOrders: "2",
        startPrice: "90000",
        endPrice: "91000",
        sizeSkew: "1",
        tif: "Gtc",
      },
      // mark 参考价存在也不得被 Scale 采用：referencePrice 只服务没有自带价格的订单类型。
      referencePrice: "78525",
      feeRates,
    });

    if (summary.order.kind !== "scale" || !summary.order.ladder)
      throw new Error("Expected Scale confirmation details");
    const scale = summary.order.ladder;
    expect(scale.numberOfOrders).toBe(2);
    expect(scale.start.size.toFixed(5)).toBe("0.00020");
    expect(scale.start.price.toString()).toBe("90000");
    expect(scale.end.size.toFixed(5)).toBe("0.00020");
    expect(scale.end.price.toString()).toBe("91000");
    expect(summary.orderValue?.toFixed(2)).toBe("36.20");
    // 反例：按 mark 估值是 31.41，必须与阶梯口径分得开。
    expect(summary.orderValue?.toFixed(2)).not.toBe("31.41");
    expect(summary.fee.estimated?.toFixed(5)).toBe(
      new BigNumber("36.2").times(feeRates.takerRate).toFixed(5),
    );
  });

  it("Scale：Size Skew 空串回落 1（与提交口径一致）", () => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "scale",
        market: ethMarket(),
        side: "buy",
        size: "0.05",
        totalOrders: "5",
        startPrice: "1850",
        endPrice: "1750",
        sizeSkew: "",
        tif: "Gtc",
      },
    });

    expect(summary.order).toMatchObject({ kind: "scale", sizeSkew: "1" });
  });

  it.each([
    ["升序", "1750", "1850"],
    ["同价", "1800", "1800"],
  ])("Scale %s：首末腿保持 ladder 数组顺序", (_, startPrice, endPrice) => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "scale",
        market: ethMarket(),
        side: "buy",
        size: "0.05",
        totalOrders: "5",
        startPrice,
        endPrice,
        sizeSkew: "2",
        tif: "Gtc",
      },
      feeRates,
    });

    if (summary.order.kind !== "scale" || !summary.order.ladder)
      throw new Error("Expected Scale confirmation details");
    const scale = summary.order.ladder;
    expect(scale.start.price.toString()).toBe(startPrice);
    expect(scale.end.price.toString()).toBe(endPrice);
  });
});

describe("summarizeOrderConfirmation · 随单 TP/SL 子腿投影", () => {
  it("买入父单：TP 向上触发、SL 向下触发，子腿数量等于父单", () => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "limit",
        market: btcMarket(),
        side: "buy",
        size: "0.5",
        price: "60000",
        tif: "Gtc",
        attachedTpsl: [
          { kind: "tp", triggerPrice: "90000", limitPrice: "82800", isMarket: true },
          { kind: "sl", triggerPrice: "50000", limitPrice: "46000", isMarket: true },
        ],
      },
      feeRates,
    });

    expect(summary.attachedTpsl).toEqual([
      {
        kind: "tp",
        execution: "market",
        triggerAbove: true,
        triggerPrice: "90000",
        limitPrice: null,
        size: "0.5",
      },
      {
        kind: "sl",
        execution: "market",
        triggerAbove: false,
        triggerPrice: "50000",
        limitPrice: null,
        size: "0.5",
      },
    ]);
  });

  it("卖出父单：触发方向整体翻转（TP 向下、SL 向上）", () => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "market",
        market: btcMarket(),
        side: "sell",
        size: "0.25",
        slippageBps: 800,
        mid: "60000",
        attachedTpsl: [
          { kind: "tp", triggerPrice: "50000", limitPrice: "54000", isMarket: true },
          { kind: "sl", triggerPrice: "70000", limitPrice: "75600", isMarket: true },
        ],
      },
      feeRates,
    });

    expect(summary.attachedTpsl.map((leg) => [leg.kind, leg.triggerAbove])).toEqual([
      ["tp", false],
      ["sl", true],
    ]);
    expect(summary.attachedTpsl.every((leg) => leg.size === "0.25")).toBe(true);
  });

  it("限价执行的子腿才发布用户可见限价；市价腿的协议保护价不冒充限价", () => {
    const summary = summarizeOrderConfirmation({
      request: {
        kind: "limit",
        market: btcMarket(),
        side: "buy",
        size: "0.5",
        price: "60000",
        tif: "Gtc",
        attachedTpsl: [{ kind: "tp", triggerPrice: "90000", limitPrice: "89500", isMarket: false }],
      },
      feeRates,
    });

    expect(summary.attachedTpsl).toEqual([
      {
        kind: "tp",
        execution: "limit",
        triggerAbove: true,
        triggerPrice: "90000",
        limitPrice: "89500",
        size: "0.5",
      },
    ]);
  });

  it("无随单 TP/SL 的订单（含非 limit/market 类型）发布空腿列表", () => {
    const withoutLegs = summarizeOrderConfirmation({
      request: {
        kind: "limit",
        market: btcMarket(),
        side: "buy",
        size: "0.5",
        price: "60000",
        tif: "Gtc",
      },
      feeRates,
    });
    const trigger = summarizeOrderConfirmation({
      request: {
        kind: "trigger",
        market: btcMarket(),
        side: "sell",
        size: "0.5",
        triggerPrice: "50000",
        limitPrice: "46000",
        isMarket: true,
        tpsl: "sl",
      },
      feeRates,
    });

    expect(withoutLegs.attachedTpsl).toEqual([]);
    expect(trigger.attachedTpsl).toEqual([]);
  });
});
