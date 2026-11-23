// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { orderDraftTestDriver, seedOrderDraft } from "../../testing";
import { useOrderTicketDraft } from "./orderTicketStore";

const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const btcMarket = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

const ethContext = orderDraftTestDriver.createContext({
  canUseTradingMode: true,
  market: ethMarket,
  leverage: 25,
  marginMode: "cross",
  mid: "2400",
  mark: "2400",
});

const btcContext = orderDraftTestDriver.createContext({
  canUseTradingMode: true,
  market: btcMarket,
  leverage: 40,
  marginMode: "cross",
  mid: "70000",
  mark: "70000",
});

describe("Order Ticket Price 默认值", () => {
  beforeEach(() => seedOrderDraft());

  it("普通 Limit 等到当前市场首个 mid 后才自动填 Price，Size 保持为空", () => {
    orderDraftTestDriver.synchronizeMarket({ market: ethMarket });
    expect(orderDraftTestDriver.read()).toMatchObject({ price: "", sizeInput: "" });

    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2400" });
    expect(orderDraftTestDriver.read()).toMatchObject({ price: "2400", sizeInput: "" });
  });

  it("首个 mid 到达前已有用户 Price 时不再自动覆盖", () => {
    orderDraftTestDriver.synchronizeMarket({ market: ethMarket });
    orderDraftTestDriver.dispatch({ type: "enterPrice", value: "2300" }, ethContext);

    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2400" });
    expect(orderDraftTestDriver.read().price).toBe("2300");
  });

  it("自动填后忽略同市场实时 mid，用户修改后也保持用户值", () => {
    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2400" });
    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2410" });
    expect(orderDraftTestDriver.read().price).toBe("2400");

    orderDraftTestDriver.dispatch({ type: "enterPrice", value: "2350" }, ethContext);
    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2420" });
    expect(orderDraftTestDriver.read().price).toBe("2350");
  });

  it("用户清空自动 Price 后也不被后续 mid 回填", () => {
    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2400" });
    orderDraftTestDriver.dispatch({ type: "enterPrice", value: "" }, ethContext);

    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2410" });
    expect(orderDraftTestDriver.read().price).toBe("");
  });

  it("切市场时清掉旧 coin 自动值，并按新 coin 自身精度填入新 mid", () => {
    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2400" });
    orderDraftTestDriver.synchronizeMarket({ market: btcMarket });
    expect(orderDraftTestDriver.read().price).toBe("");

    orderDraftTestDriver.synchronizeMarket({ market: btcMarket, mid: "70001.4" });
    expect(orderDraftTestDriver.read().price).toBe("70001");
  });

  it("跨不同数量精度的市场时原子清空全部可执行输入并只保留偏好", () => {
    seedOrderDraft(
      {
        side: "sell",
        tab: "scale",
        orderBasis: "margin",
        sizeInput: "0.12345",
        valueInput: "999",
        marginInput: "88",
        price: "2400",
        triggerPrice: "2500",
        tif: "Alo",
        reduceOnly: true,
        tpsl: {
          enabled: true,
          tpTriggerPrice: "2600",
          slTriggerPrice: "2200",
          tpGain: "200",
          slLoss: "100",
          amountUnit: "$",
          tpInputSource: "amount",
          slInputSource: "amount",
        },
        scaleStartPrice: "2300",
        scaleEndPrice: "2500",
        scaleTotalOrders: "8",
        scaleSizeSkew: "1.5",
        twapRunningDays: "1",
        twapRunningHours: "2",
        twapRunningMinutes: "45",
        twapRandomize: true,
        twapAdvancedEnabled: true,
        twapTriggerPrice: "2450",
        twapMaxPrice: "2550",
        twapMinPrice: "2250",
      },
      ethMarket.coin,
    );

    const listener = vi.fn();
    const unsubscribe = orderDraftTestDriver.subscribe(listener);

    orderDraftTestDriver.synchronizeMarket({ market: btcMarket, mid: "70001.4" });

    expect(orderDraftTestDriver.read()).toEqual({
      side: "sell",
      tab: "scale",
      orderBasis: "margin",
      sizeInput: "",
      valueInput: "",
      marginInput: "",
      price: "",
      triggerPrice: "",
      tif: "Alo",
      reduceOnly: true,
      // 附带 TP/SL 开关与金额单位是偏好（SIGLA-968），跨 market 保留；腿清空。
      tpsl: {
        enabled: true,
        tpTriggerPrice: "",
        slTriggerPrice: "",
        tpGain: "",
        slLoss: "",
        amountUnit: "$",
        tpInputSource: "trigger",
        slInputSource: "trigger",
      },
      // Running Time 与 Randomize 是跨 market 偏好（SIGLA-1135），保留。
      twapRunningDays: "1",
      twapRunningHours: "2",
      twapRunningMinutes: "45",
      twapRandomize: true,
      // Advanced 勾选态 perps 侧保留（SIGLA-1134），此前断言未同步。
      twapAdvancedEnabled: true,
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
    });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it.each([
    ["limit", "70001"],
    ["stopLimit", "70001"],
    ["takeLimit", "70001"],
    ["market", ""],
    ["stopMarket", ""],
    ["takeMarket", ""],
    ["scale", ""],
    ["twap", ""],
    ["chase", ""],
  ] as const)("%s 切 market 后恢复该订单族安全初态", (tab, expectedPrice) => {
    seedOrderDraft(
      {
        tab,
        sizeInput: "0.02",
        valueInput: "40",
        marginInput: "4",
        price: "2400",
        triggerPrice: "2500",
        scaleStartPrice: "2300",
        scaleEndPrice: "2500",
        scaleTotalOrders: "8",
        scaleSizeSkew: "1.5",
        twapRunningDays: "1",
        twapRunningHours: "2",
        twapRunningMinutes: "45",
        twapRandomize: true,
        twapAdvancedEnabled: true,
        twapTriggerPrice: "2450",
        twapMaxPrice: "2550",
        twapMinPrice: "2250",
      },
      ethMarket.coin,
    );

    orderDraftTestDriver.synchronizeMarket({ market: btcMarket, mid: "70001.4" });

    expect(orderDraftTestDriver.read()).toMatchObject({
      tab,
      sizeInput: "",
      valueInput: "",
      marginInput: "",
      price: expectedPrice,
      triggerPrice: "",
      scaleStartPrice: "",
      scaleEndPrice: "",
      scaleTotalOrders: "",
      scaleSizeSkew: "1",
      // Running Time 与 Randomize 是跨 market 偏好（SIGLA-1135），保留。
      twapRunningDays: "1",
      twapRunningHours: "2",
      twapRunningMinutes: "45",
      twapRandomize: true,
      // Advanced 勾选态 perps 侧保留（SIGLA-1134），此前断言未同步。
      twapAdvancedEnabled: true,
      twapTriggerPrice: "",
      twapMaxPrice: "",
      twapMinPrice: "",
    });
  });

  it("切回原 market 不恢复旧草稿，延迟 mid 只填新市场空白默认价", () => {
    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2400" });
    orderDraftTestDriver.dispatch({ type: "enterPrice", value: "2300" }, ethContext);
    orderDraftTestDriver.dispatch({ type: "enterSize", value: "0.02" }, ethContext);

    orderDraftTestDriver.synchronizeMarket({ market: btcMarket });
    expect(orderDraftTestDriver.read()).toMatchObject({ price: "", sizeInput: "" });

    orderDraftTestDriver.synchronizeMarket({ market: ethMarket });
    expect(orderDraftTestDriver.read()).toMatchObject({ price: "", sizeInput: "" });

    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2410" });
    expect(orderDraftTestDriver.read()).toMatchObject({ price: "2410", sizeInput: "" });
  });

  it("BTC 与 ETH 双向切换都不按新 szDecimals 重解释旧数量", () => {
    orderDraftTestDriver.synchronizeMarket({ market: btcMarket, mid: "70000" });
    orderDraftTestDriver.dispatch({ type: "enterSize", value: "0.12345" }, btcContext);

    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2400" });
    expect(orderDraftTestDriver.read().sizeInput).toBe("");

    orderDraftTestDriver.dispatch({ type: "enterSize", value: "0.1234" }, ethContext);
    orderDraftTestDriver.synchronizeMarket({ market: btcMarket, mid: "70000" });
    expect(orderDraftTestDriver.read().sizeInput).toBe("");
  });

  it("新 market 首次 render 的草稿已隔离，store effect 落库前不暴露旧值", () => {
    orderDraftTestDriver.synchronizeMarket({ market: ethMarket, mid: "2400" });
    orderDraftTestDriver.dispatch({ type: "enterPrice", value: "2300" }, ethContext);
    orderDraftTestDriver.dispatch({ type: "enterSize", value: "0.02" }, ethContext);

    const { result } = renderHook(() => useOrderTicketDraft({ market: btcMarket, mid: "70001.4" }));

    expect(result.current).toMatchObject({ price: "70001", sizeInput: "" });
    expect(orderDraftTestDriver.read()).toMatchObject({ price: "2300", sizeInput: "0.02" });
  });
});
