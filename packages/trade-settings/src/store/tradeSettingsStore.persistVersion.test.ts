// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { configureTradeSettingsStorage, tradeSettingsStore } from "./tradeSettingsStore";

describe("tradeSettingsStore persist version", () => {
  // configure 会先 setState（经 persist 写一次存储），故先装 adapter、再写夹具、再 rehydrate。
  beforeEach(async () => {
    localStorage.clear();
    await configureTradeSettingsStorage(localStorage);
  });

  it("v0 记录里的视口坐标浮窗位置在 rehydrate 时丢弃并以 v1 写回（SIGLA-1039）", async () => {
    localStorage.setItem(
      "sigla-trade-settings",
      JSON.stringify({
        state: { layoutSide: "left", quickOrderFloatingPosition: { x: 16, y: 221 } },
        version: 0,
      }),
    );

    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState()).toMatchObject({
      layoutSide: "left",
      quickOrderFloatingPosition: { x: 16, y: 46 },
    });
    expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}")).toMatchObject({
      version: 1,
      state: { layoutSide: "left", quickOrderFloatingPosition: { x: 16, y: 46 } },
    });
  });

  it("v1 记录里的浮窗位置原样恢复", async () => {
    localStorage.setItem(
      "sigla-trade-settings",
      JSON.stringify({ state: { quickOrderFloatingPosition: { x: 240, y: 180 } }, version: 1 }),
    );

    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState().quickOrderFloatingPosition).toEqual({ x: 240, y: 180 });
  });
});
