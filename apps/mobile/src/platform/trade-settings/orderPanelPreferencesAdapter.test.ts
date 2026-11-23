import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderDraftTestDriver, seedOrderDraft } from "@sigla/perps/testing";
import { seedSpotOrderDraft, spotOrderDraftTestDriver } from "@sigla/spot/testing";
import { orderPanelPreferencesSnapshot, setOrderPanelPreferences } from "@sigla/trade-settings";

import { startOrderPanelPreferencesAdapter } from "./orderPanelPreferencesAdapter";

// mobile 的下单偏好 adapter（SIGLA-968）：与 web 同一组字段映射，恢复 / 发布语义归 ticket。
let stop: (() => void) | undefined;

describe("startOrderPanelPreferencesAdapter", () => {
  beforeEach(() => {
    setOrderPanelPreferences({
      orderType: null,
      tif: "Gtc",
      reduceOnly: false,
      orderSizeUnit: "base",
      attachedTpslEnabled: false,
      attachedTpslAmountUnit: "%",
    });
    seedOrderDraft();
    seedSpotOrderDraft({ orderType: "market", orderBasis: "size" });
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
  });

  it("接上即恢复订单类型 / TIF / RO / 数量单位 / 附带 TP/SL 偏好", () => {
    setOrderPanelPreferences({
      orderType: "market",
      tif: "Ioc",
      reduceOnly: true,
      orderSizeUnit: "quote",
      attachedTpslAmountUnit: "$",
    });

    stop = startOrderPanelPreferencesAdapter();

    expect(orderDraftTestDriver.read()).toMatchObject({
      tab: "market",
      tif: "Ioc",
      reduceOnly: true,
      orderBasis: "value",
      tpsl: { enabled: false, amountUnit: "$" },
    });
    expect(spotOrderDraftTestDriver.read().orderBasis).toBe("value");
  });

  it("hydration 晚到：持久值经订阅恢复进草稿", () => {
    stop = startOrderPanelPreferencesAdapter();
    expect(orderDraftTestDriver.read().tpsl.enabled).toBe(false);

    setOrderPanelPreferences({ attachedTpslEnabled: true });

    expect(orderDraftTestDriver.read().tpsl.enabled).toBe(true);
  });

  it("ticket 裁决后的变化写回持久化（margin 档不进偏好）", () => {
    stop = startOrderPanelPreferencesAdapter();

    orderDraftTestDriver.dispatch({ type: "switchSizeBasis", basis: "value" });
    orderDraftTestDriver.dispatch({ type: "toggleAttachedTpsl", enabled: true });
    orderDraftTestDriver.dispatch({ type: "switchSizeBasis", basis: "margin" });

    expect(orderPanelPreferencesSnapshot()).toMatchObject({
      orderSizeUnit: "quote",
      attachedTpslEnabled: true,
    });
  });
});
