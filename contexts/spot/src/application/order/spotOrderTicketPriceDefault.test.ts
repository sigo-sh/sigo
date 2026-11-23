import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it } from "vitest";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import { seedSpotOrderDraft, spotOrderDraftTestDriver } from "../../testing";

const purrMarket = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "@0",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: true,
  isStrict: false,
});

const hypeMarket = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 150,
  wsCoin: "@150",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000002",
  isCanonical: false,
  isStrict: false,
});

function contextFor(market: SpotMarket, mid?: string) {
  return spotOrderDraftTestDriver.createContext({
    market,
    availableBase: new BigNumber(100),
    availableQuote: new BigNumber(1000),
    maxSlippageBps: 800,
    ...(mid !== undefined ? { mid } : {}),
  });
}

const sync = spotOrderDraftTestDriver.synchronizeMarket;
const read = spotOrderDraftTestDriver.read;

describe("spot Limit Price 默认值（SIGLA-1105）", () => {
  beforeEach(() => seedSpotOrderDraft({ orderType: "limit" }));

  it("冷载入 Limit：等到首个 mid 才按 side 量化预填 Price，Size 保持为空", () => {
    sync({ market: purrMarket });
    expect(read()).toMatchObject({ price: "", sizeInput: "", valueInput: "" });

    // 5 位有效数字：buy 向下取整到合法 tick（与 Mid 按钮 / 写路径同一个门）。
    sync({ market: purrMarket, mid: "4.602456" });
    expect(read()).toMatchObject({ price: "4.6024", sizeInput: "", valueInput: "" });
  });

  it("sell 侧按 sell 方向量化", () => {
    seedSpotOrderDraft({ orderType: "limit", side: "sell" });
    sync({ market: purrMarket, mid: "4.602456" });
    expect(read().price).toBe("4.6025");
  });

  it("同市场只吃首个 mid：实时 mid 跳动不改写已预填的 Price", () => {
    sync({ market: purrMarket, mid: "4.6024" });
    sync({ market: purrMarket, mid: "4.7" });
    expect(read().price).toBe("4.6024");
  });

  it("首个 mid 到达前用户已手填 Price：不被覆盖", () => {
    sync({ market: purrMarket });
    spotOrderDraftTestDriver.dispatch({ type: "enterPrice", value: "4.5" }, contextFor(purrMarket));
    sync({ market: purrMarket, mid: "4.6024" });
    expect(read().price).toBe("4.5");
  });

  it("用户改写或清空自动价后，后续 mid 不回填", () => {
    sync({ market: purrMarket, mid: "4.6024" });
    spotOrderDraftTestDriver.dispatch(
      { type: "enterPrice", value: "4.55" },
      contextFor(purrMarket, "4.6024"),
    );
    sync({ market: purrMarket, mid: "4.7" });
    expect(read().price).toBe("4.55");

    spotOrderDraftTestDriver.dispatch(
      { type: "enterPrice", value: "" },
      contextFor(purrMarket, "4.7"),
    );
    sync({ market: purrMarket, mid: "4.8" });
    expect(read().price).toBe("");
  });

  it("Market → Limit 切 tab 时按当前 mid 预填，之后 mid 跳动不改写", () => {
    seedSpotOrderDraft({ orderType: "market" });
    sync({ market: purrMarket, mid: "4.6024" });
    expect(read().price).toBe("");

    spotOrderDraftTestDriver.dispatch(
      { type: "switchOrderType", orderType: "limit" },
      contextFor(purrMarket, "4.6024"),
    );
    expect(read()).toMatchObject({ orderType: "limit", price: "4.6024", sizeInput: "" });

    sync({ market: purrMarket, mid: "4.7" });
    expect(read().price).toBe("4.6024");
  });

  it("Market → Limit 切 tab 时 mid 未到：mid 首次到达再填", () => {
    seedSpotOrderDraft({ orderType: "market" });
    sync({ market: purrMarket });
    spotOrderDraftTestDriver.dispatch(
      { type: "switchOrderType", orderType: "limit" },
      contextFor(purrMarket),
    );
    expect(read().price).toBe("");

    sync({ market: purrMarket, mid: "4.6024" });
    expect(read().price).toBe("4.6024");
  });

  it("Limit(自动价) → Market → Limit 且 mid 未到：mid 首次到达再填", () => {
    sync({ market: purrMarket, mid: "4.6024" });
    spotOrderDraftTestDriver.dispatch(
      { type: "switchOrderType", orderType: "market" },
      contextFor(purrMarket),
    );
    spotOrderDraftTestDriver.dispatch(
      { type: "switchOrderType", orderType: "limit" },
      contextFor(purrMarket),
    );
    expect(read().price).toBe("");

    sync({ market: purrMarket, mid: "4.7" });
    expect(read().price).toBe("4.7");
  });

  it("用户值所在的 Limit → Market → Limit：切 tab 清空后照常预填", () => {
    sync({ market: purrMarket, mid: "4.6024" });
    spotOrderDraftTestDriver.dispatch({ type: "enterPrice", value: "4.5" }, contextFor(purrMarket));
    spotOrderDraftTestDriver.dispatch(
      { type: "switchOrderType", orderType: "market" },
      contextFor(purrMarket),
    );
    spotOrderDraftTestDriver.dispatch(
      { type: "switchOrderType", orderType: "limit" },
      contextFor(purrMarket),
    );
    sync({ market: purrMarket, mid: "4.7" });
    expect(read().price).toBe("4.7");
  });

  it("偏好恢复从 Limit 切走（reducer 不清价）：同步时清掉仍是自动值的价", () => {
    sync({ market: purrMarket, mid: "4.6024" });
    spotOrderDraftTestDriver.dispatch({
      type: "restorePreferences",
      preferences: { orderType: "twap", timeInForce: "Gtc", sizeUnit: "base" },
    });
    sync({ market: purrMarket, mid: "4.7" });
    expect(read()).toMatchObject({ orderType: "twap", price: "" });
  });

  it("偏好恢复到 Limit（无行情上下文）后，mid 到达即预填", () => {
    seedSpotOrderDraft({ orderType: "market" });
    sync({ market: purrMarket });
    spotOrderDraftTestDriver.dispatch({
      type: "restorePreferences",
      preferences: { orderType: "limit", timeInForce: "Gtc", sizeUnit: "base" },
    });
    sync({ market: purrMarket, mid: "4.6024" });
    expect(read()).toMatchObject({ orderType: "limit", price: "4.6024" });
  });

  it("离开 Limit 时自动价清掉；非 Limit 订单类型不预填", () => {
    sync({ market: purrMarket, mid: "4.6024" });
    spotOrderDraftTestDriver.dispatch(
      { type: "switchOrderType", orderType: "market" },
      contextFor(purrMarket, "4.6024"),
    );
    expect(read()).toMatchObject({ orderType: "market", price: "" });

    for (const orderType of ["chase", "scale", "twap"] as const) {
      spotOrderDraftTestDriver.dispatch(
        { type: "switchOrderType", orderType },
        contextFor(purrMarket, "4.6024"),
      );
      sync({ market: purrMarket, mid: "4.7" });
      expect(read()).toMatchObject({ orderType, price: "", scaleStartPrice: "" });
    }
  });

  it("切市场：自动价跟到新市场 mid（按新市场精度量化）", () => {
    sync({ market: purrMarket, mid: "4.6024" });
    sync({ market: hypeMarket });
    expect(read().price).toBe("");

    sync({ market: hypeMarket, mid: "25.123456" });
    expect(read().price).toBe("25.123");
  });

  it("切市场：用户值按既有重置规则清掉，新市场 mid 照常预填（SIGLA-491）", () => {
    sync({ market: purrMarket, mid: "4.6024" });
    spotOrderDraftTestDriver.dispatch(
      { type: "enterPrice", value: "4.5" },
      contextFor(purrMarket, "4.6024"),
    );
    spotOrderDraftTestDriver.dispatch(
      { type: "enterSize", value: "10" },
      contextFor(purrMarket, "4.6024"),
    );

    sync({ market: hypeMarket, mid: "25.123456" });
    expect(read()).toMatchObject({ price: "25.123", sizeInput: "" });
  });
});
