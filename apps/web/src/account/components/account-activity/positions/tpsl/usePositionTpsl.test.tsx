// @vitest-environment jsdom
/**
 * usePositionTpslFeedback —— 持仓 TP/SL 两段式 toast（SIGLA-1071）：
 * loading `Order submitted` → 同一 toast 原位落 `TP/SL order placed, waiting to trigger.`；
 * rejected / blocked / 抛错落 error（文案不变）；门挡下不起任何 toast。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PositionTpslSubmitOutcome } from "@sigla/perps";

import { usePositionTpslFeedback } from "./usePositionTpsl";

const { toastMock } = vi.hoisted(() => ({
  toastMock: {
    loading: vi.fn((_msg: string) => "toast-id"),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}));
vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: toastMock }));

// hook 用 useLingui() → 需 I18nProvider；激活空 en catalog，msg 回退英文源。
i18n.load("en", {});
i18n.activate("en");

function wrapper({ children }: { children: ReactNode }) {
  return <I18nProvider i18n={i18n}>{children}</I18nProvider>;
}

function readyAction(run: () => Promise<unknown>) {
  return { disabled: false, reason: undefined, run } as never;
}

function ran(result: PositionTpslSubmitOutcome) {
  return readyAction(async () => ({ ran: true, result }));
}

async function submit(action: never) {
  const { result } = renderHook(() => usePositionTpslFeedback(), { wrapper });
  let outcome: unknown;
  await act(async () => {
    outcome = await result.current.submitPositionTpsl(action);
  });
  return outcome;
}

beforeEach(() => {
  for (const fn of Object.values(toastMock)) fn.mockClear();
});

describe("usePositionTpslFeedback", () => {
  it("ok → loading Order submitted 原位变官方成功文案", async () => {
    await submit(ran({ kind: "ok", canceledExisting: false }));

    expect(toastMock.loading).toHaveBeenCalledWith("Order submitted");
    expect(toastMock.success).toHaveBeenCalledWith("TP/SL order placed, waiting to trigger.", {
      id: "toast-id",
    });
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("替换整仓 TP/SL 同用官方成功文案", async () => {
    await submit(ran({ kind: "ok", canceledExisting: true }));

    expect(toastMock.success).toHaveBeenCalledWith("TP/SL order placed, waiting to trigger.", {
      id: "toast-id",
    });
  });

  it("rejected → 同一 toast 落 error 透出 HL 原因", async () => {
    await submit(
      ran({ kind: "rejected", detail: "Order has invalid price.", canceledExisting: false }),
    );

    expect(toastMock.error).toHaveBeenCalledWith("Failed to set TP/SL: Order has invalid price.", {
      id: "toast-id",
    });
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("unknown → 同一 toast 落 warning 引导核实挂单（不报成功、不劝重发）", async () => {
    await submit(ran({ kind: "unknown", canceledExisting: false }));

    expect(toastMock.warning).toHaveBeenCalledWith(
      "The TP/SL order couldn't be confirmed. Check your open orders before trying again.",
      { id: "toast-id" },
    );
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("run 抛错 → 同一 toast 落兜底 error", async () => {
    const outcome = await submit(readyAction(() => Promise.reject(new Error("boom"))));

    expect(outcome).toBeUndefined();
    expect(toastMock.error).toHaveBeenCalledWith(
      "The TP/SL order couldn't be submitted. Please try again.",
      { id: "toast-id" },
    );
  });

  it("门挡下（快照 disabled）→ 只 run 开门 UI，不起 toast", async () => {
    const run = vi.fn(async () => ({ ran: false, reason: { kind: "gate" } }));
    await submit({ disabled: true, reason: { kind: "gate" }, run } as never);

    expect(run).toHaveBeenCalledOnce();
    expect(toastMock.loading).not.toHaveBeenCalled();
    expect(toastMock.success).not.toHaveBeenCalled();
  });
});
