// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderDraftTestDriver, PerpMarket, seedOrderDraft } from "@sigla/perps/testing";
import { setOrderSizeUnit } from "@sigla/trade-settings";

import { startOrderPanelPreferencesBridge } from "@/platform/trade/orderPanelPreferencesBridge";

import { PerpsOrderTicketTestProvider } from "./order-form/PerpsOrderTicketContext.fixture";
import { usePerpsOrderSizeUnit } from "./usePerpsOrderSizeUnit";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const input = { leverage: 25, mid: "2000", mark: "2000" };

function wrapper({ children }: { children: ReactNode }) {
  return createElement(PerpsOrderTicketTestProvider, { market, input }, children);
}

describe("usePerpsOrderSizeUnit", () => {
  // 偏好发布 / 恢复经 web adapter 接到 ticket 的偏好 port（SIGLA-968）。
  let stopBridge: (() => void) | undefined;

  beforeEach(() => {
    localStorage.clear();
    seedOrderDraft();
    setOrderSizeUnit("base");
    stopBridge = startOrderPanelPreferencesBridge();
  });

  afterEach(() => {
    stopBridge?.();
    act(() => {
      seedOrderDraft();
      setOrderSizeUnit("base");
    });
  });

  it("盘口切 quote 时清空草稿，再发布共享偏好", () => {
    seedOrderDraft({
      tab: "limit",
      price: "2000",
      orderBasis: "size",
      sizeInput: "6.3162",
    });
    const { result } = renderHook(() => usePerpsOrderSizeUnit(), { wrapper });

    act(() => result.current.selectSizeUnit("quote"));

    expect(orderDraftTestDriver.read()).toMatchObject({
      orderBasis: "value",
      sizeInput: "",
      valueInput: "",
    });
    expect(result.current.sizeUnit).toBe("quote");
  });

  it("Limit 0.01 ETH 切 Value 时只发布一次完整草稿，不暴露中间空态", () => {
    seedOrderDraft({
      tab: "limit",
      price: "2400",
      orderBasis: "size",
      sizeInput: "0.01",
    });
    const updates: Array<{ orderBasis: string; sizeInput: string; valueInput: string }> = [];
    const unsubscribe = orderDraftTestDriver.subscribe((draft) => {
      updates.push({
        orderBasis: draft.orderBasis,
        sizeInput: draft.sizeInput,
        valueInput: draft.valueInput,
      });
    });
    const context2400 = ({ children }: { children: ReactNode }) =>
      createElement(
        PerpsOrderTicketTestProvider,
        { market, input: { ...input, mid: "2400", mark: "2400" } },
        children,
      );
    const { result } = renderHook(() => usePerpsOrderSizeUnit(), { wrapper: context2400 });

    act(() => result.current.selectSizeUnit("quote"));

    expect(updates).toEqual([{ orderBasis: "value", sizeInput: "", valueInput: "" }]);
    unsubscribe();
  });

  it("无 price 时切换仍照常清空并发布偏好（清空不需要换算，故不依赖 price）", () => {
    seedOrderDraft({
      tab: "market",
      price: "",
      orderBasis: "size",
      sizeInput: "0.01",
    });
    const missingPrice = ({ children }: { children: ReactNode }) =>
      createElement(PerpsOrderTicketTestProvider, { market }, children);
    const { result } = renderHook(() => usePerpsOrderSizeUnit(), { wrapper: missingPrice });

    act(() => result.current.selectSizeUnit("quote"));

    expect(orderDraftTestDriver.read()).toMatchObject({
      orderBasis: "value",
      sizeInput: "",
      valueInput: "",
    });
    expect(result.current.sizeUnit).toBe("quote");
  });

  it("reload 恢复 quote 偏好时同步空草稿 basis", async () => {
    setOrderSizeUnit("quote");

    renderHook(() => usePerpsOrderSizeUnit(), { wrapper });

    await waitFor(() => {
      expect(orderDraftTestDriver.read()).toMatchObject({ orderBasis: "value", valueInput: "" });
    });
  });

  // 与 mobile OrderUnitSheet 同一规则：margin 只活在 ticket 草稿，不进二态偏好
  it("切 margin 只清空草稿，不污染二态偏好，偏好回灌也不把它打回", () => {
    seedOrderDraft({
      tab: "limit",
      price: "2000",
      orderBasis: "size",
      sizeInput: "1",
    });
    const { result } = renderHook(() => usePerpsOrderSizeUnit(), { wrapper });

    act(() => result.current.selectOrderBasis("margin"));

    expect(orderDraftTestDriver.read()).toMatchObject({
      orderBasis: "margin",
      sizeInput: "",
      marginInput: "",
    });
    // base 偏好没把草稿打回 size
    expect(result.current.sizeUnit).toBe("base");
    expect(orderDraftTestDriver.read()).toMatchObject({ orderBasis: "margin" });
  });

  it("盘口从 margin 切 quote 时草稿清空并发布偏好", () => {
    seedOrderDraft({
      tab: "limit",
      price: "2000",
      orderBasis: "margin",
      marginInput: "80",
    });
    const { result } = renderHook(() => usePerpsOrderSizeUnit(), { wrapper });

    act(() => result.current.selectSizeUnit("quote"));

    expect(orderDraftTestDriver.read()).toMatchObject({
      orderBasis: "value",
      marginInput: "",
      valueInput: "",
    });
    expect(result.current.sizeUnit).toBe("quote");
  });
});
