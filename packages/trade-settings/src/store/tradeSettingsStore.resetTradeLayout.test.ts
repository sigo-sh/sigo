// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import {
  configureTradeSettingsStorage,
  resetTradeLayout,
  setColorPreference,
  setMarketPanelLayout,
  setTradeLayoutPaneSize,
  setUpTone,
  tradeSettingsStore,
} from "./tradeSettingsStore";

function persistedState(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state;
}

describe("resetTradeLayout", () => {
  beforeEach(async () => {
    localStorage.clear();
    await configureTradeSettingsStorage(localStorage);
  });

  it("四条分隔柄尺寸与下单区左右回默认，并写回持久化", () => {
    setTradeLayoutPaneSize("chartPaneHeight", "741px");
    setTradeLayoutPaneSize("orderFormPaneWidth", "30.5%");
    setTradeLayoutPaneSize("orderFormPaneHeight", "480px");
    setTradeLayoutPaneSize("marketPaneWidth", "360px");
    tradeSettingsStore.getState().set("layoutSide", "left");

    resetTradeLayout();

    const expected = {
      layoutSide: "right",
      chartPaneHeight: null,
      orderFormPaneWidth: null,
      orderFormPaneHeight: null,
      marketPaneWidth: null,
    };
    expect(tradeSettingsStore.getState()).toMatchObject(expected);
    expect(persistedState()).toMatchObject(expected);
  });

  it("不动方向 / 配色 / 行情版式", () => {
    setColorPreference("colorblind");
    setUpTone("warm");
    setMarketPanelLayout("stacked");
    tradeSettingsStore.getState().set("layoutSide", "left");

    resetTradeLayout();

    expect(tradeSettingsStore.getState()).toMatchObject({
      colorPreference: "colorblind",
      upTone: "warm",
      marketPanelLayout: "stacked",
    });
  });

  it("恢复时只认 px / % 尺寸串，脏值回 null", async () => {
    localStorage.setItem(
      "sigla-trade-settings",
      JSON.stringify({
        state: {
          chartPaneHeight: "741px",
          orderFormPaneWidth: "22.5%",
          orderFormPaneHeight: "abc",
          marketPaneWidth: 300,
        },
        version: 1,
      }),
    );
    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState()).toMatchObject({
      chartPaneHeight: "741px",
      orderFormPaneWidth: "22.5%",
      orderFormPaneHeight: null,
      marketPaneWidth: null,
    });
  });
});
