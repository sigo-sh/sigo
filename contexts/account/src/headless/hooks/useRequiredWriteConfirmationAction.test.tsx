import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { TradingWriteAction } from "../../domain/trading-write/tradingWriteAction";
import { useRequiredWriteConfirmationAction } from "./useRequiredWriteConfirmationAction";

function readyAction(run = vi.fn(async () => ({ ran: true as const, result: undefined }))) {
  return { disabled: false, isPending: false, run } satisfies TradingWriteAction<void, string>;
}

describe("useRequiredWriteConfirmationAction", () => {
  it("Ready 动作在 run 内请求确认，确认后才提交", async () => {
    const base = readyAction();
    const { result } = renderHook(() => useRequiredWriteConfirmationAction(base));

    let runPromise: ReturnType<typeof result.current.action.run> | undefined;
    act(() => {
      runPromise = result.current.action.run();
    });
    expect(result.current.isOpen).toBe(true);
    expect(base.run).not.toHaveBeenCalled();

    await act(async () => {
      result.current.confirm();
      await runPromise;
    });

    expect(base.run).toHaveBeenCalledOnce();
    expect(result.current.isOpen).toBe(false);
  });

  it("门或动作已阻塞时直接交回原 action，不先打开确认", async () => {
    const run = vi.fn(async () => ({
      ran: false as const,
      reason: { kind: "gate" as const, gate: "NeedsEnableTrading" as const },
    }));
    const blocked = {
      disabled: false,
      isPending: false,
      reason: { kind: "gate" as const, gate: "NeedsEnableTrading" as const },
      run,
    } satisfies TradingWriteAction<void, string>;
    const { result } = renderHook(() => useRequiredWriteConfirmationAction(blocked));

    await act(async () => {
      await result.current.action.run();
    });

    expect(run).toHaveBeenCalledOnce();
    expect(result.current.isOpen).toBe(false);
  });

  it("取消确认不提交", async () => {
    const base = readyAction();
    const { result } = renderHook(() => useRequiredWriteConfirmationAction(base));

    let runPromise: ReturnType<typeof result.current.action.run> | undefined;
    act(() => {
      runPromise = result.current.action.run();
    });
    await act(async () => {
      result.current.cancel();
      await runPromise;
    });

    expect(base.run).not.toHaveBeenCalled();
    expect(result.current.isOpen).toBe(false);
  });

  it("确认等待期间重渲染后调用最新 action 进行门重验", async () => {
    const stale = readyAction();
    const latest = readyAction();
    const { result, rerender } = renderHook(
      ({ action }) => useRequiredWriteConfirmationAction(action),
      { initialProps: { action: stale } },
    );

    let runPromise: ReturnType<typeof result.current.action.run> | undefined;
    act(() => {
      runPromise = result.current.action.run();
    });
    rerender({ action: latest });
    await act(async () => {
      result.current.confirm();
      await runPromise;
    });

    expect(stale.run).not.toHaveBeenCalled();
    expect(latest.run).toHaveBeenCalledOnce();
  });
});
