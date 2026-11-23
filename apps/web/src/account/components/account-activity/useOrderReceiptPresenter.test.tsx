// @vitest-environment jsdom
/**
 * 壳只测「回执 → 呈现」（ADR-0187）：tone → toast、effect → account 执行器、loading 跟 submissionPhase。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import type { OrderSubmissionPhase, PerpsOrderReceipt } from "@sigla/perps";
import { asAddress } from "@sigla/shared-kernel";

import { useOrderReceiptPresenter } from "./useOrderReceiptPresenter";

const mocks = vi.hoisted(() => ({
  toast: {
    loading: vi.fn(() => "toast-1"),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
  /** 真 `useTradingWriteEffectRunner` 落到会话命令上：只替身这两条命令。 */
  refresh: vi.fn(() => Promise.resolve()),
  invalidateAgent: vi.fn((_agent: unknown) => Promise.resolve()),
}));

vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: mocks.toast }));

i18n.load("en", {});
i18n.activate("en");

function wrapper({ children }: { readonly children: ReactNode }) {
  return (
    <TestAccountProvider
      overrides={{ refresh: mocks.refresh, invalidateAgent: mocks.invalidateAgent }}
    >
      <I18nProvider i18n={i18n}>{children}</I18nProvider>
    </TestAccountProvider>
  );
}

beforeEach(() => {
  for (const fn of Object.values(mocks.toast)) fn.mockClear();
  mocks.refresh.mockClear();
  mocks.invalidateAgent.mockClear();
});
afterEach(cleanup);

const agent = asAddress("0x2222222222222222222222222222222222222222");

describe("useOrderReceiptPresenter", () => {
  it.each([
    [
      {
        status: "accepted",
        finality: "working",
        tone: "success",
        code: "open.resting",
        params: {},
      },
      "success",
      "Limit order placed.",
    ],
    [
      {
        status: "unknown",
        finality: "failed",
        tone: "warning",
        code: "submission.unknown",
        params: {},
      },
      "warning",
      "Order result is unknown. Check your open orders and history.",
    ],
    [
      {
        status: "rejected",
        finality: "failed",
        tone: "error",
        code: "error",
        params: { error: "Insufficient margin to place order. asset=4" },
      },
      "error",
      "Insufficient margin to place order.",
    ],
  ] as const)("按 tone 落 toast：%o", (receipt, tone, message) => {
    const { result } = renderHook(() => useOrderReceiptPresenter({ phase: null, loading: "L" }), {
      wrapper,
    });
    result.current.present(receipt as PerpsOrderReceipt);
    expect(mocks.toast[tone]).toHaveBeenCalledWith(message, undefined);
    expect(mocks.toast.loading).not.toHaveBeenCalled();
  });

  it("相位进入 confirming 起 loading toast，回执用同一 id 落地", () => {
    const { result, rerender } = renderHook(
      ({ phase }: { phase: OrderSubmissionPhase | null }) =>
        useOrderReceiptPresenter({ phase, loading: "Order submitted" }),
      { wrapper, initialProps: { phase: null as OrderSubmissionPhase | null } },
    );
    expect(mocks.toast.loading).not.toHaveBeenCalled();
    rerender({ phase: "confirming" });
    expect(mocks.toast.loading).toHaveBeenCalledExactlyOnceWith("Order submitted");
    rerender({ phase: "reconciling" });
    expect(mocks.toast.loading).toHaveBeenCalledOnce();
    act(() => {
      result.current.present({
        status: "accepted",
        finality: "working",
        tone: "success",
        code: "open.accepted",
        params: {},
      });
    });
    expect(mocks.toast.success).toHaveBeenCalledWith("Order accepted", { id: "toast-1" });
    // 下一笔从头起 loading。
    rerender({ phase: null });
    rerender({ phase: "confirming" });
    expect(mocks.toast.loading).toHaveBeenCalledTimes(2);
  });

  it("授权类 effect 交给 account 执行器，壳不自识 builder / agent 拒单", () => {
    const { result } = renderHook(() => useOrderReceiptPresenter({ phase: null, loading: "L" }), {
      wrapper,
    });
    const receipt: PerpsOrderReceipt = {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "agent.invalid",
      params: { error: "x" },
      effect: { kind: "invalidateAgent", agentAddress: agent },
    };
    result.current.present(receipt);
    expect(mocks.invalidateAgent).toHaveBeenCalledWith(agent);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalledWith(
      "Your trading agent is no longer valid. Re-authorize to continue.",
      undefined,
    );
  });
});
