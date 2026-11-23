// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { NetworkConfig } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { WithdrawWriteError } from "../../domain/withdraw/WithdrawError";
import { withdrawalFlowStore } from "../stores/withdrawalFlowStore";
import { bindModuleMockedFundsRuntime } from "../testing/bindModuleMockedFundsRuntime";
import { useInternalTransfer, type InternalTransferVars } from "./useInternalTransfer";
import { useWithdraw } from "./withdrawal-flow/useWithdraw";

const mocks = vi.hoisted(() => ({
  account: { masterWallet: null as SessionWallet | null, nextMasterNonce: () => 42 },
  exchange: {},
  createFundsExchange: vi.fn(),
  executeWithdraw: vi.fn(),
  executeInternalTransfer: vi.fn(),
}));

vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useAccountContext: () => mocks.account,
}));
vi.mock("../../infrastructure/FundsExchangeClient", () => ({
  createFundsExchange: mocks.createFundsExchange,
  nextFundsNonce: () => 7,
}));
vi.mock("../../infrastructure/withdraw/WithdrawExecutor", () => ({
  executeWithdraw: mocks.executeWithdraw,
}));
vi.mock("../../infrastructure/InternalTransferExecutor", () => ({
  executeInternalTransfer: mocks.executeInternalTransfer,
}));

const masterWallet: SessionWallet = {
  address: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd",
  custody: "phone",
  label: "Master",
  getEthereumProvider: vi.fn(),
  switchChain: vi.fn(),
};

// 未锁网的 NetworkConfig：沿用原单例的缺省网络（mainnet），断言依赖它。
const platform = createTestPlatformRuntime({ network: new NetworkConfig(null) });

function wrapper({ children }: PropsWithChildren) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return createElement(
    QueryClientProvider,
    { client: queryClient },
    createElement(
      RuntimeRegistryProvider,
      {
        create: () => [bindRuntime(platformRuntimeSlot, platform), bindModuleMockedFundsRuntime()],
      },
      children,
    ),
  );
}

