import { describe, expect, it } from "vitest";

import { decodeMarketMessage } from "./marketFrame";

describe("decodeMarketMessage — Polymarket market channel 帧解码", () => {
  // 档位序 = **实测序**（bids 升 / asks 降），非官方文档所称的反序——见 marketFrame.bestPrice 注释。
  // 本 fixture 照 2026-07-16 spike 的真实帧形状（World Cup/Spain）缩比：最优价在两侧的**末档**。
  it("book 帧 → bestBid/bestAsk 取末档（实测序：bids 升序 / asks 降序）", () => {
    const obs = decodeMarketMessage([
      {
        event_type: "book",
        asset_id: "tok1",
        market: "0xcond",
        bids: [
          { price: "0.50", size: "200" },
          { price: "0.52", size: "100" },
        ],
        asks: [
          { price: "0.56", size: "300" },
          { price: "0.54", size: "80" },
        ],
        timestamp: "1700000000000",
        hash: "h",
      },
    ]);
    expect(obs).toEqual([
      { assetId: "tok1", bestBid: "0.52", bestAsk: "0.54", lastTradePrice: null },
    ]);
  });

  // 回归闸：旧实现取 `[0]`，在真实序下会得到「最差档」——即 bestBid=灰尘买价 / bestAsk=天价卖价，
  // 价差被 observedProbability 的 10¢ 守卫判为宽价差而静默退化。用实测量级的灰尘档钉死这个方向。
  it("book 帧 → 深盘口下不得取首档（首档是最差价，取错会静默退化成宽价差）", () => {
    const obs = decodeMarketMessage([
      {
        event_type: "book",
        asset_id: "deep",
        bids: [
          { price: "0.001", size: "4336085.72" },
          { price: "0.580", size: "1105377.81" },
          { price: "0.581", size: "126756.38" },
        ],
        asks: [
          { price: "0.999", size: "8407258.52" },
          { price: "0.583", size: "31828.37" },
          { price: "0.582", size: "20228.44" },
        ],
      },
    ]);
    expect(obs).toEqual([
      { assetId: "deep", bestBid: "0.581", bestAsk: "0.582", lastTradePrice: null },
    ]);
  });

  it("price_change 帧 → 每条 change 一个 observation，取其 best_bid/best_ask", () => {
    const obs = decodeMarketMessage([
      {
        event_type: "price_change",
        market: "0xcond",
        price_changes: [
          {
            asset_id: "tokA",
            price: "0.4",
            size: "10",
            side: "BUY",
            best_bid: "0.39",
            best_ask: "0.41",
          },
          {
            asset_id: "tokB",
            price: "0.7",
            size: "5",
            side: "SELL",
            best_bid: "0.69",
            best_ask: "0.71",
          },
        ],
        timestamp: "1700000000001",
      },
    ]);
    expect(obs).toEqual([
      { assetId: "tokA", bestBid: "0.39", bestAsk: "0.41", lastTradePrice: null },
      { assetId: "tokB", bestBid: "0.69", bestAsk: "0.71", lastTradePrice: null },
    ]);
  });

  it("last_trade_price 帧 → 仅 lastTradePrice", () => {
    const obs = decodeMarketMessage([
      {
        event_type: "last_trade_price",
        asset_id: "tok9",
        market: "0xcond",
        price: "0.63",
        size: "12",
        side: "BUY",
      },
    ]);
    expect(obs).toEqual([
      { assetId: "tok9", bestBid: null, bestAsk: null, lastTradePrice: "0.63" },
    ]);
  });

  it("单个对象（非数组）也归一化处理", () => {
    const obs = decodeMarketMessage({
      event_type: "last_trade_price",
      asset_id: "solo",
      price: "0.5",
    });
    expect(obs).toEqual([{ assetId: "solo", bestBid: null, bestAsk: null, lastTradePrice: "0.5" }]);
  });

  it("空盘口（bids/asks 缺失或空）→ bestBid/bestAsk null，不崩", () => {
    const obs = decodeMarketMessage([
      { event_type: "book", asset_id: "empty", bids: [], asks: [] },
    ]);
    expect(obs).toEqual([{ assetId: "empty", bestBid: null, bestAsk: null, lastTradePrice: null }]);
  });

  it("未知 event_type / tick_size_change / best_bid_ask → 忽略（返回空，非崩）", () => {
    expect(decodeMarketMessage([{ event_type: "tick_size_change", asset_id: "x" }])).toEqual([]);
    expect(decodeMarketMessage([{ event_type: "new_market" }])).toEqual([]);
  });

  it("缺 asset_id 的事件跳过；malformed 输入 → 空数组", () => {
    expect(decodeMarketMessage([{ event_type: "book", bids: [], asks: [] }])).toEqual([]);
    expect(decodeMarketMessage(null)).toEqual([]);
    expect(decodeMarketMessage("PONG")).toEqual([]);
    expect(decodeMarketMessage(42)).toEqual([]);
  });
});
