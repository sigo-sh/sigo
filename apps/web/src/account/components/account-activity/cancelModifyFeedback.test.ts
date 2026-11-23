// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { I18nProvider } from "@lingui/react";
import { HttpRequestError } from "@nktkas/hyperliquid";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatReject } from "@sigla/trading-kernel/headless";

import { resolveModifyOrderToast, useCancelOrderFeedback } from "./cancelModifyFeedback";

const { toastMock } = vi.hoisted(() => ({
  toastMock: {
    loading: vi.fn(() => "toast-id"),
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: toastMock }));

/** 已就绪、提交即抛错的写动作。 */
function failingAction(error: unknown) {
  return {
    disabled: false,
    run: () => Promise.reject(error),
  };
}

function Wrapper({ children }: PropsWithChildren) {
  return createElement(I18nProvider, { i18n }, children);
}

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
  vi.clearAllMocks();
});

afterEach(cleanup);

describe("resolveModifyOrderToast", () => {
  it("rejected 态经 formatWriteError 剥 bbo 尾巴，与官方逐字一致（SIGLA-1266）", () => {
    const outcome = {
      kind: "rejected" as const,
      oid: 1,
      message:
        "Error placing new order during modify: Post only order would have immediately matched, bbo was 0.003689@0.003696.",
    };
    expect(
      resolveModifyOrderToast(outcome, i18n, {
        success: "Order modified",
        failure: msg`Order modification failed`,
      }),
    ).toEqual({
      tone: "error",
      message:
        "Error placing new order during modify: Post only order would have immediately matched",
    });
  });
});

describe("useCancelOrderFeedback", () => {
  it("单笔撤单的已知 HTTP 429 失败投影为稳定文案", async () => {
    const { result } = renderHook(useCancelOrderFeedback, { wrapper: Wrapper });

    await act(() =>
      result.current.submitCancelOrder(failingAction(new Error("429 Too Many Requests - null"))),
    );

    expect(toastMock.error).toHaveBeenCalledWith("Rate limited", { id: "toast-id" });
  });

  it.each([
    ["submitCancelOrder", "cancel 0: Order was never placed, already canceled, or filled. asset=4"],
    ["submitCancelAllOrders", "cancel 1: Agent is invalid or expired asset=4"],
  ] as const)("%s 透出清洗后的 HL 撤单原因", async (submit, rawReason) => {
    const { result } = renderHook(useCancelOrderFeedback, { wrapper: Wrapper });

    await act(() => result.current[submit](failingAction(new Error(rawReason))));

    expect(toastMock.error).toHaveBeenCalledWith(formatReject(rawReason, i18n), {
      id: "toast-id",
    });
  });

  it.each([
    ["submitCancelOrder", "Unexpected error canceling order"],
    ["submitCancelAllOrders", "Unexpected error canceling orders"],
  ] as const)("%s 传输层失败不直出 SDK 原文，用兜底（SIGLA-1241）", async (submit, fallback) => {
    const { result } = renderHook(useCancelOrderFeedback, { wrapper: Wrapper });
    const transportError = new HttpRequestError({ cause: new TypeError("Failed to fetch") });

    await act(() => result.current[submit](failingAction(transportError)));

    expect(toastMock.error).toHaveBeenCalledWith(fallback, { id: "toast-id" });
  });

  it.each([
    ["submitCancelOrder", "Unexpected error canceling order"],
    ["submitCancelAllOrders", "Unexpected error canceling orders"],
  ] as const)("%s 拿不到 Error.message 时保留兜底文案", async (submit, fallback) => {
    const { result } = renderHook(useCancelOrderFeedback, { wrapper: Wrapper });

    await act(() => result.current[submit](failingAction({ reason: "unreadable" })));

    expect(toastMock.error).toHaveBeenCalledWith(fallback, { id: "toast-id" });
  });

  it("兜底文案不含 Please try again（SIGLA-332 AC）", async () => {
    const { result } = renderHook(useCancelOrderFeedback, { wrapper: Wrapper });

    await act(() => result.current.submitCancelOrder(failingAction(new Error(""))));

    const message = toastMock.error.mock.calls.at(-1)?.[0];
    expect(message).toBe("Unexpected error canceling order");
    expect(message).not.toContain("Please try again");
  });
});
