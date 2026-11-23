// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { ExchangeClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TradingSigner } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { NetworkConfig, type Address, type Network } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { resolveBorrowIntent } from "../application/borrow/borrowAmount";
import type { LendingOperation } from "../application/lendingWriteReceipt";
import { useLendingRefreshGates } from "./stores/useLendingRefreshGates";
import { useLendingActionMutation } from "./useLendingActionMutation";

const ADDRESS = "0x1111111111111111111111111111111111111111" as Address;
const AGENT = "0x2222222222222222222222222222222222222222" as Address;
const { signerState, online } = vi.hoisted(() => ({
  signerState: { current: undefined as TradingSigner | undefined },
  online: { current: true },
}));
const borrowLend = vi.fn();
const getAccountState = vi.fn(() => Promise.resolve({ positions: [] }));
const getReserves = vi.fn(() => Promise.resolve([]));
const repository = { getAccountState, getReserves };
const refreshSpotBalances = vi.fn(() => Promise.resolve());

vi.mock("@sigla/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/account")>()),
  useTradingSigner: () => signerState.current,
}));
vi.mock("./lendingRuntimeSlot", () => ({
  useLendingRepository: () => repository,
  useLendingIsOnline: () => () => online.current,
}));

// signer.exchange 已由 account registry 装好 nonce / expiry / 重试策略；本 hook 只管用它。
const signer: TradingSigner = {
  accountAddress: ADDRESS,
  agentAddress: AGENT,
  exchange: { borrowLend } as unknown as ExchangeClient,
  dispatchL1: { dispatch: vi.fn() },
  isCurrent: () => true,
};

/** 平台运行时锁定的网络（借款闸按它判）；每例 beforeEach 复位 testnet。 */
let currentNetwork: Network = "testnet";

const exact = { token: 150, asset: "USDC", intent: { kind: "exact" as const, amount: "1" } };

function createView(
  activeSigner: TradingSigner | undefined,
  operation: LendingOperation = "supply",
) {
  signerState.current = activeSigner;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const network = new NetworkConfig(null);
  network.lockNetwork(currentNetwork);
  const platform = createTestPlatformRuntime({ network });
  function QueryWrapper({ children }: { readonly children: ReactNode }) {
    return (
      <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </RuntimeRegistryProvider>
    );
  }
  return renderHook(() => useLendingActionMutation({ operation, refreshSpotBalances }), {
    wrapper: QueryWrapper,
  });
}

