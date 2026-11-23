// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HOLD_TO_CLOSE_ALL_MS, useHoldToConfirm } from "./useHoldToConfirm";

describe("useHoldToConfirm（SIGLA-1027）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("按满时长恰好提交一次，进度随真实流逝时间推进到 1", () => {
    const onConfirm = vi.fn();
    const { result } = renderHook(() => useHoldToConfirm({ onConfirm }));

    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS / 2));
    expect(result.current.progress).toBeGreaterThan(0.4);
    expect(result.current.progress).toBeLessThan(0.6);
    expect(onConfirm).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS / 2));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(result.current.progress).toBe(1);
  });

  it("满时长后继续按住不重复提交；重复 start（键盘 auto-repeat）不重启计时", () => {
    const onConfirm = vi.fn();
    const { result } = renderHook(() => useHoldToConfirm({ onConfirm }));

    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS * 3));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("未满即松手不提交，进度归零；再按从零重新计时", () => {
    const onConfirm = vi.fn();
    const { result } = renderHook(() => useHoldToConfirm({ onConfirm }));

    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS - 100));
    act(() => result.current.cancel());
    expect(result.current.progress).toBe(0);
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
    expect(onConfirm).not.toHaveBeenCalled();

    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS - 100));
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(100));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("满时长提交后松手进度归零，可再次长按提交", () => {
    const onConfirm = vi.fn();
    const { result } = renderHook(() => useHoldToConfirm({ onConfirm }));

    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
    act(() => result.current.cancel());
    expect(result.current.progress).toBe(0);

    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it("disabled 时 start 无效；按住途中变 disabled → 复位且不提交", () => {
    const onConfirm = vi.fn();
    const { result, rerender } = renderHook(
      ({ disabled }) => useHoldToConfirm({ onConfirm, disabled }),
      { initialProps: { disabled: true } },
    );

    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(result.current.progress).toBe(0);

    rerender({ disabled: false });
    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS / 2));
    rerender({ disabled: true });
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(result.current.progress).toBe(0);
  });

  it("提交后进 pending（disabled）收不到松手：进度归零，pending 结束后可重新长按", () => {
    const onConfirm = vi.fn();
    const { result, rerender } = renderHook(
      ({ disabled }) => useHoldToConfirm({ onConfirm, disabled }),
      { initialProps: { disabled: false } },
    );

    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    rerender({ disabled: true });
    expect(result.current.progress).toBe(0);
    rerender({ disabled: false });
    expect(result.current.progress).toBe(0);

    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS));
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it("卸载时清掉计时，不再提交", () => {
    const onConfirm = vi.fn();
    const { result, unmount } = renderHook(() => useHoldToConfirm({ onConfirm }));

    act(() => result.current.start());
    unmount();
    vi.advanceTimersByTime(HOLD_TO_CLOSE_ALL_MS * 2);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