afterEach(() => {
  mocks.account.masterWallet = null;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

/**
 * withdraw / internal transfer 都**不**接会话 `nextMasterNonce`——提现走 `withdrawNonceTracker`（底层
 * 仍是 funds 私有源 `nextFundsNonce`），划转直接回落私有源。改接会话源属签名链路行为变更（需授权），
 * 这几条断言把现状钉住，防止被静默「顺手统一」。
 */
describe("funds master 写 hook", () => {
  it("useWithdraw：master 钱包取自 Account Supplier，nonce 走 funds 私有源（经 tracker）", async () => {
    mocks.account.masterWallet = masterWallet;
    mocks.createFundsExchange.mockImplementation(
      (_network: unknown, _wallet: unknown, nonceManager: () => number) => ({ nonceManager }),
    );
    // 像真执行器一样：先发布 withdraw 进度，再由 SDK 取一次 nonce。
    mocks.executeWithdraw.mockImplementation(
      ({
        exchange,
        onProgress,
      }: {
        exchange: { nonceManager: () => number };
        onProgress: (progress: unknown) => void;
      }) => {
        onProgress({ phase: "withdraw", step: 1, total: 1 });
        exchange.nonceManager();
        return Promise.resolve({ amountUsdc: "5" });
      },
    );
    const afterWrite = vi.fn();
    const { result } = renderHook(() => useWithdraw({ afterWrite }), { wrapper });

    const submission = await act(() =>
      result.current.mutateAsync({
        amountUsdc: "5",
        destination: masterWallet.address,
        balances: { perpWithdrawable: "10", maxWithdrawableUsdc: "10" },
        isUnified: false,
      }),
    );

    expect(mocks.createFundsExchange).toHaveBeenCalledWith(
      platform.network,
      masterWallet,
      expect.any(Function),
    );
    expect(mocks.createFundsExchange.mock.calls[0]?.[2]).not.toBe(mocks.account.nextMasterNonce);
    expect(submission.signedNonce).toBe(7);
    expect(mocks.executeWithdraw).toHaveBeenCalledWith(
      expect.objectContaining({
        destination: masterWallet.address.toLowerCase(),
        amountUsdc: "5",
      }),
    );
    expect(afterWrite).toHaveBeenCalledTimes(1);
  });

  it("useWithdraw：失败也调写后回读（第一腿已落地时不回读，重试会重复 spot→perp 划转）", async () => {
    mocks.account.masterWallet = masterWallet;
    mocks.createFundsExchange.mockReturnValue(mocks.exchange);
    mocks.executeWithdraw.mockRejectedValue(new Error("second leg failed"));
    const afterWrite = vi.fn();
    const { result } = renderHook(() => useWithdraw({ afterWrite }), { wrapper });

    await expect(
      act(() =>
        result.current.mutateAsync({
          amountUsdc: "5",
          destination: masterWallet.address,
          balances: { perpWithdrawable: "1", maxWithdrawableUsdc: "10" },
          isUnified: false,
        }),
      ),
    ).rejects.toThrow("second leg failed");
    expect(afterWrite).toHaveBeenCalledTimes(1);
  });

  // SIGLA-2100：本地钱包批签在签名前已记下提现 nonce；签名前失败（取消）被执行器标 preDispatch 后，
  // Flow 只收 `abandoned` 回表单，不得收 `unconfirmed` 进 confirming（「connection dropped」误报）。
  // 对照组：同样已记 nonce、结果未知（ambiguous）时仍进 confirming——fail closed 不变。
  it.each([
    {
      kind: "preDispatch" as const,
      expectUnconfirmed: false,
    },
    {
      kind: "ambiguous" as const,
      expectUnconfirmed: true,
    },
  ])(
    "useWithdraw：批签已记提现 nonce 后 $kind 失败 ⇒ unconfirmed=$expectUnconfirmed",
    async ({ kind, expectUnconfirmed }) => {
      mocks.account.masterWallet = {
        ...masterWallet,
        nativeConfirmation: { signTypedDataBatch: vi.fn() },
      } as unknown as SessionWallet;
      mocks.createFundsExchange.mockReturnValue(mocks.exchange);
      // 像真批签路径一样：先发布两步进度并取 nonce（签名之前），然后失败。
      mocks.executeWithdraw.mockImplementation(
        ({
          nativeBatch,
          onProgress,
        }: {
          nativeBatch: { nextNonce: () => number };
          onProgress: (progress: unknown) => void;
        }) => {
          onProgress({ phase: "transfer", step: 1, total: 2 });
          nativeBatch.nextNonce();
          onProgress({ phase: "withdraw", step: 2, total: 2 });
          nativeBatch.nextNonce();
          return Promise.reject(
            new WithdrawWriteError(kind, "native batch failed", {
              cause: Object.assign(new Error("User rejected the request."), { code: 4001 }),
            }),
          );
        },
      );
      const dispatch = vi.spyOn(withdrawalFlowStore.getState(), "dispatch");
      const { result } = renderHook(() => useWithdraw({ afterWrite: vi.fn() }), { wrapper });

      await expect(
        act(() =>
          result.current.mutateAsync({
            amountUsdc: "120",
            destination: masterWallet.address,
            balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "150" },
            isUnified: false,
          }),
        ),
      ).rejects.toBeInstanceOf(WithdrawWriteError);

      const eventTypes = dispatch.mock.calls.map(([, event]) => event.type);
      expect(eventTypes.includes("unconfirmed")).toBe(expectUnconfirmed);
      expect(eventTypes).toContain("abandoned");
    },
  );

  it("useInternalTransfer：master 钱包取自 Account Supplier，nonce 走 funds 私有源", async () => {
    mocks.account.masterWallet = masterWallet;
    mocks.createFundsExchange.mockReturnValue(mocks.exchange);
    const { result } = renderHook(() => useInternalTransfer(), { wrapper });
    const vars: InternalTransferVars = {
      direction: "spot-to-perps",
      amountUsdc: "1",
      balances: { spotAvailableUsdc: "2", perpsWithdrawableUsdc: "0" },
    };

    await act(() => result.current.mutateAsync(vars));

    expect(mocks.createFundsExchange).toHaveBeenCalledWith(platform.network, masterWallet);
    expect(mocks.executeInternalTransfer).toHaveBeenCalledWith({
      exchange: mocks.exchange,
      ...vars,
    });
  });

  it("master 钱包缺席时两者都拒绝提交", async () => {
    const withdraw = renderHook(() => useWithdraw({ afterWrite: vi.fn() }), { wrapper }).result;
    const transfer = renderHook(() => useInternalTransfer(), { wrapper }).result;

    await expect(act(() => withdraw.current.mutateAsync({} as never))).rejects.toThrow(
      "master wallet not ready",
    );
    await expect(act(() => transfer.current.mutateAsync({} as never))).rejects.toThrow(
      "master wallet not ready",
    );
    expect(mocks.createFundsExchange).not.toHaveBeenCalled();
  });
});