describe("useLendingActionMutation", () => {
  beforeEach(() => {
    borrowLend.mockReset();
    getAccountState.mockClear();
    getReserves.mockClear();
    refreshSpotBalances.mockReset();
    refreshSpotBalances.mockResolvedValue(undefined);
    online.current = true;
    currentNetwork = "testnet";
    useLendingRefreshGates.setState({ staleAccounts: {} });
  });

  it("无 TradingSigner 时不可提交且产生零 exchange 请求", () => {
    const { result } = createView(undefined);
    expect(result.current.canSubmit).toBe(false);
    expect(borrowLend).not.toHaveBeenCalled();
  });

  it("受理 ⇒ lending.supplied，并刷新 Lending user/reserves 与 Spot balances", async () => {
    borrowLend.mockResolvedValue({ status: "ok", response: { type: "default" } });
    const { result } = createView(signer);

    const receipt = await act(() => result.current.submit(exact));

    expect(receipt).toMatchObject({ status: "accepted", code: "lending.supplied" });
    await waitFor(() => expect(result.current.lastReceipt).toEqual(receipt));
    expect(getAccountState).toHaveBeenCalledWith(ADDRESS);
    expect(getReserves).toHaveBeenCalledOnce();
    expect(refreshSpotBalances).toHaveBeenCalledOnce();
  });

  it("full 透传 amount:null，pending 重复 Confirm 只提交一次（in-flight 复用）", async () => {
    let release: (() => void) | undefined;
    borrowLend.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: "ok", response: { type: "default" } });
        }),
    );
    const { result } = createView(signer);
    const full = { token: 0, asset: "USDC", intent: { kind: "full" as const } };

    let first: Promise<unknown> | undefined;
    let second: Promise<unknown> | undefined;
    act(() => {
      first = result.current.submit(full);
      second = result.current.submit(full);
    });

    expect(first).toBe(second);
    await waitFor(() => expect(borrowLend).toHaveBeenCalledOnce());
    expect(borrowLend).toHaveBeenCalledWith({ operation: "supply", token: 0, amount: null });
    await act(async () => release?.());
  });

  it("离线 ⇒ submission.offline，零 exchange 请求", async () => {
    online.current = false;
    const { result } = createView(signer);
    const receipt = await act(() => result.current.submit(exact));
    expect(receipt).toMatchObject({ status: "notSent", code: "submission.offline" });
    expect(borrowLend).not.toHaveBeenCalled();
  });

  it("结果不明 ⇒ 回读权威状态、锁提交；编辑不解锁，release（关面重开）才解", async () => {
    borrowLend.mockRejectedValue(new Error("Failed to fetch"));
    const { result } = createView(signer);

    const receipt = await act(() => result.current.submit(exact));

    expect(receipt).toMatchObject({ status: "unknown", code: "lending.unconfirmed" });
    expect(borrowLend).toHaveBeenCalledOnce();
    expect(refreshSpotBalances).toHaveBeenCalledOnce();
    await waitFor(() => expect(result.current.awaitingConfirmation).toBe(true));

    act(() => result.current.reset());
    expect(result.current.awaitingConfirmation).toBe(true);
    expect(result.current.lastReceipt).toEqual(receipt);

    act(() => result.current.release());
    await waitFor(() => expect(result.current.awaitingConfirmation).toBe(false));
    expect(result.current.lastReceipt).toBeUndefined();
  });

  it("受理但回读失败 ⇒ lending.refreshFailed 并挡住新提交，显式 retryRefresh 成功后才放开", async () => {
    borrowLend.mockResolvedValue({ status: "ok", response: { type: "default" } });
    refreshSpotBalances.mockRejectedValueOnce(new Error("Balance refresh failed"));
    const { result } = createView(signer);

    const receipt = await act(() => result.current.submit(exact));
    expect(receipt).toMatchObject({
      status: "accepted",
      tone: "warning",
      code: "lending.refreshFailed",
    });
    await waitFor(() => expect(result.current.refreshBlocked).toBe(true));
    expect(result.current.canSubmit).toBe(false);
    act(() => {
      result.current.reset();
      result.current.release();
    });
    expect(result.current.refreshBlocked).toBe(true);

    await act(() => result.current.retryRefresh());
    await waitFor(() => expect(result.current.lastReceipt).toBeUndefined());
    expect(result.current.canSubmit).toBe(true);
    expect(borrowLend).toHaveBeenCalledOnce();
  });

  it("回读挡板比弹窗会话长寿：关面卸载后重开、换别的动作仍挡住，回读成功才放开", async () => {
    borrowLend.mockResolvedValue({ status: "ok", response: { type: "default" } });
    refreshSpotBalances.mockRejectedValueOnce(new Error("Balance refresh failed"));
    const supply = createView(signer, "supply");
    await act(() => supply.result.current.submit(exact));
    // 受理即关窗：会话卸载。
    supply.unmount();

    const withdraw = createView(signer, "withdraw");
    expect(withdraw.result.current.refreshBlocked).toBe(true);
    expect(withdraw.result.current.canSubmit).toBe(false);

    await act(() => withdraw.result.current.retryRefresh());
    await waitFor(() => expect(withdraw.result.current.refreshBlocked).toBe(false));
    expect(withdraw.result.current.canSubmit).toBe(true);
  });

  it("mainnet 借款闸关闭 ⇒ Borrow 不可提交，也不触达 SDK；其余动作不受影响", () => {
    currentNetwork = "mainnet";
    expect(createView(signer, "borrow").result.current.canSubmit).toBe(false);
    expect(createView(signer, "supply").result.current.canSubmit).toBe(true);
    expect(borrowLend).not.toHaveBeenCalled();
  });

  it("🔴 Borrow MAX 发界面展示的显式量化额度，/exchange payload 的 amount 不是 null（SIGLA-1398 包 I）", async () => {
    borrowLend.mockResolvedValue({ status: "ok", response: { type: "default" } });
    const { result } = createView(signer, "borrow");
    const resolved = resolveBorrowIntent({
      kind: "partial",
      input: "37.40709943",
      maxBorrow: new BigNumber("37.40709943"),
    });
    if (!resolved.valid) throw new Error("intent should be valid");

    await act(() => result.current.submit({ token: 0, asset: "USDC", intent: resolved.intent }));

    expect(borrowLend).toHaveBeenCalledWith({
      operation: "borrow",
      token: 0,
      amount: "37.40709943",
    });
  });
});
