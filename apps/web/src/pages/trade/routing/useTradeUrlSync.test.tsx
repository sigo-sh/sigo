// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeActiveStore } from "@sigla/outcome/testing";
import { activePerpMarketStore } from "@sigla/perps/testing";
import { activeSpotMarketStore, DEFAULT_SPOT_COIN } from "@sigla/spot/testing";

import { useTradeUrlSync } from "./useTradeUrlSync";

const mocks = vi.hoisted(() => ({
  splat: "ETH",
  navigate: vi.fn(),
  // perp 走真 active store（入向写 / 出向订阅都是真的），记录写入断言委托。
  perpWrites: [] as Array<{ coin: string | null; intent: string }>,
  // spot 走真 active store（入向写 / 出向订阅都是真的），记录写入断言委托。
  spotWrites: [] as Array<{ coin: string; intent: string }>,
}));

vi.mock("@tanstack/react-router", () => ({
  getRouteApi: () => ({ useParams: () => ({ _splat: mocks.splat }) }),
}));

vi.mock("@/platform/routing/useNavigate", () => ({ useNavigate: () => mocks.navigate }));

describe("useTradeUrlSync", () => {
  let unsubscribePerp: () => void = () => undefined;
  let unsubscribeSpot: () => void = () => undefined;
  beforeEach(() => {
    activePerpMarketStore.setState({ coin: null, intent: "push" });
    mocks.perpWrites = [];
    unsubscribePerp = activePerpMarketStore.subscribe((state) => {
      mocks.perpWrites.push({ coin: state.coin, intent: state.intent });
    });
    activeSpotMarketStore.setState({ coin: DEFAULT_SPOT_COIN, intent: "push" });
    mocks.spotWrites = [];
    unsubscribeSpot = activeSpotMarketStore.subscribe((state) => {
      mocks.spotWrites.push({ coin: state.coin, intent: state.intent });
    });
    mocks.splat = "ETH";
    mocks.navigate.mockReset();
    // outcome 走真 active store（入向写 / 出向订阅都是真的）：每例从未选中起步。
    outcomeActiveStore.setState({ slug: null, intent: "push" });
  });

  afterEach(() => {
    cleanup();
    unsubscribePerp();
    unsubscribeSpot();
  });

  it("Perp 页选择休眠 Spot store 的默认 HYPE/USDC 时仍显式导航", () => {
    const { result } = renderHook(() => useTradeUrlSync("perp"));
    mocks.navigate.mockClear();
    mocks.spotWrites = [];

    act(() => result.current({ kind: "spot", locator: "HYPE/USDC" }));

    expect(mocks.navigate).toHaveBeenCalledWith("/trade/HYPE/USDC");
    expect(mocks.spotWrites).toEqual([]);
  });

  it("Spot 页选择休眠 Perp store 的同值市场时仍显式导航", () => {
    mocks.splat = "PURR/USDC";
    const { result } = renderHook(() => useTradeUrlSync("spot"));
    mocks.navigate.mockClear();
    mocks.perpWrites = [];

    act(() => result.current({ kind: "perp", locator: "SOL" }));

    expect(mocks.navigate).toHaveBeenCalledWith("/trade/SOL");
    expect(mocks.perpWrites).toEqual([]);
  });

  it("同 kind 的一般路径继续委托对应 context store", () => {
    const perp = renderHook(() => useTradeUrlSync("perp"));
    mocks.navigate.mockClear();
    mocks.perpWrites = [];

    act(() => perp.result.current({ kind: "perp", locator: "ADA" }));

    expect(mocks.perpWrites).toEqual([{ coin: "ADA", intent: "push" }]);
    // 同 spot：不直接导航，URL 只经 perp store 的出向订阅反射（带意图）。
    expect(mocks.navigate.mock.calls).toEqual([["/trade/ADA", { replace: false }]]);

    perp.unmount();
    mocks.splat = "HYPE/USDC";
    const spot = renderHook(() => useTradeUrlSync("spot"));
    mocks.navigate.mockClear();
    mocks.spotWrites = [];

    act(() => spot.result.current({ kind: "spot", locator: "PURR/USDC" }));

    expect(mocks.spotWrites).toEqual([{ coin: "PURR/USDC", intent: "push" }]);
    // 不直接导航：URL 只经 spot store 的出向订阅反射（带 replace 意图的那条路径），
    // 不是跨 kind 那种一参直跳。
    expect(mocks.navigate.mock.calls).toEqual([["/trade/PURR/USDC", { replace: false }]]);
  });

  it("outcome store 选中 slug 经出向订阅反射到 URL（replace 意图透传）", () => {
    renderHook(() => useTradeUrlSync("outcome"));
    mocks.navigate.mockClear();

    act(() => outcomeActiveStore.setState({ slug: "btc-above-100k", intent: "replace" }));

    expect(mocks.navigate).toHaveBeenCalledWith("/trade/btc-above-100k", { replace: true });
  });
});
