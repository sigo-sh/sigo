// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  useCloseLoginDialog,
  useCompleteLoginDialog,
  useLoginDialogOpen,
  useOpenLoginDialog,
} from "./loginDialogStore";

function renderDialogStore() {
  return renderHook(() => ({
    close: useCloseLoginDialog(),
    complete: useCompleteLoginDialog(),
    open: useLoginDialogOpen(),
    show: useOpenLoginDialog(),
  }));
}

afterEach(() => {
  const { result } = renderDialogStore();
  act(() => result.current.close());
});

describe("loginDialogStore", () => {
  it("连接成功后关闭弹窗并只执行一次续接动作", () => {
    const onConnected = vi.fn();
    const { result } = renderDialogStore();

    act(() => result.current.show(onConnected));
    expect(result.current.open).toBe(true);

    act(() => result.current.complete());
    expect(result.current.open).toBe(false);
    expect(onConnected).toHaveBeenCalledTimes(1);

    act(() => result.current.complete());
    expect(onConnected).toHaveBeenCalledTimes(1);
  });

  it("用户关闭弹窗时丢弃续接动作", () => {
    const onConnected = vi.fn();
    const { result } = renderDialogStore();

    act(() => result.current.show(onConnected));
    act(() => result.current.close());
    act(() => result.current.complete());

    expect(onConnected).not.toHaveBeenCalled();
  });
});
