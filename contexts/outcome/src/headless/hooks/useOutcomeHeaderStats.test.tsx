// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { OutcomeAssetCtx } from "../../domain/entities/OutcomeTicker";
import { createOutcomeAssetCtxFeed } from "../../infrastructure/outcomeAssetCtxFeed";
import { useOutcomeHeaderStats } from "./useOutcomeHeaderStats";

const mocks = vi.hoisted(() => ({ runtime: undefined as unknown }));
vi.mock("../providers/outcomeRuntimeSlot", () => ({ useOutcomeRuntime: () => mocks.runtime }));
afterEach(() => vi.useRealTimers());

it("data/display 独立；切侧保对应 coin，换市场不漏旧帧，data=false 释放且无 coin 不订", () => {
  vi.useFakeTimers();
  const callbacks = new Map<string, (ctx: OutcomeAssetCtx) => void>();
  const release = vi.fn();
  const subscribe = vi.fn((coin: string, push: (ctx: OutcomeAssetCtx) => void) => {
    callbacks.set(coin, push);
    return () => release(coin);
  });
  const assetCtx = createOutcomeAssetCtxFeed(subscribe);
  mocks.runtime = { assetCtx };
  const frame = (coin: string, markPx: string): OutcomeAssetCtx => ({
    coin,
    markPx,
    midPx: null,
    prevDayPx: "0.5",
    dayNtlVlm: "0",
    dayBaseVlm: "0",
    circulatingSupply: "462",
  });
  const view = renderHook(
    ({ coin, opposite, display, data }) => useOutcomeHeaderStats(coin, opposite, { display, data }),
    { initialProps: { coin: "#10", opposite: "#11", display: true, data: true } },
  );
  act(() => {
    callbacks.get("#10")?.(frame("#10", "0.7"));
    callbacks.get("#11")?.(frame("#11", "0.3"));
    vi.advanceTimersByTime(20);
  });
  expect(view.result.current.ticker?.chancePercent?.toString()).toBe("70");
  expect(view.result.current.openInterest?.toString()).toBe("462");
  view.rerender({ coin: "#10", opposite: "#11", display: false, data: true });
  act(() => {
    callbacks.get("#10")?.(frame("#10", "0.8"));
    vi.advanceTimersByTime(20);
  });
  expect(assetCtx.receivedFor("#10").getState().ticker?.chancePercent?.toString()).toBe("80");
  expect(view.result.current.ticker?.chancePercent?.toString()).toBe("70");
  expect(release).not.toHaveBeenCalled();
  view.rerender({ coin: "#10", opposite: "#11", display: true, data: true });
  act(() => vi.advanceTimersByTime(20));
  expect(view.result.current.ticker?.chancePercent?.toString()).toBe("80");
  view.rerender({ coin: "#11", opposite: "#10", display: true, data: true });
  // effect 顺序可能先释放旧侧；新的订阅必须等新帧，不借别侧旧值填补。
  act(() => {
    callbacks.get("#11")?.(frame("#11", "0.3"));
    vi.advanceTimersByTime(20);
  });
  expect(view.result.current.ticker?.coin).toBe("#11");
  const late = callbacks.get("#11");
  view.rerender({ coin: "#20", opposite: "#21", display: true, data: true });
  act(() => {
    late?.(frame("#11", "0.9"));
    vi.advanceTimersByTime(20);
  });
  expect(view.result.current.ticker).toBeUndefined();
  expect(view.result.current.openInterest).toBeNull();
  view.rerender({ coin: "", opposite: "", display: true, data: false });
  expect(subscribe.mock.calls.map(([coin]) => coin)).not.toContain("");
  expect(release).toHaveBeenCalledWith("#20");
  view.unmount();
});
