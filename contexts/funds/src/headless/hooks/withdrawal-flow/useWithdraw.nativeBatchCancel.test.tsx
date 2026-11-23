// @vitest-environment jsdom
/**
 * SIGLA-2100 端到端回归：本地钱包分离账户补足批签，原生签名窗取消。
 *
 * 不 mock 执行器 / SDK：真 `useWithdraw` → 真 `executeWithdraw`（批签路径）→ 真 HL SDK 捕获 typed data →
 * `nativeConfirmation.signTypedDataBatch` 按金库失败契约抛 viem `UserRejectedRequestError`（4001）。
 * 断言 Withdrawal Flow 只收 `abandoned`（回表单），不收 `unconfirmed`（不进 confirming /「connection dropped」）。
 * `fundsMasterWrites.test.tsx` 那组 mock 了执行器，钉的是 hook 对落地口径的分叉；本文件钉的是整条真实链路。
 */
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { UserRejectedRequestError } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { classifyWalletError } from "@sigla/account/server";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import {
  withdrawSubmissionDisposition,
  WithdrawWriteError,
} from "../../../domain/withdraw/WithdrawError";
import { withdrawalFlowStore } from "../../stores/withdrawalFlowStore";
import { bindModuleMockedFundsRuntime } from "../../testing/bindModuleMockedFundsRuntime";
import { useWithdraw } from "./useWithdraw";

const mocks = vi.hoisted(() => ({ account: { masterWallet: null as SessionWallet | null } }));
vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useAccountContext: () => mocks.account,
}));

const MASTER = "0x5bbeffc3ef5ec5d8ecef48c0ca333b2671ccbc95";
const DESTINATION = "0x1111111111111111111111111111111111111111";

function wrapper({ children }: PropsWithChildren) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return createElement(
    QueryClientProvider,
    { client: queryClient },
    createElement(
      RuntimeRegistryProvider,
      {
        create: () => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindModuleMockedFundsRuntime(),
        ],
      },
      children,
    ),
  );
}

afterEach(() => {
  mocks.account.masterWallet = null;
  vi.restoreAllMocks();
});

describe("useWithdraw — 本地钱包补足批签取消（真执行器 + 真 SDK）", () => {
  it("签名窗取消 ⇒ preDispatch，Flow 只收 abandoned、不进 confirming，且没有任何广播", async () => {
    const signTypedDataBatch = vi.fn(async () => {
      throw new UserRejectedRequestError(new Error("user canceled signing"));
    });
    // 逐签面不该被碰：批签路径签名前没有任何 provider 调用，广播前更没有 wire 调用。
    const getEthereumProvider = vi.fn();
    mocks.account.masterWallet = {
      address: MASTER,
      custody: "local",
      label: "Account 1",
      nativeConfirmation: { signTypedDataBatch },
      getEthereumProvider,
      switchChain: vi.fn(),
    } as unknown as SessionWallet;
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const dispatch = vi.spyOn(withdrawalFlowStore.getState(), "dispatch");
    const { result } = renderHook(() => useWithdraw({ afterWrite: vi.fn() }), { wrapper });

    let failure: unknown;
    await act(async () => {
      try {
        await result.current.mutateAsync({
          amountUsdc: "5",
          destination: DESTINATION,
          balances: { perpWithdrawable: "0", maxWithdrawableUsdc: "20" },
          isUnified: false,
        });
      } catch (error) {
        failure = error;
      }
    });

    // 补足批 = [UsdClassTransfer, Withdraw]，一面签。
    expect(signTypedDataBatch).toHaveBeenCalledOnce();
    expect(failure).toBeInstanceOf(WithdrawWriteError);
    expect((failure as WithdrawWriteError).kind).toBe("preDispatch");
    expect(withdrawSubmissionDisposition(failure)).toBe("notSubmitted");
    expect(classifyWalletError(failure)).toBe("userRejected");
    const events = dispatch.mock.calls.map(([, event]) => event.type);
    expect(events).not.toContain("unconfirmed");
    expect(events).toContain("abandoned");
    expect(Object.values(withdrawalFlowStore.getState().flows)).toEqual([]);
    expect(getEthereumProvider).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
