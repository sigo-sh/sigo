// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  configureTradeSettingsStorage,
  setHoldToCloseAll,
  tradeSettingsStore,
} from "./tradeSettingsStore";

describe("tradeSettingsStore", () => {
  beforeEach(async () => {
    localStorage.clear();
    await configureTradeSettingsStorage(localStorage);
  });

  afterEach(() => {
    setHoldToCloseAll(false);
  });

  describe("holdToCloseAll（SIGLA-1027）", () => {
    it("默认关；写入即持久化，reload 后保持；老存档缺字段 / 脏值按默认关恢复", async () => {
      expect(tradeSettingsStore.getState().holdToCloseAll).toBe(false);
      setHoldToCloseAll(true);
      expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
        holdToCloseAll: true,
      });
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().holdToCloseAll).toBe(true);

      localStorage.setItem(
        "sigla-trade-settings",
        JSON.stringify({ state: { layoutSide: "left" }, version: 0 }),
      );
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().holdToCloseAll).toBe(false);

      localStorage.setItem(
        "sigla-trade-settings",
        JSON.stringify({ state: { holdToCloseAll: "true" }, version: 0 }),
      );
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().holdToCloseAll).toBe(false);
    });
  });
});
