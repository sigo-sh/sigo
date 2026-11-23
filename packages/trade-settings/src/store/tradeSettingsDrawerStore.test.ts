import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  cancelTradeSettingsDrawerReset,
  scheduleTradeSettingsDrawerReset,
  tradeSettingsDrawerStore,
} from "./tradeSettingsDrawerStore";

describe("设置抽屉的卸载复位", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    tradeSettingsDrawerStore.setState({ open: true, tab: "feature" });
  });

  afterEach(() => {
    vi.useRealTimers();
    tradeSettingsDrawerStore.setState({ open: false, tab: "layout" });
  });

  it("真卸载（离开交易页）：排队的复位落地，抽屉关闭并回 layout tab", () => {
    scheduleTradeSettingsDrawerReset();
    vi.runAllTimers();
    expect(tradeSettingsDrawerStore.getState()).toMatchObject({ open: false, tab: "layout" });
  });

  it("同一提交内重挂（切数字格式的 key 重挂）：复位被撤销，抽屉保持打开", () => {
    scheduleTradeSettingsDrawerReset();
    cancelTradeSettingsDrawerReset();
    vi.runAllTimers();
    expect(tradeSettingsDrawerStore.getState()).toMatchObject({ open: true, tab: "feature" });
  });
});
