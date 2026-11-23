// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { useMarketPriceFormatter, useMarketPriceFormatterState } from "./useMarketPriceFormatter";

const mocks = vi.hoisted(() => ({ useMarketMid: vi.fn<() => string | undefined>() }));

vi.mock("./useMarketMid", () => ({ useMarketMid: mocks.useMarketMid }));

beforeEach(() => mocks.useMarketMid.mockReturnValue("1904.7"));

describe("useMarketPriceFormatter", () => {
  it("绑定该 market 的当前中间价，供所有展示行共用", () => {
    const market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    const precision = vi.spyOn(market, "priceScaleDecimals");
    const { result } = renderHook(() => useMarketPriceFormatter(market, ACTIVE_MARKET_DATA_DEMAND));

    expect(result.current("1902")).toBe("1,902.0");
    expect(result.current("1901.04")).toBe("1,901.0");
    expect(precision).toHaveBeenCalledOnce();
    expect(precision).toHaveBeenCalledWith("1904.7");
  });

  it("同时发布 reference price 就绪态，供价格面延迟首帧", () => {
    const market = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    const ready = renderHook(() => useMarketPriceFormatterState(market, ACTIVE_MARKET_DATA_DEMAND));
    expect(ready.result.current.isReferencePriceReady).toBe(true);
    expect(ready.result.current.formatPrice("1902")).toBe("1,902.0");

    mocks.useMarketMid.mockReturnValue(undefined);
    ready.rerender();
    expect(ready.result.current.isReferencePriceReady).toBe(false);
  });
});
