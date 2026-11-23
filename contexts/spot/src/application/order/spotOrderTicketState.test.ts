import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMemoryOrderTicketPreferencesAdapter } from "@sigla/trading-kernel/testing";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import { seedSpotOrderDraft, spotOrderDraftTestDriver } from "../../testing";
import type { SpotOrderTicketPreferences } from "./spotOrderTicketReducer";
import {
  dispatchSpotOrderTicket,
  readSpotOrderTicketDraft,
  seedSpotOrderTicketDraft,
  spotOrderTicketPreferencesPort,
} from "./spotOrderTicketState";

const purrMarket = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "@0",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: true,
  isStrict: false,
});

const hypeMarket = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 150,
  wsCoin: "@150",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000002",
  isCanonical: false,
  isStrict: false,
});

describe("Spot order-ticket store", () => {
  it("只为有效 intent 发布新快照，提交成功意图原子清空订单字段", () => {
    seedSpotOrderDraft({
      orderType: "scale",
      sizeInput: "3",
      valueInput: "30",
      price: "10",
      scaleTif: "Alo",
      scaleStartPrice: "9",
      scaleEndPrice: "11",
      scaleTotalOrders: "3",
      scaleSizeSkew: "2",
    });
    const listener = vi.fn();
    const unsubscribe = spotOrderDraftTestDriver.subscribe(listener);

    expect(spotOrderDraftTestDriver.dispatch({ type: "enterSize", value: "4" })).toMatchObject({
      status: "accepted",
      changed: true,
    });
    // 切 basis 一律清空新档输入（不做换算），orderBasis 本身从 size 变 value 即算变化。
    expect(
      spotOrderDraftTestDriver.dispatch({ type: "switchSizeBasis", basis: "value" }),
    ).toMatchObject({ status: "accepted", changed: true });
    expect(listener).toHaveBeenCalledTimes(2);

    expect(spotOrderDraftTestDriver.dispatch({ type: "clearAfterSubmit" })).toMatchObject({
      status: "accepted",
      changed: true,
    });
    expect(spotOrderDraftTestDriver.read()).toMatchObject({
      sizeInput: "",
      valueInput: "",
      price: "",
      scaleStartPrice: "",
      scaleEndPrice: "",
      scaleTotalOrders: "",
      scaleSizeSkew: "2",
      scaleTif: "Alo",
    });
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
  });
});

