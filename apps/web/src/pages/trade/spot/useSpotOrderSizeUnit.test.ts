// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { seedSpotOrderDraft, SpotMarket, spotOrderDraftTestDriver } from "@sigla/spot/testing";
import { setOrderSizeUnit } from "@sigla/trade-settings";

import { startOrderPanelPreferencesBridge } from "@/platform/trade/orderPanelPreferencesBridge";

import { SpotOrderTicketTestProvider } from "./SpotOrderTicketContext.fixture";
import { useSpotOrderSizeUnit } from "./useSpotOrderSizeUnit";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 1,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: false,
});

function resetDraft(): void {
  seedSpotOrderDraft(
    {
      orderType: "limit",
      orderBasis: "size",
      sizeInput: "",
      valueInput: "",
      price: "",
    },
    market.wsCoin,
  );
}

const wrapper = ({ children }: { readonly children: ReactNode }) =>
  createElement(SpotOrderTicketTestProvider, { market }, children);

describe("useSpotOrderSizeUnit", () => {
  // 偏好发布 / 恢复经 web adapter 接到 ticket 的偏好 port（SIGLA-968）。
  let stopBridge: (() => void) | undefined;

  beforeEach(() => {
    localStorage.clear();
    resetDraft();
    setOrderSizeUnit("base");
    stopBridge = startOrderPanelPreferencesBridge();
  });

  afterEach(() => {
    stopBridge?.();
    act(() => {
      resetDraft();
      setOrderSizeUnit("base");
    });
  });

  it("下单区切 quote 时清空数量框并同步盘口偏好", async () => {
    seedSpotOrderDraft({ orderType: "limit", price: "20", sizeInput: "10" }, market.wsCoin);
    const { result } = renderHook(() => useSpotOrderSizeUnit(), { wrapper });

    act(() => result.current.selectSizeUnit("quote"));

    await waitFor(() => {
      expect(spotOrderDraftTestDriver.read()).toMatchObject({
        orderBasis: "value",
        sizeInput: "",
        valueInput: "",
      });
    });
    expect(result.current.sizeUnit).toBe("quote");
  });

  it("无 reference price 时切换仍照常清空并发布偏好（清空不需要换算，故不依赖 price）", () => {
    seedSpotOrderDraft(
      {
        orderType: "market",
        sizeInput: "10",
        price: "",
      },
      market.wsCoin,
    );
    const { result } = renderHook(() => useSpotOrderSizeUnit(), {
      wrapper: ({ children }) =>
        createElement(
          SpotOrderTicketTestProvider,
          {
            market,
            input: { mid: "" },
          },
          children,
        ),
    });

    act(() => result.current.selectSizeUnit("quote"));

    expect(spotOrderDraftTestDriver.read()).toMatchObject({
      orderBasis: "value",
      sizeInput: "",
      valueInput: "",
    });
    expect(result.current.sizeUnit).toBe("quote");
  });

  it("surface 重挂时用共享偏好同步空草稿", async () => {
    setOrderSizeUnit("quote");

    renderHook(() => useSpotOrderSizeUnit(), { wrapper });

    await waitFor(() => {
      expect(spotOrderDraftTestDriver.read()).toMatchObject({
        orderBasis: "value",
        valueInput: "",
      });
    });
  });
});
