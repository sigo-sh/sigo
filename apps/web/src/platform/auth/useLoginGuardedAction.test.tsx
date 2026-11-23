// @vitest-environment jsdom
/**
 * `useLoginGuardedAction()` 单测——登录门的行为真相源。
 *
 * 钉三条：未登录 → 打开 登录弹窗 且**不执行**动作；取消 → 仍不执行；登录成功 → 执行。
 * 已登录（含未 Ready 的中间态）直接执行，不打扰用户。
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SessionState } from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import { useLoginGuardedAction } from "./useLoginGuardedAction";

const auth: { state: SessionState } = {
  state: { kind: "SignedOut" },
};
const openLoginDialog = vi.fn<(onConnected?: () => void) => void>();

vi.mock("./useHyperliquidAuth", () => ({
  useHyperliquidAuth: () => auth,
}));
vi.mock("./loginDialogStore", () => ({
  useOpenLoginDialog: () => openLoginDialog,
}));

const MASTER = asAddress("0x1111111111111111111111111111111111111111");

afterEach(() => {
  auth.state = { kind: "SignedOut" };
  vi.clearAllMocks();
});

describe("useLoginGuardedAction", () => {
  it("未登录：先开 登录弹窗，登录成功才执行动作", () => {
    const action = vi.fn();
    const { result } = renderHook(() => useLoginGuardedAction(action));

    act(() => result.current());

    expect(openLoginDialog).toHaveBeenCalledTimes(1);
    expect(action).not.toHaveBeenCalled();

    act(() => openLoginDialog.mock.calls[0]?.[0]?.());
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("未登录且用户取消登录：动作不执行", () => {
    const action = vi.fn();
    const { result } = renderHook(() => useLoginGuardedAction(action));

    act(() => result.current());

    expect(openLoginDialog).toHaveBeenCalledTimes(1);
    expect(action).not.toHaveBeenCalled();
  });

  it("已登录（哪怕还没 Ready）：直接执行，不开登录弹窗", () => {
    auth.state = { kind: "Resolving", masterAddress: MASTER };
    const action = vi.fn();
    const { result } = renderHook(() => useLoginGuardedAction(action));

    act(() => result.current());

    expect(openLoginDialog).not.toHaveBeenCalled();
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("设备会话加载中：仍开登录弹窗，不误放行受保护动作", () => {
    auth.state = { kind: "Initializing" };
    const action = vi.fn();
    const { result } = renderHook(() => useLoginGuardedAction(action));

    act(() => result.current());

    expect(openLoginDialog).toHaveBeenCalledTimes(1);
    expect(action).not.toHaveBeenCalled();
  });

  it("带参数调用：登录成功后补执行带上调用时的参数（SIGLA-1282）", () => {
    const action = vi.fn<(direction?: string) => void>();
    const { result } = renderHook(() => useLoginGuardedAction(action));

    act(() => result.current("spot-to-perps"));

    expect(action).not.toHaveBeenCalled();
    act(() => openLoginDialog.mock.calls[0]?.[0]?.());
    expect(action).toHaveBeenCalledWith("spot-to-perps");
  });
});
