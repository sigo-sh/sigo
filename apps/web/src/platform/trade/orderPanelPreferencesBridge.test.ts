// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { OrderTypeTab } from "@sigla/perps";
import { orderDraftTestDriver, seedOrderDraft } from "@sigla/perps/testing";
import type { SpotOrderTypeTab } from "@sigla/spot";
import { seedSpotOrderDraft, spotOrderDraftTestDriver } from "@sigla/spot/testing";
import { orderPanelPreferencesSnapshot, setOrderPanelPreferences } from "@sigla/trade-settings";

import { startOrderPanelPreferencesBridge } from "./orderPanelPreferencesBridge";

const PERPS_ORDER_TYPES: ReadonlyArray<OrderTypeTab> = [
  "limit",
  "market",
  "stopLimit",
  "stopMarket",
  "takeLimit",
  "takeMarket",
  "scale",
  "twap",
  "chase",
];
const SPOT_ORDER_TYPES: ReadonlyArray<SpotOrderTypeTab> = [
  "limit",
  "market",
  "scale",
  "twap",
  "chase",
];

let stopBridge: (() => void) | undefined;

describe("orderPanelPreferencesBridge", () => {
  beforeEach(() => {
    localStorage.clear();
    setOrderPanelPreferences({
      orderType: null,
      tif: "Gtc",
      reduceOnly: false,
      orderSizeUnit: "base",
      attachedTpslEnabled: false,
      attachedTpslAmountUnit: "%",
    });
    seedOrderDraft();
    seedSpotOrderDraft({
      side: "buy",
      orderType: "market",
      orderBasis: "size",
      sizeInput: "",
      valueInput: "",
      price: "",
      tif: "Gtc",
      scaleTif: "Gtc",
      scaleStartPrice: "",
      scaleEndPrice: "",
      scaleTotalOrders: "",
      scaleSizeSkew: "1",
      twapRunningDays: "",
      twapRunningHours: "",
      twapRunningMinutes: "30",
      twapRandomize: false,
    });
  });

  afterEach(() => {
    stopBridge?.();
    stopBridge = undefined;
  });

  it.each(PERPS_ORDER_TYPES)("恢复 perps 订单类型 %s", (orderType) => {
    setOrderPanelPreferences({ orderType });

    stopBridge = startOrderPanelPreferencesBridge();

    expect(orderDraftTestDriver.read().tab).toBe(orderType);
  });

  it.each(SPOT_ORDER_TYPES)("恢复 spot 订单类型 %s", (orderType) => {
    setOrderPanelPreferences({ orderType });

    stopBridge = startOrderPanelPreferencesBridge();

    expect(spotOrderDraftTestDriver.read().orderType).toBe(orderType);
  });

  it("spot 不支持的订单类型安全回退且不破坏持久化偏好", () => {
    setOrderPanelPreferences({ orderType: "stopLimit" });

    stopBridge = startOrderPanelPreferencesBridge();

    expect(spotOrderDraftTestDriver.read().orderType).toBe("market");
    expect(orderPanelPreferencesSnapshot().orderType).toBe("stopLimit");
    expect(orderDraftTestDriver.read().tab).toBe("stopLimit");
  });

  it("perps 与 spot 写入共享订单类型和单一 TIF 偏好", () => {
    stopBridge = startOrderPanelPreferencesBridge();

    orderDraftTestDriver.dispatch({ type: "switchOrderType", orderType: "scale" });
    orderDraftTestDriver.dispatch({ type: "setTimeInForce", timeInForce: "Ioc" });
    expect(orderPanelPreferencesSnapshot()).toMatchObject({ orderType: "scale", tif: "Ioc" });
    expect(spotOrderDraftTestDriver.read()).toMatchObject({
      orderType: "scale",
      tif: "Ioc",
      scaleTif: "Ioc",
    });

    spotOrderDraftTestDriver.dispatch({ type: "switchOrderType", orderType: "limit" });
    spotOrderDraftTestDriver.dispatch({ type: "setTimeInForce", timeInForce: "Alo" });
    expect(orderPanelPreferencesSnapshot()).toMatchObject({ orderType: "limit", tif: "Alo" });
    expect(orderDraftTestDriver.read()).toMatchObject({ tab: "limit", tif: "Alo" });
  });

  it("只恢复偏好字段，金融输入、side 与高级参数保持瞬态默认", () => {
    setOrderPanelPreferences({ orderType: "scale", tif: "Alo", reduceOnly: true });
    seedOrderDraft({
      side: "sell",
      sizeInput: "1",
      valueInput: "20",
      marginInput: "30",
      price: "100",
      triggerPrice: "90",
      scaleStartPrice: "80",
      scaleEndPrice: "120",
      scaleTotalOrders: "5",
      scaleSizeSkew: "2",
    });
    seedOrderDraft();

    stopBridge = startOrderPanelPreferencesBridge();

    expect(orderDraftTestDriver.read()).toMatchObject({
      tab: "scale",
      tif: "Alo",
      reduceOnly: true,
      side: "buy",
      sizeInput: "",
      valueInput: "",
      marginInput: "",
      price: "",
      triggerPrice: "",
      scaleStartPrice: "",
      scaleEndPrice: "",
      scaleTotalOrders: "",
      scaleSizeSkew: "1",
    });
  });

  it("Reduce Only 的实时写入与恢复都走窄偏好口", () => {
    stopBridge = startOrderPanelPreferencesBridge();

    orderDraftTestDriver.dispatch({ type: "toggleReduceOnly", enabled: true });
    expect(orderDraftTestDriver.read()).toMatchObject({ reduceOnly: true });
    expect(orderPanelPreferencesSnapshot().reduceOnly).toBe(true);

    setOrderPanelPreferences({ reduceOnly: false });
    expect(orderDraftTestDriver.read()).toMatchObject({ reduceOnly: false });
    expect(orderPanelPreferencesSnapshot().reduceOnly).toBe(false);
  });

  it("数量单位与附带 TP/SL 偏好经同一 adapter 恢复与持久化（SIGLA-968）", () => {
    setOrderPanelPreferences({
      orderSizeUnit: "quote",
      attachedTpslEnabled: true,
      attachedTpslAmountUnit: "$",
    });

    stopBridge = startOrderPanelPreferencesBridge();

    expect(orderDraftTestDriver.read()).toMatchObject({
      orderBasis: "value",
      tpsl: { enabled: true, amountUnit: "$" },
    });
    expect(spotOrderDraftTestDriver.read().orderBasis).toBe("value");

    orderDraftTestDriver.dispatch({ type: "switchSizeBasis", basis: "size" });
    expect(orderPanelPreferencesSnapshot().orderSizeUnit).toBe("base");
    expect(spotOrderDraftTestDriver.read().orderBasis).toBe("size");

    orderDraftTestDriver.dispatch({ type: "switchSizeBasis", basis: "margin" });
    expect(orderPanelPreferencesSnapshot().orderSizeUnit).toBe("base");
  });

  it("Reduce Only ⇄ TP/SL 互斥由 ticket 裁决，adapter 只持久化结果", () => {
    setOrderPanelPreferences({ attachedTpslEnabled: true });
    stopBridge = startOrderPanelPreferencesBridge();

    orderDraftTestDriver.dispatch({ type: "toggleReduceOnly", enabled: true });

    expect(orderPanelPreferencesSnapshot()).toMatchObject({
      reduceOnly: true,
      attachedTpslEnabled: false,
    });
  });
});
