import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import { orderDraftTestDriver, seedOrderDraft } from "../../../testing";
import {
  closeSizeFromPct,
  orderDraftPatchForBookLevel,
  orderDraftPatchForSizeRatio,
  resolveOrderSizeRatio,
  type OrderSizeContext,
} from "./OrderSubmission";

/**
 * OrderSubmission — 下单数量解析 / 滑杆与盘口回填 patch / 平仓数量（application 层，React-free）。
 * 逐侧裁决的用例在 `../ticket/PerpsOrderTicketRuntime.verdict.test.ts`（经 runtime 测试面）。
 */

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

function draft(overrides: Partial<OrderDraft> = {}): OrderDraft {
  return {
    side: "buy",
    tab: "limit",
    orderBasis: "size",
    sizeInput: "1",
    valueInput: "",
    marginInput: "",
    price: "50000",
    triggerPrice: "",
    tif: "Gtc",
    reduceOnly: false,
    tpsl: {
      enabled: false,
      tpTriggerPrice: "",
      slTriggerPrice: "",
      tpGain: "",
      slLoss: "",
      amountUnit: "%",
      tpInputSource: "trigger",
      slInputSource: "trigger",
    },
    twapRunningDays: "",
    twapRunningHours: "",
    twapRunningMinutes: "30",
    twapRandomize: false,
    twapAdvancedEnabled: false,
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
    scaleStartPrice: "",
    scaleEndPrice: "",
    scaleTotalOrders: "",
    scaleSizeSkew: "1",
    trailingRetracement: "",
    trailingRetracementUnit: "percent",
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
    ...overrides,
  };
}

function ctx(overrides: Partial<OrderSizeContext> = {}): OrderSizeContext {
  return {
    market: btcMarket(),
    leverage: 10,
    marginMode: "cross",
    canUseTradingMode: true,
    ...overrides,
  };
}

