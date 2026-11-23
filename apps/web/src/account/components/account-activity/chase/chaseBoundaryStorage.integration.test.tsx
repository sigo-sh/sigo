import { act, renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it } from "vitest";

import { useChaseBoundaryDraft } from "@sigla/perps";
import { PerpMarket } from "@sigla/perps/testing";

import { webChaseBoundaryPlatform } from "./chaseBoundaryStorage";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const bbo = { bid: new BigNumber("1896.9"), ask: new BigNumber("2000") };

describe("web Chase 距离偏好（localStorage 承载）", () => {
  beforeEach(() => localStorage.clear());

  it.each([
    ["perps-order", "absolute"],
    ["spot-order", "percent"],
    ["perps-close", "percent"],
  ] as const)("%s 使用对应 surface 的干净默认单位", (surface, unit) => {
    const { result } = renderHook(() =>
      useChaseBoundaryDraft({ surface, market, side: "buy", bbo }, webChaseBoundaryPlatform),
    );

    expect(result.current).toMatchObject({ enabled: false, unit, value: "" });
  });

  it("只跨挂载保存开关和单位，不保存数值", () => {
    const first = renderHook(() =>
      useChaseBoundaryDraft(
        { surface: "perps-order", market, side: "buy", bbo },
        webChaseBoundaryPlatform,
      ),
    );
    act(() => {
      first.result.current.setEnabled(true);
      first.result.current.setUnit("absolute");
      first.result.current.setValue("100");
    });
    first.unmount();

    const second = renderHook(() =>
      useChaseBoundaryDraft(
        { surface: "perps-order", market, side: "buy", bbo },
        webChaseBoundaryPlatform,
      ),
    );
    expect(second.result.current).toMatchObject({ enabled: true, unit: "absolute", value: "" });
  });

  it("各 surface 独立持久化且忽略旧共享偏好", () => {
    localStorage.setItem(
      "sigla.chase-boundary-preference",
      JSON.stringify({ enabled: true, unit: "absolute" }),
    );
    const perps = renderHook(() =>
      useChaseBoundaryDraft(
        { surface: "perps-order", market, side: "buy", bbo },
        webChaseBoundaryPlatform,
      ),
    );
    act(() => {
      perps.result.current.setEnabled(true);
      perps.result.current.setUnit("percent");
    });
    perps.unmount();

    const restoredPerps = renderHook(() =>
      useChaseBoundaryDraft(
        { surface: "perps-order", market, side: "buy", bbo },
        webChaseBoundaryPlatform,
      ),
    );
    const spot = renderHook(() =>
      useChaseBoundaryDraft(
        { surface: "spot-order", market, side: "buy", bbo },
        webChaseBoundaryPlatform,
      ),
    );
    const close = renderHook(() =>
      useChaseBoundaryDraft(
        { surface: "perps-close", market, side: "buy", bbo },
        webChaseBoundaryPlatform,
      ),
    );

    expect(restoredPerps.result.current).toMatchObject({ enabled: true, unit: "percent" });
    expect(spot.result.current).toMatchObject({ enabled: false, unit: "percent" });
    expect(close.result.current).toMatchObject({ enabled: false, unit: "percent" });
  });

  it("切换单位时原子更新为维持当前边界的值", () => {
    const { result } = renderHook(() =>
      useChaseBoundaryDraft(
        { surface: "spot-order", market, side: "buy", bbo },
        webChaseBoundaryPlatform,
      ),
    );
    act(() => {
      result.current.setValue("6");
    });

    act(() => {
      result.current.setUnit("absolute");
    });

    expect(result.current).toMatchObject({ unit: "absolute", value: "113.81" });
  });

  it("从 USDC 切到百分比时显示最多 2 位小数", () => {
    const { result } = renderHook(() =>
      useChaseBoundaryDraft(
        {
          surface: "perps-order",
          market,
          side: "buy",
          bbo: { bid: new BigNumber("2455.9"), ask: new BigNumber("2456") },
        },
        webChaseBoundaryPlatform,
      ),
    );
    act(() => {
      result.current.setValue("6");
    });
    act(() => {
      result.current.setUnit("percent");
    });

    expect(result.current).toMatchObject({ unit: "percent", value: "0.24" });
  });

  it.each(["", "abc", "0", "-1"])("无效值 %s 可切单位并保留输入", (value) => {
    const { result } = renderHook(() =>
      useChaseBoundaryDraft(
        { surface: "spot-order", market, side: "buy", bbo: undefined },
        webChaseBoundaryPlatform,
      ),
    );
    act(() => {
      result.current.setValue(value);
    });

    act(() => {
      result.current.setUnit("absolute");
    });

    expect(result.current).toMatchObject({ canChangeUnit: true, unit: "absolute", value });
  });

  it("有效值缺对应 BBO 时禁止切换单位", () => {
    const { result } = renderHook(() =>
      useChaseBoundaryDraft(
        {
          surface: "spot-order",
          market,
          side: "sell",
          bbo: { bid: new BigNumber("1896.9"), ask: undefined },
        },
        webChaseBoundaryPlatform,
      ),
    );
    act(() => {
      result.current.setValue("1");
    });

    expect(result.current.canChangeUnit).toBe(false);
    act(() => {
      result.current.setUnit("absolute");
    });
    expect(result.current).toMatchObject({ unit: "percent", value: "1" });
  });

  it("会产生非正边界的无效值仍可切单位并保留输入", () => {
    const { result } = renderHook(() =>
      useChaseBoundaryDraft(
        { surface: "spot-order", market, side: "sell", bbo },
        webChaseBoundaryPlatform,
      ),
    );
    act(() => {
      result.current.setValue("100");
    });

    expect(result.current.canChangeUnit).toBe(true);
    act(() => {
      result.current.setUnit("absolute");
    });
    expect(result.current).toMatchObject({ unit: "absolute", value: "100" });
  });

  it("切换后的 BBO 更新不重算已转换值", () => {
    const { result, rerender } = renderHook(
      ({ currentBbo }) =>
        useChaseBoundaryDraft(
          {
            surface: "spot-order",
            market,
            side: "buy",
            bbo: currentBbo,
          },
          webChaseBoundaryPlatform,
        ),
      { initialProps: { currentBbo: bbo } },
    );
    act(() => {
      result.current.setValue("6");
    });
    act(() => {
      result.current.setUnit("absolute");
    });

    rerender({
      currentBbo: { bid: new BigNumber("2000"), ask: new BigNumber("2001") },
    });

    expect(result.current).toMatchObject({ unit: "absolute", value: "113.81" });
  });
});
