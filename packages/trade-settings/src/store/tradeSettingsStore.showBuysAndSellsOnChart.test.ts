// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  configureTradeSettingsStorage,
  setShowBuysAndSellsOnChart,
  tradeSettingsStore,
} from "./tradeSettingsStore";

describe("tradeSettingsStore", () => {
  beforeEach(async () => {
    localStorage.clear();
    await configureTradeSettingsStorage(localStorage);
  });

  afterEach(() => {
    setShowBuysAndSellsOnChart(true);
  });

  describe("showBuysAndSellsOnChart（SIGLA-1035）", () => {
    it("默认开；写入即持久化，reload 后保持；老存档缺字段 / 脏值按默认开恢复", async () => {
      expect(tradeSettingsStore.getState().showBuysAndSellsOnChart).toBe(true);
      setShowBuysAndSellsOnChart(false);
      expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
        showBuysAndSellsOnChart: false,
      });
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().showBuysAndSellsOnChart).toBe(false);

      localStorage.setItem(
        "sigla-trade-settings",
        JSON.stringify({ state: { layoutSide: "left" }, version: 0 }),
      );
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().showBuysAndSellsOnChart).toBe(true);

      localStorage.setItem(
        "sigla-trade-settings",
        JSON.stringify({ state: { showBuysAndSellsOnChart: "false" }, version: 0 }),
      );
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().showBuysAndSellsOnChart).toBe(true);
    });

    it('resetTab("feature") 复位为开，resetTab("layout") 不动它', () => {
      setShowBuysAndSellsOnChart(false);
      tradeSettingsStore.getState().resetTab("layout", "testnet");
      expect(tradeSettingsStore.getState().showBuysAndSellsOnChart).toBe(false);
      tradeSettingsStore.getState().resetTab("feature", "testnet");
      expect(tradeSettingsStore.getState().showBuysAndSellsOnChart).toBe(true);
    });
  });
});
