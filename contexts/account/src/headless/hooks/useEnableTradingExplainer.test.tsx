// @vitest-environment jsdom
/**
 * useEnableTradingExplainer —— 说明窗承接 Enable Trading 签名生命周期。
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { WalletOperationPhase } from "../../application/walletSigner";
import { useEnableTradingExplainer } from "./useEnableTradingExplainer";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((innerResolve) => {
    resolve = innerResolve;
  });
  return { promise, resolve };
}

describe("useEnableTradingExplainer", () => {
  it("失败留窗可重试，关闭后重开清除旧错误且再次确认只展示新失败", async () => {
    const firstAttempt = createDeferred<boolean>();
    const secondAttempt = createDeferred<boolean>();
    const firstError = new Error("first attempt failed");
    const secondError = new Error("second attempt failed");
    const run = vi
      .fn<() => Promise<boolean>>()
      .mockReturnValueOnce(firstAttempt.promise)
      .mockReturnValueOnce(secondAttempt.promise);
    const { result, rerender } = renderHook(
      ({ error, needsDeposit }: { error: Error | null; needsDeposit: boolean }) =>
        useEnableTradingExplainer(run, vi.fn(), false, ["agent"], {
          activeStep: "idle",
          phase: null,
          isPending: false,
          error,
          needsDeposit,
        }),
      { initialProps: { error: null as Error | null, needsDeposit: false } },
    );

    act(() => {
      result.current.requestEnableTrading();
    });
    act(() => {
      result.current.explainerProps.onConfirm();
    });
    rerender({ error: firstError, needsDeposit: true });
    await act(async () => {
      firstAttempt.resolve(false);
      await firstAttempt.promise;
    });

    expect(result.current.explainerProps.open).toBe(true);
    expect(result.current.explainerProps.error).toBe(firstError);
    expect(result.current.explainerProps.needsDeposit).toBe(true);

    act(() => {
      result.current.requestEnableTrading();
    });
    expect(result.current.explainerProps.error).toBe(firstError);
    expect(run).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.explainerProps.onOpenChange(false);
    });
    act(() => {
      result.current.requestEnableTrading();
    });

    expect(result.current.explainerProps.open).toBe(true);
    expect(result.current.explainerProps.error).toBeNull();
    expect(result.current.explainerProps.needsDeposit).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.explainerProps.onConfirm();
    });
    expect(result.current.explainerProps.error).toBeNull();
    rerender({ error: secondError, needsDeposit: false });
    await act(async () => {
      secondAttempt.resolve(false);
      await secondAttempt.promise;
    });

    expect(run).toHaveBeenCalledTimes(2);
    expect(result.current.explainerProps.error).toBe(secondError);
    expect(result.current.explainerProps.needsDeposit).toBe(false);
  });

  it("签名进行中可关窗，连签在后台继续；关窗期间失败不把窗弹回来", async () => {
    const deferred = createDeferred<boolean>();
    const run = vi.fn(() => deferred.promise);
    const { result } = renderHook(() => useEnableTradingExplainer(run, vi.fn(), false, ["agent"]));

    act(() => {
      result.current.requestEnableTrading();
    });
    act(() => {
      result.current.explainerProps.onConfirm();
    });
    expect(result.current.explainerProps.isPending).toBe(true);

    act(() => {
      result.current.explainerProps.onOpenChange(false);
    });
    expect(result.current.explainerProps.open).toBe(false);
    expect(result.current.explainerProps.isPending).toBe(true);

    await act(async () => {
      deferred.resolve(false);
      await deferred.promise;
    });

    await waitFor(() => {
      expect(result.current.explainerProps.isPending).toBe(false);
    });
    expect(result.current.explainerProps.open).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("签名中关窗后重开看到进度；失败留在弹窗内允许重试", async () => {
    const deferred = createDeferred<boolean>();
    const run = vi.fn(() => deferred.promise);
    const { result } = renderHook(() => useEnableTradingExplainer(run, vi.fn(), false, ["agent"]));

    act(() => {
      result.current.requestEnableTrading();
    });
    act(() => {
      result.current.explainerProps.onConfirm();
    });
    act(() => {
      result.current.explainerProps.onOpenChange(false);
    });
    act(() => {
      result.current.requestEnableTrading();
    });
    expect(result.current.explainerProps.open).toBe(true);
    expect(result.current.explainerProps.isPending).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.resolve(false);
      await deferred.promise;
    });

    await waitFor(() => {
      expect(result.current.explainerProps.isPending).toBe(false);
    });
    expect(result.current.explainerProps.open).toBe(true);

    act(() => {
      result.current.explainerProps.onConfirm();
    });
    await waitFor(() => {
      expect(run).toHaveBeenCalledTimes(2);
      expect(result.current.explainerProps.isPending).toBe(false);
    });
    expect(result.current.explainerProps.open).toBe(true);
  });

  it("外部钱包等切链 / 等签名时才可放弃；放弃交给 cancel，留窗标记已取消，再次确认清掉", async () => {
    const attempt = createDeferred<boolean>();
    const run = vi.fn(() => attempt.promise);
    const cancel = vi.fn();
    const { result, rerender } = renderHook(
      ({ phase, signsSilently }: { phase: WalletOperationPhase | null; signsSilently: boolean }) =>
        useEnableTradingExplainer(run, cancel, signsSilently, ["agent"], {
          activeStep: phase === null ? "idle" : "agent",
          phase,
          isPending: phase !== null,
          error: null,
          needsDeposit: false,
        }),
      {
        initialProps: {
          phase: null as WalletOperationPhase | null,
          signsSilently: false,
        },
      },
    );

    act(() => {
      result.current.requestEnableTrading();
    });
    act(() => {
      result.current.explainerProps.onConfirm();
    });
    expect(result.current.explainerProps.canCancel).toBe(false);
    rerender({ phase: "awaitingSignature", signsSilently: true });
    expect(result.current.explainerProps.canCancel).toBe(false);
    rerender({ phase: "submitting", signsSilently: false });
    expect(result.current.explainerProps.canCancel).toBe(false);
    rerender({ phase: "switchingChain", signsSilently: false });
    expect(result.current.explainerProps.canCancel).toBe(true);
    rerender({ phase: "awaitingSignature", signsSilently: false });
    expect(result.current.explainerProps.canCancel).toBe(true);

    act(() => {
      result.current.explainerProps.onCancel();
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(result.current.explainerProps.cancelled).toBe(true);

    rerender({ phase: null, signsSilently: false });
    await act(async () => {
      attempt.resolve(false);
      await attempt.promise;
    });
    await waitFor(() => {
      expect(result.current.explainerProps.isPending).toBe(false);
    });
    expect(result.current.explainerProps.open).toBe(true);
    expect(result.current.explainerProps.cancelled).toBe(true);
    expect(result.current.explainerProps.error).toBeNull();

    act(() => {
      result.current.explainerProps.onConfirm();
    });
    expect(result.current.explainerProps.cancelled).toBe(false);
    await waitFor(() => {
      expect(result.current.explainerProps.isPending).toBe(false);
    });
  });

  it("签名成功后关闭说明窗", async () => {
    const run = vi.fn(async () => true);
    const { result } = renderHook(() =>
      useEnableTradingExplainer(run, vi.fn(), false, ["builderFee"]),
    );

    act(() => {
      result.current.requestEnableTrading();
    });

    act(() => {
      result.current.explainerProps.onConfirm();
    });

    await waitFor(() => {
      expect(result.current.explainerProps.open).toBe(false);
    });
  });
});