describe("Spot 草稿的市场隔离", () => {
  beforeEach(() => seedSpotOrderDraft());

  it("切换 pair 时原子清空全部可执行输入并只保留偏好", () => {
    seedSpotOrderDraft(
      {
        side: "sell",
        orderType: "scale",
        orderBasis: "value",
        sizeInput: "12",
        valueInput: "3.6",
        price: "0.3",
        tif: "Alo",
        scaleTif: "Ioc",
        scaleStartPrice: "0.29",
        scaleEndPrice: "0.31",
        scaleTotalOrders: "5",
        scaleSizeSkew: "1.5",
        twapRunningDays: "2",
        twapRunningHours: "1",
        twapRunningMinutes: "45",
        twapRandomize: true,
      },
      purrMarket.wsCoin,
    );

    const listener = vi.fn();
    const unsubscribe = spotOrderDraftTestDriver.subscribe(listener);

    spotOrderDraftTestDriver.synchronizeMarket({ market: hypeMarket });

    expect(spotOrderDraftTestDriver.read()).toEqual({
      side: "sell",
      orderType: "scale",
      orderBasis: "value",
      sizeInput: "",
      valueInput: "",
      price: "",
      tif: "Alo",
      scaleTif: "Ioc",
      scaleStartPrice: "",
      scaleEndPrice: "",
      scaleTotalOrders: "",
      scaleSizeSkew: "1",
      // Running Time 与 Randomize 是跨 market 偏好（SIGLA-1135），保留。
      twapRunningDays: "2",
      twapRunningHours: "1",
      twapRunningMinutes: "45",
      twapRandomize: true,
      twapAdvancedEnabled: false,
      twapTriggerPrice: "",
      twapMaxPrice: "",
      twapMinPrice: "",
    });
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it("同一 pair 反复同步不动草稿，也不发新快照", () => {
    seedSpotOrderDraft({ price: "0.3", sizeInput: "12" }, purrMarket.wsCoin);
    const listener = vi.fn();
    const unsubscribe = spotOrderDraftTestDriver.subscribe(listener);

    spotOrderDraftTestDriver.synchronizeMarket({ market: purrMarket });
    spotOrderDraftTestDriver.synchronizeMarket({ market: purrMarket });

    expect(spotOrderDraftTestDriver.read()).toMatchObject({ price: "0.3", sizeInput: "12" });
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("切回原 pair 不恢复旧草稿", () => {
    spotOrderDraftTestDriver.synchronizeMarket({ market: purrMarket });
    spotOrderDraftTestDriver.dispatch({ type: "enterPrice", value: "0.3" });
    spotOrderDraftTestDriver.dispatch({ type: "enterSize", value: "12" });

    spotOrderDraftTestDriver.synchronizeMarket({ market: hypeMarket });
    expect(spotOrderDraftTestDriver.read()).toMatchObject({ price: "", sizeInput: "" });

    spotOrderDraftTestDriver.synchronizeMarket({ market: purrMarket });
    expect(spotOrderDraftTestDriver.read()).toMatchObject({ price: "", sizeInput: "" });
  });

  it("双向切换都不按新 szDecimals 重解释旧数量", () => {
    spotOrderDraftTestDriver.synchronizeMarket({ market: hypeMarket });
    spotOrderDraftTestDriver.dispatch({ type: "enterSize", value: "2.76" });

    spotOrderDraftTestDriver.synchronizeMarket({ market: purrMarket });
    expect(spotOrderDraftTestDriver.read().sizeInput).toBe("");

    spotOrderDraftTestDriver.dispatch({ type: "enterSize", value: "12" });
    spotOrderDraftTestDriver.synchronizeMarket({ market: hypeMarket });
    expect(spotOrderDraftTestDriver.read().sizeInput).toBe("");
  });
});

describe("spotOrderTicketPreferencesPort（SIGLA-968）", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  function connect(preferences: Partial<SpotOrderTicketPreferences> = {}) {
    const adapter = createMemoryOrderTicketPreferencesAdapter<SpotOrderTicketPreferences>({
      orderType: "market",
      timeInForce: "Gtc",
      sizeUnit: "base",
      ...preferences,
    });
    cleanups.push(spotOrderTicketPreferencesPort.connect(adapter));
    return adapter;
  }

  it("接上即恢复数量单位，恢复不回写", () => {
    seedSpotOrderTicketDraft({ sizeInput: "1" });
    const adapter = connect({ sizeUnit: "quote" });
    expect(readSpotOrderTicketDraft()).toMatchObject({ orderBasis: "value", sizeInput: "" });
    expect(adapter.writes()).toEqual([]);
  });

  it("主动切单位先换算草稿再发布；同档无变化不写", () => {
    seedSpotOrderTicketDraft({});
    const adapter = connect();
    dispatchSpotOrderTicket({ type: "switchSizeBasis", basis: "value" }, null);
    expect(adapter.writes()).toEqual([{ sizeUnit: "quote" }]);
    dispatchSpotOrderTicket({ type: "switchSizeBasis", basis: "value" }, null);
    expect(adapter.writes()).toEqual([{ sizeUnit: "quote" }]);
  });

  it("外部改单位经 port 恢复进草稿", () => {
    seedSpotOrderTicketDraft({});
    const adapter = connect();
    adapter.replace({ sizeUnit: "quote" });
    expect(readSpotOrderTicketDraft().orderBasis).toBe("value");
    expect(adapter.writes()).toEqual([]);
  });
});