describe("orderDraftPatchForBookLevel", () => {
  const capacity = new TradeCapacity({
    tradingMode: { marginMode: "cross", leverage: 10 },
    coin: "BTC",
    availableToTrade: ["100", "100"],
    maxTradeSzs: ["2", "3"],
    markPx: "100",
  });
  const sigla375Market = new PerpMarket({
    coin: "ETH",
    assetIndex: 1,
    szDecimals: 4,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
  const sigla375Capacity = new TradeCapacity({
    tradingMode: { marginMode: "cross", leverage: 25 },
    coin: "ETH",
    availableToTrade: ["619.97", "628.77"],
    maxTradeSzs: ["6.3239", "6.4034"],
    markPx: "2450",
  });
  const sigla375PresetPrices = ["1000", "1500", "2200", "2900"];

  it("Price 列只回价格，且 Scale tab 不变", () => {
    expect(
      orderDraftPatchForBookLevel(
        draft({ tab: "scale", sizeInput: "1" }),
        { market: btcMarket(), capacity },
        {
          level: { px: "100", total: "5", totalQuote: "500" },
          side: "ask",
          column: "price",
          unit: "base",
        },
      ),
    ).toEqual({ price: "100", tab: "scale" });
  });

  it("Size/Total 按当前下单 side 的 Max 截断，不按盘口行 side 翻转", () => {
    const patches = (["bid", "ask"] as const).map((side) =>
      orderDraftPatchForBookLevel(
        draft({ side: "buy", tab: "market" }),
        { market: btcMarket(), capacity },
        {
          level: { px: "100", total: "5", totalQuote: "500" },
          side,
          column: "size",
          unit: "base",
        },
      ),
    );

    expect(patches).toEqual([
      { price: "100", tab: "limit", orderBasis: "size", sizeInput: "2" },
      { price: "100", tab: "limit", orderBasis: "size", sizeInput: "2" },
    ]);
  });

  it("普通单 base 回填恒夹原始服务端 Max，不受点击前 Price 影响（SIGLA-375）", () => {
    const sizeInputs = sigla375PresetPrices.map(
      (price) =>
        orderDraftPatchForBookLevel(
          draft({ side: "buy", price }),
          { market: sigla375Market, capacity: sigla375Capacity },
          {
            level: { px: "2000", total: "24.30", totalQuote: "48600" },
            side: "bid",
            column: "total",
            unit: "base",
          },
        )?.sizeInput,
    );

    expect(sizeInputs).toEqual(["6.3239", "6.3239", "6.3239", "6.3239"]);
  });

  it("普通单 quote 回填用原始服务端 Max 乘被点档位价格，不受点击前 Price 影响", () => {
    const valueInputs = sigla375PresetPrices.map(
      (price) =>
        orderDraftPatchForBookLevel(
          draft({ side: "buy", price }),
          { market: sigla375Market, capacity: sigla375Capacity },
          {
            level: { px: "2000", total: "24.30", totalQuote: "48600" },
            side: "bid",
            column: "total",
            unit: "quote",
          },
        )?.valueInput,
    );

    expect(valueInputs).toEqual(["12647.8", "12647.8", "12647.8", "12647.8"]);
  });

  it("quote 单位消费逐档累计 quote，不能退化为累计 base × 当前档价", () => {
    expect(
      orderDraftPatchForBookLevel(
        draft({ side: "buy", tab: "stopMarket" }),
        { market: btcMarket() },
        {
          level: { px: "98", total: "4", totalQuote: "394" },
          side: "ask",
          column: "total",
          unit: "quote",
        },
      ),
    ).toMatchObject({ tab: "stopLimit", orderBasis: "value", valueInput: "394" });
  });

  it("quote 单位按当前 draft side 的 Max × clicked price 截断真实累计 quote", () => {
    expect(
      orderDraftPatchForBookLevel(
        draft({ side: "sell" }),
        { market: btcMarket(), capacity },
        {
          level: { px: "98", total: "4", totalQuote: "394" },
          side: "bid",
          column: "size",
          unit: "quote",
        },
      ),
    ).toMatchObject({ orderBasis: "value", valueInput: "294" });
  });

  it("无 capacity 时不臆造 0，按累计量回填", () => {
    expect(
      orderDraftPatchForBookLevel(
        draft(),
        { market: btcMarket() },
        {
          level: { px: "100", total: "1.234", totalQuote: "123.4" },
          side: "ask",
          column: "size",
          unit: "base",
        },
      ),
    ).toMatchObject({ sizeInput: "1.234" });
  });

  it.each([
    { px: "", total: "4", totalQuote: "394" },
    { px: "0", total: "4", totalQuote: "394" },
    { px: "Infinity", total: "4", totalQuote: "394" },
    { px: "98", total: "NaN", totalQuote: "394" },
    { px: "98", total: "-1", totalQuote: "394" },
    { px: "98", total: "4", totalQuote: "Infinity" },
    { px: "98", total: "4", totalQuote: "-1" },
  ])("非法盘口累计输入 $px/$total/$totalQuote 不生成草稿 patch", (level) => {
    expect(
      orderDraftPatchForBookLevel(
        draft(),
        { market: btcMarket(), capacity },
        {
          level,
          side: "ask",
          column: "total",
          unit: "quote",
        },
      ),
    ).toBeNull();
  });
});

describe("closeSizeFromPct — 市价平仓 pct→size 唯一实现", () => {
  function position(signedSize: string): Position {
    return new Position({
      coin: "BTC",
      signedSize,
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
  }

  it("pct=50 → |持仓| × 0.5（纯 BigNumber）", () => {
    expect(closeSizeFromPct(position("3"), 50).toFixed()).toBe("1.5");
  });

  it("short 持仓取绝对值", () => {
    expect(closeSizeFromPct(position("-2"), 100).toFixed()).toBe("2");
  });

  it("pct>100 收敛为全平", () => {
    expect(closeSizeFromPct(position("2"), 150).toFixed()).toBe("2");
  });

  it("pct≤0 → 0（无可平）", () => {
    expect(closeSizeFromPct(position("2"), 0).toFixed()).toBe("0");
    expect(closeSizeFromPct(position("2"), -5).toFixed()).toBe("0");
  });
});

/**
 * SIGLA-70 回归：滑杆分母曾是 `MarginService.maxOrderSize`（账户级可用保证金反算，买卖同值），
 * 买方向因此比官方少约 3%。判官是 HL 服务端逐侧值 `activeAssetData.maxTradeSzs[side]`。
 */
describe("订单数量百分比派生 — 分母逐方向（SIGLA-70）", () => {
  const capacity = new TradeCapacity({
    tradingMode: { marginMode: "cross", leverage: 10 },
    coin: "BTC",
    availableToTrade: ["584.97002", "534.196385"],
    maxTradeSzs: ["6.1592", "5.6246"],
    markPx: "50000",
  });

  it("同一比例，买卖两侧各按自己那一档上限解析为整数", () => {
    const withCapacity = ctx({ capacity });
    const buyDraft = draft({ sizeInput: "3.079" });
    const sellDraft = draft({ side: "sell", sizeInput: "2.812" });
    const buy = resolveOrderSizeRatio(buyDraft, withCapacity);
    const sell = resolveOrderSizeRatio(sellDraft, withCapacity);

    expect(buy).toBe(50);
    expect(sell).toBe(50);
  });

  it("Size 1 ETH 按买卖方向分别显示 14% / 12%，卖向 50% 反填 4.0627 ETH — SIGLA-216", () => {
    const ethMarket = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    const directionalCapacity = new TradeCapacity({
      tradingMode: { marginMode: "cross", leverage: 10 },
      coin: "ETH",
      availableToTrade: ["528", "623"],
      maxTradeSzs: ["7.3154", "8.1254"],
      markPx: "1800",
    });
    const withCapacity = ctx({ market: ethMarket, capacity: directionalCapacity });
    const buyDraft = draft({ price: "1800", sizeInput: "1" });
    const sellDraft = draft({ side: "sell", price: "1800", sizeInput: "1" });

    expect(resolveOrderSizeRatio(buyDraft, withCapacity)).toBe(14);
    expect(resolveOrderSizeRatio(sellDraft, withCapacity)).toBe(12);
    expect(orderDraftPatchForSizeRatio(sellDraft, withCapacity, 50)).toEqual({
      sizeInput: "4.0627",
    });
  });

  it("无 capacity（未连钱包 / 首帧未到）→ 滑杆解析为 0，不拿账户级标量顶替", () => {
    expect(resolveOrderSizeRatio(draft({ sizeInput: "1" }), ctx())).toBe(0);
    expect(orderDraftPatchForSizeRatio(draft({ sizeInput: "1" }), ctx(), 50)).toEqual({});
  });

  it.each([100, 50, 0])(
    "普通单已知零额度：比例 %s 经公开编辑口清空当前 basis（SIGLA-1162）",
    (ratio) => {
      const zeroCapacity = new TradeCapacity({
        tradingMode: { marginMode: "cross", leverage: 10 },
        coin: "BTC",
        availableToTrade: ["0", "100"],
        maxTradeSzs: ["0", "2"],
        markPx: "50000",
      });
      for (const [orderBasis, field] of [
        ["size", "sizeInput"],
        ["value", "valueInput"],
        ["margin", "marginInput"],
      ] as const) {
        seedOrderDraft(draft({ orderBasis, valueInput: "50000", marginInput: "5000" }), "BTC");
        expect(
          orderDraftTestDriver.dispatch(
            { type: "applySizeRatio", ratio },
            orderDraftTestDriver.createContext(ctx({ capacity: zeroCapacity })),
          ),
        ).toMatchObject({ status: "accepted", changed: true });
        expect(orderDraftTestDriver.read()[field]).toBe("");
      }
      seedOrderDraft(draft({ side: "sell", sizeInput: "0.5" }), "BTC");
      expect(
        orderDraftTestDriver.dispatch(
          { type: "applySizeRatio", ratio: 50 },
          orderDraftTestDriver.createContext(ctx({ capacity: zeroCapacity })),
        ),
      ).toMatchObject({ status: "accepted", changed: true });
      expect(orderDraftTestDriver.read().sizeInput).toBe("1");
    },
  );

  it("滑杆归零时清空当前 basis 且不调用非法的 formatSize(0)", () => {
    const withCapacity = ctx({ capacity });
    expect(orderDraftPatchForSizeRatio(draft({ sizeInput: "1" }), withCapacity, 0)).toEqual({
      sizeInput: "",
    });
  });
});
