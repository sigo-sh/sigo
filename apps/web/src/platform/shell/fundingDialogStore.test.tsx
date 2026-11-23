// @vitest-environment jsdom
/**
 * 资金入口接线单测：`useOpenDeposit` / `useOpenWithdraw` 必须**经过登录门**，不是裸的 store action。
 *
 * 门本身的行为（未登录开 Connect Wallet / 取消不执行）在 `platform/auth/useLoginGuardedAction.test.tsx` 钉，
 * 这里只证「资金入口确实包了那道门，且门放行后开的是对应那个弹窗」——不重复测门的逻辑。
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const guarded = vi.fn((action: () => void) => action);

vi.mock("@/platform/auth", () => ({
  useLoginGuardedAction: (action: () => void) => guarded(action),
}));

const {
  useCloseFundingDialog,
  useFundingDialogOpen,
  useInternalTransferDirection,
  useOpenDeposit,
  useOpenInternalTransfer,
  useOpenWithdraw,
} = await import("./fundingDialogStore");

afterEach(() => {
  const { result } = renderHook(() => useCloseFundingDialog());
  act(() => result.current());
  vi.clearAllMocks();
});

describe("资金入口", () => {
  it("Deposit 入口经登录门包装，放行后开的是充值弹窗", () => {
    const { result } = renderHook(() => ({
      open: useOpenDeposit(),
      isDepositOpen: useFundingDialogOpen("deposit"),
      isWithdrawOpen: useFundingDialogOpen("withdraw"),
    }));

    expect(guarded).toHaveBeenCalledTimes(1);
    act(() => result.current.open());

    expect(result.current.isDepositOpen).toBe(true);
    expect(result.current.isWithdrawOpen).toBe(false);
  });

  it("Withdraw 入口同样经登录门包装，放行后开的是提现弹窗", () => {
    const { result } = renderHook(() => ({
      open: useOpenWithdraw(),
      isDepositOpen: useFundingDialogOpen("deposit"),
      isWithdrawOpen: useFundingDialogOpen("withdraw"),
    }));

    expect(guarded).toHaveBeenCalledTimes(1);
    act(() => result.current.open());

    expect(result.current.isWithdrawOpen).toBe(true);
    expect(result.current.isDepositOpen).toBe(false);
  });

  it("Perps ⇄ Spot 入口经登录门包装，放行后开的是内部划转弹窗", () => {
    const { result } = renderHook(() => ({
      open: useOpenInternalTransfer(),
      isDepositOpen: useFundingDialogOpen("deposit"),
      isInternalTransferOpen: useFundingDialogOpen("internal-transfer"),
      isWithdrawOpen: useFundingDialogOpen("withdraw"),
    }));

    expect(guarded).toHaveBeenCalledTimes(1);
    act(() => result.current.open());

    expect(result.current.isInternalTransferOpen).toBe(true);
    expect(result.current.isDepositOpen).toBe(false);
    expect(result.current.isWithdrawOpen).toBe(false);
  });

  it("Transfer to Perps 调用带方向预设，弹窗 host 能读到同一预设（SIGLA-1282）", () => {
    const { result } = renderHook(() => ({
      open: useOpenInternalTransfer(),
      direction: useInternalTransferDirection(),
    }));

    expect(result.current.direction).toBeNull();
    act(() => result.current.open("spot-to-perps"));

    expect(result.current.direction).toBe("spot-to-perps");
  });

  it("关闭弹窗会清掉方向预设，下次裸打开不残留上次预设", () => {
    const { result } = renderHook(() => ({
      open: useOpenInternalTransfer(),
      close: useCloseFundingDialog(),
      direction: useInternalTransferDirection(),
    }));

    act(() => result.current.open("spot-to-perps"));
    expect(result.current.direction).toBe("spot-to-perps");

    act(() => result.current.close());
    expect(result.current.direction).toBeNull();
  });

  // SIGLA-1802：Portfolio / 账户区把 openInternalTransfer 直接当 onClick 时，React 会传入
  // MouseEvent；若 store 不拦，表单会把事件对象当 direction，路由行 / 可用额 / 提交三者分叉。
  it("onClick 直接触发时把事件对象当 direction 传入，store 仍记为无预设", () => {
    const { result } = renderHook(() => ({
      open: useOpenInternalTransfer(),
      direction: useInternalTransferDirection(),
      isInternalTransferOpen: useFundingDialogOpen("internal-transfer"),
    }));

    const fakeClickEvent = { type: "click", target: {}, nativeEvent: {} };
    act(() => {
      // 模拟 `onClick={openInternalTransfer}`：运行时第一个实参是事件对象。
      (result.current.open as (arg?: unknown) => void)(fakeClickEvent);
    });

    expect(result.current.isInternalTransferOpen).toBe(true);
    expect(result.current.direction).toBeNull();
  });

  it("非字面量方向（数字 / 空串 / 未知串）一律当无预设，不进 store", () => {
    const { result } = renderHook(() => ({
      open: useOpenInternalTransfer(),
      close: useCloseFundingDialog(),
      direction: useInternalTransferDirection(),
    }));

    for (const bogus of [0, "", "to-perps", { direction: "spot-to-perps" }] as const) {
      act(() => {
        (result.current.open as (arg?: unknown) => void)(bogus);
      });
      expect(result.current.direction).toBeNull();
      act(() => result.current.close());
    }
  });
});
