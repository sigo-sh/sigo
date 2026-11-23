// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTransactionExpiry } from "@sigla/shared-kernel";

import {
  configureTradeSettingsStorage,
  orderPanelPreferencesSnapshot,
  resetNumberFormat,
  setAnimateOrderBook,
  setDisplayVerboseErrors,
  setMarketPanelLayout,
  setMaxSlippageBps,
  setNumberFormat,
  setOrderPanelPreferences,
  setOrderSizeUnit,
  setPositionSizeUnit,
  setTransactionDelayProtection,
  startNumberFormatBridge,
  startTransactionExpiryBridge,
  subscribeOrderPanelPreferences,
  tradeSettingsStore,
} from "./tradeSettingsStore";

describe("tradeSettingsStore", () => {
  beforeEach(async () => {
    localStorage.clear();
    await configureTradeSettingsStorage(localStorage);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function createUnavailableStorage(): Storage {
    const blocked = (): never => {
      throw new DOMException("blocked", "SecurityError");
    };

    return {
      get length() {
        return 0;
      },
      clear: blocked,
      getItem: blocked,
      key: blocked,
      removeItem: blocked,
      setItem: blocked,
    };
  }

  it("持久化并恢复经过校验的下单面板全局偏好", async () => {
    setOrderPanelPreferences({ orderType: "takeMarket", tif: "Ioc", reduceOnly: true });

    expect(tradeSettingsStore.getState()).toMatchObject({
      orderType: "takeMarket",
      tif: "Ioc",
      reduceOnly: true,
      attachedTpslEnabled: false,
    });
    expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
      orderType: "takeMarket",
      tif: "Ioc",
      reduceOnly: true,
    });

    localStorage.setItem(
      "sigla-trade-settings",
      JSON.stringify({
        state: { orderType: "scale", tif: "Alo", reduceOnly: true },
        version: 0,
      }),
    );
    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState()).toMatchObject({
      orderType: "scale",
      tif: "Alo",
      reduceOnly: true,
      attachedTpslEnabled: false,
    });
  });

  it.each([
    { orderType: "damaged", tif: "Fok", reduceOnly: "yes" },
    { orderType: null, tif: 42, reduceOnly: null },
  ])("损坏的下单面板偏好回退合法默认值", async (state) => {
    localStorage.setItem("sigla-trade-settings", JSON.stringify({ state, version: 0 }));

    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState()).toMatchObject({
      orderType: null,
      tif: "Gtc",
      reduceOnly: false,
    });
  });

  it("store 只持久化 ticket 已裁决的结果，不再规整 Reduce Only ⇄ attached TP/SL 互斥", () => {
    setOrderPanelPreferences({ reduceOnly: true, attachedTpslEnabled: true });
    expect(tradeSettingsStore.getState()).toMatchObject({
      reduceOnly: true,
      attachedTpslEnabled: true,
    });
  });

  it("订阅只在下单面板偏好变化时通知，并携带完整快照", () => {
    const listener = vi.fn();
    const stop = subscribeOrderPanelPreferences(listener);
    setOrderPanelPreferences({ orderSizeUnit: "quote" });
    setMaxSlippageBps(300);
    stop();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(orderPanelPreferencesSnapshot());
  });

  it("storage 写入不可用时仍更新当前会话内存态", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await configureTradeSettingsStorage(createUnavailableStorage());

    expect(() => {
      setOrderPanelPreferences({ orderType: "twap", tif: "Alo", reduceOnly: true });
    }).not.toThrow();
    expect(tradeSettingsStore.getState()).toMatchObject({
      orderType: "twap",
      tif: "Alo",
      reduceOnly: true,
    });
    expect(consoleError).toHaveBeenCalledWith(
      "[trade-settings] storage write failed; using memory state:",
      expect.any(DOMException),
    );
  });

  it("storage 读取不可用或 JSON 损坏时安全回退", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    localStorage.setItem("sigla-trade-settings", "{damaged");
    await expect(tradeSettingsStore.persist.rehydrate()).resolves.toBeUndefined();
    expect(tradeSettingsStore.getState()).toMatchObject({
      orderType: null,
      tif: "Gtc",
      reduceOnly: false,
    });

    await configureTradeSettingsStorage(createUnavailableStorage());
    await expect(tradeSettingsStore.persist.rehydrate()).resolves.toBeUndefined();
    expect(tradeSettingsStore.getState()).toMatchObject({
      orderType: null,
      tif: "Gtc",
      reduceOnly: false,
    });
    expect(consoleError).toHaveBeenCalledWith(
      "[trade-settings] storage read failed; using memory state:",
      expect.any(DOMException),
    );
  });

  it("内存 adapter 保留当前会话状态", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const memory = new Map<string, string>();
    await configureTradeSettingsStorage({
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => {
        memory.set(key, value);
      },
      removeItem: (key) => {
        memory.delete(key);
      },
    });

    expect(() => setMaxSlippageBps(1234)).not.toThrow();
    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(1234);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("默认布局在右侧", () => {
    expect(tradeSettingsStore.getState().layoutSide).toBe("right");
  });

  it("行情面板默认使用 Tab，并持久化用户选择", () => {
    expect(tradeSettingsStore.getState().marketPanelLayout).toBe("tab");

    setMarketPanelLayout("stacked");

    expect(tradeSettingsStore.getState().marketPanelLayout).toBe("stacked");
    expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
      marketPanelLayout: "stacked",
    });
  });

  it.each(["damaged", null, 42])("行情面板持久化值 %s 非法时回退 Tab", async (value) => {
    localStorage.setItem(
      "sigla-trade-settings",
      JSON.stringify({ state: { layoutSide: "left", marketPanelLayout: value }, version: 0 }),
    );

    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState().marketPanelLayout).toBe("tab");
    expect(tradeSettingsStore.getState().layoutSide).toBe("left");
  });

  it.each(["stacked", "large"] as const)("行情面板 %s 偏好在 hydration 后恢复", async (layout) => {
    localStorage.setItem(
      "sigla-trade-settings",
      JSON.stringify({ state: { marketPanelLayout: layout }, version: 0 }),
    );

    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState().marketPanelLayout).toBe(layout);
  });

  it("下单入口默认对齐 Hyperliquid 的单按钮模式", () => {
    expect(tradeSettingsStore.getState().orderEntryMode).toBe("single-submit");
  });

  it("订单数量单位默认 base，修改后进入统一 trade settings 持久化", () => {
    expect(tradeSettingsStore.getState().orderSizeUnit).toBe("base");

    setOrderSizeUnit("quote");

    expect(tradeSettingsStore.getState().orderSizeUnit).toBe("quote");
    expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
      orderSizeUnit: "quote",
    });
  });

  it("损坏的数量单位安全回退 base 并修复持久化值", async () => {
    localStorage.setItem(
      "sigla-trade-settings",
      JSON.stringify({ state: { layoutSide: "left", orderSizeUnit: "damaged" }, version: 0 }),
    );

    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState().orderSizeUnit).toBe("base");
    expect(tradeSettingsStore.getState().layoutSide).toBe("left");
    expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
      orderSizeUnit: "base",
    });
  });

  it("持仓 Size 单位默认 base、持久化，且与下单数量单位互不联动", () => {
    expect(tradeSettingsStore.getState().positionSizeUnit).toBe("base");

    setPositionSizeUnit("quote");

    expect(tradeSettingsStore.getState().positionSizeUnit).toBe("quote");
    expect(tradeSettingsStore.getState().orderSizeUnit).toBe("base");
    expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
      positionSizeUnit: "quote",
      orderSizeUnit: "base",
    });
  });

  it("attached TP/SL 偏好默认关闭且 Gain/Loss 共用百分比单位", () => {
    expect(tradeSettingsStore.getState().attachedTpslEnabled).toBe(false);
    expect(tradeSettingsStore.getState().attachedTpslAmountUnit).toBe("%");
  });

  it("attached TP/SL 偏好立即写入持久化 store", () => {
    setOrderPanelPreferences({ attachedTpslEnabled: true, attachedTpslAmountUnit: "$" });

    expect(tradeSettingsStore.getState().attachedTpslEnabled).toBe(true);
    expect(tradeSettingsStore.getState().attachedTpslAmountUnit).toBe("$");
    expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
      attachedTpslEnabled: true,
      attachedTpslAmountUnit: "$",
    });
  });

  it("legacy payload 缺少 attached TP/SL 字段时安全回退且保留无关设置", async () => {
    localStorage.setItem(
      "sigla-trade-settings",
      JSON.stringify({ state: { layoutSide: "left", confirmBeforeOrder: false }, version: 0 }),
    );

    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState().attachedTpslEnabled).toBe(false);
    expect(tradeSettingsStore.getState().attachedTpslAmountUnit).toBe("%");
    expect(tradeSettingsStore.getState().layoutSide).toBe("left");
    expect(tradeSettingsStore.getState().confirmBeforeOrder).toBe(false);
  });

  it("feature reset 复位 attached TP/SL 偏好", () => {
    setOrderPanelPreferences({ attachedTpslEnabled: true, attachedTpslAmountUnit: "$" });

    tradeSettingsStore.getState().resetTab("feature", "testnet");

    expect(tradeSettingsStore.getState().attachedTpslEnabled).toBe(false);
    expect(tradeSettingsStore.getState().attachedTpslAmountUnit).toBe("%");
  });

  it("resetTab('feature') 复位下单入口模式，resetTab('layout') 不动它", () => {
    tradeSettingsStore.getState().set("orderEntryMode", "dual-submit");
    tradeSettingsStore.getState().resetTab("layout", "testnet");
    expect(tradeSettingsStore.getState().orderEntryMode).toBe("dual-submit");

    tradeSettingsStore.getState().resetTab("feature", "testnet");
    expect(tradeSettingsStore.getState().orderEntryMode).toBe("single-submit");
  });

  it("set 写单个字段", () => {
    tradeSettingsStore.getState().set("layoutSide", "left");
    expect(tradeSettingsStore.getState().layoutSide).toBe("left");
  });

  it("resetTab('layout') 复位布局 tab 名下字段回默认", () => {
    tradeSettingsStore.getState().set("layoutSide", "left");
    tradeSettingsStore.getState().resetTab("layout", "testnet");
    expect(tradeSettingsStore.getState().layoutSide).toBe("right");
  });

  it("resetTab('feature') 不动布局 tab 名下字段", () => {
    tradeSettingsStore.getState().set("layoutSide", "left");
    tradeSettingsStore.getState().resetTab("feature", "testnet");
    expect(tradeSettingsStore.getState().layoutSide).toBe("left");
  });

  it("配色默认 classic 档 + 冷色涨", () => {
    expect(tradeSettingsStore.getState().colorPreference).toBe("classic");
    expect(tradeSettingsStore.getState().upTone).toBe("cool");
  });

  it("resetTab('layout') 一并复位配色字段", () => {
    tradeSettingsStore.getState().set("colorPreference", "colorblind");
    tradeSettingsStore.getState().set("upTone", "warm");
    tradeSettingsStore.getState().resetTab("layout", "testnet");
    expect(tradeSettingsStore.getState().colorPreference).toBe("classic");
    expect(tradeSettingsStore.getState().upTone).toBe("cool");
  });

  it("下单确认默认开", () => {
    expect(tradeSettingsStore.getState().confirmBeforeOrder).toBe(true);
  });

  it("后台成交通知默认开，feature reset 后恢复开启", () => {
    expect(tradeSettingsStore.getState().backgroundFillNotificationsEnabled).toBe(true);

    tradeSettingsStore.getState().set("backgroundFillNotificationsEnabled", false);
    tradeSettingsStore.getState().resetTab("feature", "testnet");

    expect(tradeSettingsStore.getState().backgroundFillNotificationsEnabled).toBe(true);
  });

  it("resetTab('feature') 复位下单确认回默认（开）", () => {
    tradeSettingsStore.getState().set("confirmBeforeOrder", false);
    tradeSettingsStore.getState().resetTab("feature", "testnet");
    expect(tradeSettingsStore.getState().confirmBeforeOrder).toBe(true);
  });

  it("resetTab('layout') 不动下单确认（属 feature tab）", () => {
    tradeSettingsStore.getState().set("confirmBeforeOrder", false);
    tradeSettingsStore.getState().resetTab("layout", "testnet");
    expect(tradeSettingsStore.getState().confirmBeforeOrder).toBe(false);
  });

  it("平仓/反手 skip 默认均关", () => {
    expect(tradeSettingsStore.getState().skipMarketCloseConfirm).toBe(false);
    expect(tradeSettingsStore.getState().skipReverseConfirm).toBe(false);
  });

  it("resetTab('feature') 复位平仓/反手 skip 回默认（关）", () => {
    tradeSettingsStore.getState().set("skipMarketCloseConfirm", true);
    tradeSettingsStore.getState().set("skipReverseConfirm", true);
    tradeSettingsStore.getState().resetTab("feature", "testnet");
    expect(tradeSettingsStore.getState().skipMarketCloseConfirm).toBe(false);
    expect(tradeSettingsStore.getState().skipReverseConfirm).toBe(false);
  });

  it("隐藏余额默认关", () => {
    expect(tradeSettingsStore.getState().hideBalances).toBe(false);
  });

  it("resetTab('feature') 复位隐藏余额回默认（关）", () => {
    tradeSettingsStore.getState().set("hideBalances", true);
    tradeSettingsStore.getState().resetTab("feature", "testnet");
    expect(tradeSettingsStore.getState().hideBalances).toBe(false);
  });

  it("快捷下单与两个入口默认均开启，浮窗初始位置避开图表顶栏", () => {
    const state = tradeSettingsStore.getState();
    expect(state.quickOrderEnabled).toBe(true);
    expect(state.quickOrderFloatingEnabled).toBe(true);
    expect(state.quickOrderPlusEnabled).toBe(true);
    expect(state.quickOrderFloatingPosition).toEqual({ x: 16, y: 46 });
  });

  it("resetTab('feature') 复位快捷下单开关，但保留属于 layout 的浮窗位置", () => {
    tradeSettingsStore.getState().set("quickOrderEnabled", false);
    tradeSettingsStore.getState().set("quickOrderFloatingEnabled", false);
    tradeSettingsStore.getState().set("quickOrderPlusEnabled", false);
    tradeSettingsStore.getState().set("quickOrderFloatingPosition", { x: 240, y: 180 });

    tradeSettingsStore.getState().resetTab("feature", "testnet");

    const state = tradeSettingsStore.getState();
    expect(state.quickOrderEnabled).toBe(true);
    expect(state.quickOrderFloatingEnabled).toBe(true);
    expect(state.quickOrderPlusEnabled).toBe(true);
    expect(state.quickOrderFloatingPosition).toEqual({ x: 240, y: 180 });
  });

  it("最大滑点默认 8%（800bps，对齐官方）", () => {
    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(800);
  });

  it("setMaxSlippageBps 夹到合法区间（脏值不落库）", () => {
    setMaxSlippageBps(50);
    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(50);
    setMaxSlippageBps(1);
    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(1);
    setMaxSlippageBps(0);
    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(800);
    setMaxSlippageBps(999_999);
    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(10_000);
  });

  it.each([
    [undefined, 800],
    ["invalid", 800],
    [Number.NaN, 800],
    [-1, 800],
    [0, 800],
    [1, 1],
    [10_001, 10_000],
  ])("hydration 规范化最大滑点 %s → %s", async (persisted, expected) => {
    localStorage.setItem(
      "sigla-trade-settings",
      JSON.stringify({ state: { maxSlippageBps: persisted }, version: 0 }),
    );

    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(expected);
  });

  it("resetTab('feature') 复位最大滑点回默认", () => {
    setMaxSlippageBps(50);
    tradeSettingsStore.getState().resetTab("feature", "testnet");
    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(800);
  });

  it("技术错误详情默认关闭，feature reset 后恢复关闭", () => {
    expect(tradeSettingsStore.getState().displayVerboseErrors).toBe(false);

    setDisplayVerboseErrors(true);
    tradeSettingsStore.getState().resetTab("feature", "testnet");

    expect(tradeSettingsStore.getState().displayVerboseErrors).toBe(false);
  });

  it("持久化的技术错误详情选择在 hydration 后保留", async () => {
    localStorage.setItem(
      "sigla-trade-settings",
      JSON.stringify({ state: { displayVerboseErrors: true }, version: 0 }),
    );

    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState().displayVerboseErrors).toBe(true);
  });

  describe("numberFormat（SIGLA-1038）", () => {
    it("默认 1,234.56；写入即持久化", () => {
      expect(tradeSettingsStore.getState().numberFormat).toBe("1,234.56");
      setNumberFormat("1.234,56");
      expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
        numberFormat: "1.234,56",
      });
    });

    it("缺省字段 / 脏值恢复成默认档，且不动无关设置", async () => {
      localStorage.setItem(
        "sigla-trade-settings",
        JSON.stringify({ state: { layoutSide: "left" }, version: 0 }),
      );
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().numberFormat).toBe("1,234.56");
      expect(tradeSettingsStore.getState().layoutSide).toBe("left");

      localStorage.setItem(
        "sigla-trade-settings",
        JSON.stringify({ state: { numberFormat: "de-DE" }, version: 0 }),
      );
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().numberFormat).toBe("1,234.56");
    });

    it("一键 Reset 只回默认档，不动其它 feature 字段", () => {
      setNumberFormat("1 234,56");
      setDisplayVerboseErrors(true);
      resetNumberFormat();
      expect(tradeSettingsStore.getState().numberFormat).toBe("1,234.56");
      expect(tradeSettingsStore.getState().displayVerboseErrors).toBe(true);
    });

    it("bridge 首次即把当前偏好推给壳传入的写口，并跟随后续变化；stop 后不再跟随", () => {
      const applied: string[] = [];
      setNumberFormat("1234,56");
      const stop = startNumberFormatBridge((format) => applied.push(format));
      try {
        expect(applied).toEqual(["1234,56"]);

        setNumberFormat("1.234,56");
        expect(applied.at(-1)).toBe("1.234,56");
      } finally {
        stop();
      }
      const before = applied.length;
      setNumberFormat("1 234,56");
      expect(applied).toHaveLength(before);
    });
  });

  describe("animateOrderBook（SIGLA-1025）", () => {
    it("默认开；写入即持久化，reload 后保持；老存档缺字段 / 脏值按默认开恢复", async () => {
      expect(tradeSettingsStore.getState().animateOrderBook).toBe(true);
      setAnimateOrderBook(false);
      expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
        animateOrderBook: false,
      });
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().animateOrderBook).toBe(false);

      localStorage.setItem(
        "sigla-trade-settings",
        JSON.stringify({ state: { layoutSide: "left" }, version: 0 }),
      );
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().animateOrderBook).toBe(true);

      localStorage.setItem(
        "sigla-trade-settings",
        JSON.stringify({ state: { animateOrderBook: "false" }, version: 0 }),
      );
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().animateOrderBook).toBe(true);
    });
  });

  describe("transactionDelayProtection（SIGLA-1022）", () => {
    it("默认开；写入即持久化", () => {
      expect(tradeSettingsStore.getState().transactionDelayProtection).toBe(true);
      setTransactionDelayProtection(false);
      expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
        transactionDelayProtection: false,
      });
    });

    it("老存档缺字段 / 脏值 → 默认开；显式关闭在 reload 后保持", async () => {
      localStorage.setItem(
        "sigla-trade-settings",
        JSON.stringify({ state: { layoutSide: "left" }, version: 0 }),
      );
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().transactionDelayProtection).toBe(true);

      localStorage.setItem(
        "sigla-trade-settings",
        JSON.stringify({ state: { transactionDelayProtection: "true" }, version: 0 }),
      );
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().transactionDelayProtection).toBe(true);

      localStorage.setItem(
        "sigla-trade-settings",
        JSON.stringify({ state: { transactionDelayProtection: false }, version: 0 }),
      );
      await tradeSettingsStore.persist.rehydrate();
      expect(tradeSettingsStore.getState().transactionDelayProtection).toBe(false);
    });

    it("bridge 首次即把开关注入壳传入的 transactionExpiry，并跟随变化；stop 后不再跟随", () => {
      const transactionExpiry = createTransactionExpiry(() => 1_700_000_000_000);
      setTransactionDelayProtection(false);
      const stop = startTransactionExpiryBridge(transactionExpiry);
      try {
        expect(transactionExpiry.isEnabled()).toBe(false);
        expect(transactionExpiry.expiresAfter()).toBeUndefined();

        setTransactionDelayProtection(true);
        expect(transactionExpiry.isEnabled()).toBe(true);
      } finally {
        stop();
      }
      setTransactionDelayProtection(false);
      expect(transactionExpiry.isEnabled()).toBe(true);
    });
  });
});
