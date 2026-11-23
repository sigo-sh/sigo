// @vitest-environment jsdom
/**
 * OnboardingGateCTA —— 下单门 CTA。重点回归：解析中（Resolving）态显示中性加载，
 * 不闪「请连接钱包」/「开启交易」/买卖（ADR-0013 第 2 步，消除就绪态闪烁）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EnableTradingFlow } from "@sigla/account";

import { OnboardingGateCTA } from "@/account";
import { act, cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

// window.matchMedia 是 uikit Button 依赖图的 jsdom 垫片。
window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

function flow(overrides: Partial<EnableTradingFlow> = {}): EnableTradingFlow {
  return {
    steps: [],
    step: "idle",
    phase: null,
    isPending: false,
    error: null,
    needsDeposit: false,
    signsSilently: false,
    run: vi.fn(() => Promise.resolve(true)),
    cancel: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("OnboardingGateCTA", () => {
  it("Resolving → 中性加载态，不显「请连接钱包」/「开启交易」", () => {
    render(<OnboardingGateCTA gate="Resolving" enableTrading={flow()} onPress={vi.fn()} />);

    expect(screen.getByTestId("gate-resolving")).toBeTruthy();
    expect(screen.queryByTestId("gate-connect")).toBeNull();
    expect(screen.queryByTestId("gate-enable-trading")).toBeNull();
  });

  it("NotReady → 「请连接钱包」可点击（非 disabled），点击打开 Sigla Connect Wallet", () => {
    const connect = vi.fn();
    render(<OnboardingGateCTA gate="NotReady" enableTrading={flow()} onPress={connect} />);

    const button = screen.getByTestId<HTMLButtonElement>("gate-connect");
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("NeedsEnableTrading 进入后不自动弹说明窗（访问/刷新不打断，须主动点击）", () => {
    vi.useFakeTimers();
    try {
      render(
        <OnboardingGateCTA
          gate="NeedsEnableTrading"
          enableTrading={flow({ steps: ["agent", "builderFee"] })}
          onPress={vi.fn()}
        />,
      );

      // 进入 NeedsEnableTrading 即不弹；即便时间流逝（曾经的 autoOpen debounce）也不自动开。
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.queryByTestId("enable-trading-explainer-confirm")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("NeedsEnableTrading → 手动点击立即弹说明窗", () => {
    vi.useFakeTimers();
    try {
      const requestEnableTrading = vi.fn();
      render(
        <OnboardingGateCTA
          gate="NeedsEnableTrading"
          enableTrading={flow({ steps: ["builderFee"] })}
          onPress={requestEnableTrading}
        />,
      );

      fireEvent.click(screen.getByTestId("gate-enable-trading"));
      expect(requestEnableTrading).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
