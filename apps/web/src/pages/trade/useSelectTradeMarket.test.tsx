// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeActiveStore } from "@sigla/outcome/testing";
import { activePerpMarketStore } from "@sigla/perps/testing";
import { activeSpotMarketStore, DEFAULT_SPOT_COIN } from "@sigla/spot/testing";

import { useSelectTradeMarket } from "./useSelectTradeMarket";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  // perp 走真 active store（进程级单例），断言读 store 的写入记录。
  perpWrites: [] as Array<{ coin: string | null; intent: string }>,
  // spot 走真 active store（进程级单例），断言读 store 的写入记录。
  spotWrites: [] as Array<{ coin: string; intent: string }>,
  // outcome 同样走真 active store（进程级单例）。
  outcomeWrites: [] as Array<{ slug: string | null; intent: string }>,
}));

vi.mock("@/platform/routing/useNavigate", () => ({ useNavigate: () => mocks.navigate }));

describe("useSelectTradeMarket", () => {
  let unsubscribePerp: () => void = () => undefined;
  let unsubscribeSpot: () => void = () => undefined;
  let unsubscribeOutcome: () => void = () => undefined;
  beforeEach(() => {
    mocks.navigate.mockReset();
    activePerpMarketStore.setState({ coin: "BTC", intent: "push" });
    mocks.perpWrites = [];
    unsubscribePerp = activePerpMarketStore.subscribe((state) => {
      mocks.perpWrites.push({ coin: state.coin, intent: state.intent });
    });
    activeSpotMarketStore.setState({ coin: DEFAULT_SPOT_COIN, intent: "push" });
    mocks.spotWrites = [];
    unsubscribeSpot = activeSpotMarketStore.subscribe((state) => {
      mocks.spotWrites.push({ coin: state.coin, intent: state.intent });
    });
    outcomeActiveStore.setState({ slug: null, intent: "push" });
    mocks.outcomeWrites = [];
    unsubscribeOutcome = outcomeActiveStore.subscribe((state) => {
      mocks.outcomeWrites.push({ slug: state.slug, intent: state.intent });
    });
  });

  afterEach(() => {
    unsubscribePerp();
    unsubscribeSpot();
    unsubscribeOutcome();
    cleanup();
  });

  it("跨 kind 一律直接导航，不写休眠 store（其等值 no-op 会吞掉切换）", () => {
    const perp = renderHook(() => useSelectTradeMarket("perp"));
    act(() => perp.result.current({ kind: "spot", locator: "HYPE/USDC" }));
    act(() => perp.result.current({ kind: "outcome", locator: "#120" }));

    const spot = renderHook(() => useSelectTradeMarket("spot"));
    act(() => spot.result.current({ kind: "perp", locator: "SOL" }));

    expect(mocks.navigate.mock.calls).toEqual([
      ["/trade/HYPE/USDC"],
      ["/trade/#120"],
      ["/trade/SOL"],
    ]);
    expect(mocks.spotWrites).toEqual([]);
    expect(mocks.outcomeWrites).toEqual([]);
    expect(mocks.perpWrites).toEqual([]);
  });

  it("同 kind 委托对应 context store（规范化 / 回落归 context reconciler）", () => {
    const perp = renderHook(() => useSelectTradeMarket("perp"));
    act(() => perp.result.current({ kind: "perp", locator: "ADA" }));
    const spot = renderHook(() => useSelectTradeMarket("spot"));
    act(() => spot.result.current({ kind: "spot", locator: "PURR/USDC" }));
    const outcome = renderHook(() => useSelectTradeMarket("outcome"));
    act(() => outcome.result.current({ kind: "outcome", locator: "#120" }));

    expect(mocks.perpWrites).toEqual([{ coin: "ADA", intent: "push" }]);
    expect(mocks.spotWrites).toEqual([{ coin: "PURR/USDC", intent: "push" }]);
    expect(mocks.outcomeWrites).toEqual([{ slug: "#120", intent: "push" }]);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});
