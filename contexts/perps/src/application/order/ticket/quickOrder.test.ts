import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import {
  createQuickOrderDraft,
  createQuickOrderTicket,
  resolveQuickOrderSelection,
  resolveQuickOrderTicketTab,
  resolveQuickTriggerTab,
} from "./quickOrder";

function market(): PerpMarket {
  return new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
}

describe("resolveQuickOrderSelection", () => {
  it("所选价高于 mark → Sell 快捷单，突破方向为 Buy", () => {
    expect(resolveQuickOrderSelection(market(), "51000", "50000")).toEqual({
      status: "ready",
      price: "51000",
      displayPrice: "51,000",
      side: "sell",
      breakoutSide: "buy",
    });
  });

  it("所选价低于 mark → Buy 快捷单，突破方向为 Sell", () => {
    expect(resolveQuickOrderSelection(market(), "49000", "50000")).toEqual({
      status: "ready",
      price: "49000",
      displayPrice: "49,000",
      side: "buy",
      breakoutSide: "sell",
    });
  });

  it("所选价等于 mark → 不给快捷方向，但保留合法展示价", () => {
    expect(resolveQuickOrderSelection(market(), "50000", "50000")).toEqual({
      status: "equal",
      price: "50000",
      displayPrice: "50,000",
    });
  });

  it("mark 缺失 → 仅保留复制/画线所需的合法价格", () => {
    expect(resolveQuickOrderSelection(market(), "51000", undefined)).toEqual({
      status: "marketUnavailable",
      price: "51000",
      displayPrice: "51,000",
    });
  });
});

describe("resolveQuickTriggerTab", () => {
  it("追势方向映射 Stop，逆势方向映射 Take", () => {
    expect(resolveQuickTriggerTab("buy", false, "51000", "50000")).toBe("stopLimit");
    expect(resolveQuickTriggerTab("sell", false, "51000", "50000")).toBe("takeLimit");
    expect(resolveQuickTriggerTab("sell", true, "49000", "50000")).toBe("stopMarket");
    expect(resolveQuickTriggerTab("buy", true, "49000", "50000")).toBe("takeMarket");
  });

  it("价格缺失、非法或相等时不臆造 TP/SL 方向", () => {
    expect(resolveQuickTriggerTab("buy", false, "", "50000")).toBeNull();
    expect(resolveQuickTriggerTab("buy", false, "50000", "50000")).toBeNull();
    expect(resolveQuickTriggerTab("buy", false, "51000", undefined)).toBeNull();
  });
});

describe("createQuickOrderTicket", () => {
  const readySelection = resolveQuickOrderSelection(market(), "51000", "50000");

  it("把 Plus 菜单动作映射为独立快捷订单意图", () => {
    expect(createQuickOrderTicket(readySelection, "limit")).toEqual({
      mode: "limit",
      side: "sell",
      amount: "",
      price: "51000",
      triggerPrice: "",
    });
    expect(createQuickOrderTicket(readySelection, "takeMarket")).toEqual({
      mode: "triggerMarket",
      side: "sell",
      amount: "",
      price: "",
      triggerPrice: "51000",
    });
    expect(createQuickOrderTicket(readySelection, "create")).toEqual({
      mode: "triggerLimit",
      side: "buy",
      amount: "",
      price: "51000",
      triggerPrice: "",
    });
  });

  it("没有明确方向时不臆造 Limit / Take Market 订单", () => {
    const equalSelection = resolveQuickOrderSelection(market(), "50000", "50000");
    expect(createQuickOrderTicket(equalSelection, "limit")).toBeNull();
    expect(createQuickOrderTicket(equalSelection, "takeMarket")).toBeNull();
  });

  it("由订单意图和 mark 统一解析实际 OrderDraft tab", () => {
    const takeMarket = createQuickOrderTicket(readySelection, "takeMarket");
    expect(takeMarket && resolveQuickOrderTicketTab(takeMarket, "50000")).toBe("takeMarket");
  });
});

describe("createQuickOrderDraft", () => {
  it("构建独立 base-size 草稿，固定 GTC 且关闭 Reduce Only", () => {
    const draft = createQuickOrderDraft({
      side: "sell",
      tab: "takeMarket",
      sizeInput: "0.125",
      price: "",
      triggerPrice: "51000",
    });

    expect(draft).toMatchObject({
      side: "sell",
      tab: "takeMarket",
      orderBasis: "size",
      sizeInput: "0.125",
      price: "",
      triggerPrice: "51000",
      tif: "Gtc",
      reduceOnly: false,
    });
  });
});
