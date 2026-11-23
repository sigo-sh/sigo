// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { NetworkConfig } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { CoreEvmTransferAsset } from "../../domain/CoreEvmTransferAsset";
import { WithdrawWriteError } from "../../domain/withdraw/WithdrawError";
import {
  coreEvmTransferFlowKey,
  coreEvmTransferFlowStore,
} from "../stores/coreEvmTransferFlowStore";
import { bindModuleMockedFundsRuntime } from "../testing/bindModuleMockedFundsRuntime";
import { useCoreEvmTransfer } from "./useCoreEvmTransfer";

const mocks = vi.hoisted(() => ({
  executeCoreToEvm: vi.fn(),
  readHyperEvmWithdrawalGateFor: vi.fn(),
  simulateLinkedTransferOn: vi.fn(),
  readHyperEvmBalances: vi.fn(),
  refreshCoreBalances: vi.fn().mockResolvedValue(undefined),
}));

const masterWallet: SessionWallet = {
  address: "0x1111111111111111111111111111111111111111",
  custody: "phone",
  label: "Master",
  getEthereumProvider: vi.fn(),
  switchChain: vi.fn(),
};

vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useAccountContext: () => ({ masterWallet, nextMasterNonce: () => 1 }),
}));

vi.mock("../../infrastructure/FundsExchangeClient", () => ({
  createFundsExchange: () => ({ sendAsset: vi.fn() }),
}));

vi.mock("../../infrastructure/CoreEvmTransferExecutor", async (importActual) => ({
  ...(await importActual<typeof import("../../infrastructure/CoreEvmTransferExecutor")>()),
  executeCoreToEvm: mocks.executeCoreToEvm,
}));

vi.mock("../../infrastructure/HyperEvmReader", () => ({
  createHyperEvmReader: () => ({}),
  readHyperEvmBalances: mocks.readHyperEvmBalances,
  quoteCoreToEvmGas: () =>
    Promise.resolve({ gasLimit: 200_000n, gasPriceWei: 1n, costHype: new BigNumber("0.01") }),
  quoteEvmToCoreGas: vi.fn(),
  waitForHyperEvmReceipt: vi.fn(),
}));

vi.mock("../../infrastructure/withdraw/HyperEvmWithdrawalGateReader", () => ({
  readHyperEvmWithdrawalGateFor: mocks.readHyperEvmWithdrawalGateFor,
}));

vi.mock("../../infrastructure/core-evm-transfer/linkedTransferSimulation", () => ({
  simulateLinkedTransferOn: mocks.simulateLinkedTransferOn,
}));

const asset: CoreEvmTransferAsset = {
  name: "PURR",
  displayName: "PURR",
  tokenIndex: 1,
  tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
  hyperliquidToken: "PURR:0xc4bf3f870c0e9465323c0b6ed28096c2",
  systemAddress: "0x2000000000000000000000000000000000000001",
  kind: "erc20",
  evmContractAddress: "0x2222222222222222222222222222222222222222",
  coreDepositWalletAddress: null,
  coreWeiDecimals: 5,
  evmWeiDecimals: 18,
  extraWeiDecimals: 13,
  transferableDecimals: 5,
};

const usdc: CoreEvmTransferAsset = {
  ...asset,
  name: "USDC",
  tokenIndex: 0,
  kind: "coreDepositWallet",
  coreDepositWalletAddress: "0x3333333333333333333333333333333333333333",
  coreWeiDecimals: 8,
  evmWeiDecimals: 6,
  extraWeiDecimals: -2,
  transferableDecimals: 6,
};

// 测试自持的 NetworkConfig（经 platform runtime 注入），不碰模块级单例。
const network = new NetworkConfig(null);
const platform = createTestPlatformRuntime({ network });
const hype: CoreEvmTransferAsset = {
  ...asset,
  name: "HYPE",
  tokenIndex: 1105,
  systemAddress: "0x2222222222222222222222222222222222222222",
  kind: "native",
  evmContractAddress: null,
  coreWeiDecimals: 8,
  evmWeiDecimals: 18,
  extraWeiDecimals: 10,
  transferableDecimals: 8,
};
const flowKey = () => coreEvmTransferFlowKey("testnet", masterWallet.address);
const storedFlow = () => coreEvmTransferFlowStore.getState().flows[flowKey()];

beforeEach(() => {
  network.switchNetwork("testnet");
  coreEvmTransferFlowStore.setState({ flows: {}, claimedArrivals: {} });
  mocks.readHyperEvmBalances.mockResolvedValue({
    token: new BigNumber("2"),
    hype: new BigNumber("1"),
  });
  mocks.simulateLinkedTransferOn.mockResolvedValue("clear");
  mocks.executeCoreToEvm.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
});

function renderTransfer(target: CoreEvmTransferAsset = asset) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: PropsWithChildren) =>
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        RuntimeRegistryProvider,
        {
          create: () => [
            bindRuntime(platformRuntimeSlot, platform),
            bindModuleMockedFundsRuntime(),
          ],
        },
        children,
      ),
    );
  return renderHook(
    () =>
      useCoreEvmTransfer({
        asset: target,
        coreBalance: new BigNumber("5"),
        coreHypeBalance: new BigNumber("5"),
        refreshCoreBalances: mocks.refreshCoreBalances,
      }),
    { wrapper },
  );
}

async function ready(result: ReturnType<typeof renderTransfer>["result"]) {
  await waitFor(() => expect(result.current.gasQuote).toBeDefined());
  await waitFor(() => expect(result.current.isBalancesLoading).toBe(false));
}

const systemTxArrival = { txHash: "0x7bc2", time: Date.now(), claimKey: "0x7bc2" };

describe("useCoreEvmTransfer", () => {
  it("hands a submitted Spot→EVM transfer to the flow and resolves when it arrives", async () => {
    let release: (() => void) | undefined;
    mocks.executeCoreToEvm.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const { result } = renderTransfer();
    await ready(result);

    const first = result.current.submit("coreToEvm", "1");
    await waitFor(() => expect(mocks.executeCoreToEvm).toHaveBeenCalledOnce());
    // 签名中：Flow 已在（内存），第二次提交被挡。
    await waitFor(() => expect(result.current.flow?.phase).toBe("signing"));
    await expect(result.current.submit("coreToEvm", "1")).resolves.toEqual({
      status: "failed",
      reason: "duplicateSubmission",
    });

    // 签名（确认页 + 生物识别）拖了一段时间才发出：到账扫描锚点必须是发出时刻，不是开 Flow 时刻。
    await new Promise((resolve) => setTimeout(resolve, 30));
    const sentAfter = Date.now();
    await act(async () => release?.());
    await waitFor(() => expect(result.current.flow?.phase).toBe("processing"));
    expect(storedFlow()).toMatchObject({ stage: "processing" });
    const anchored = storedFlow();
    expect(anchored?.stage === "processing" && anchored.submittedAt >= sentAfter).toBe(true);
    expect(storedFlow()).toMatchObject({
      stage: "processing",
      direction: "coreToEvm",
      amount: "1",
      asset: { systemAddress: asset.systemAddress, linkedContract: asset.evmContractAddress },
    });

    act(() =>
      coreEvmTransferFlowStore
        .getState()
        .dispatch(flowKey(), { type: "arrived", arrival: systemTxArrival }),
    );
    await expect(first).resolves.toEqual({ status: "arrived" });
    expect(mocks.refreshCoreBalances).toHaveBeenCalledOnce();
    expect(result.current.flow?.phase).toBe("arrived");

    act(() => result.current.finish());
    expect(result.current.flow).toBeNull();
  });

  it("refuses a second transfer while the account already has one in flight", async () => {
    const { result } = renderTransfer();
    await ready(result);
    void result.current.submit("coreToEvm", "1");
    await waitFor(() => expect(storedFlow()?.stage).toBe("processing"));

    await expect(result.current.submit("coreToEvm", "1")).resolves.toEqual({
      status: "failed",
      reason: "duplicateSubmission",
    });
    expect(mocks.executeCoreToEvm).toHaveBeenCalledOnce();
  });

  it("🔴 kill switch 关闭 ⇒ 签名前失败，executeCoreToEvm 未被调用（SIGLA-1398 包 B）", async () => {
    const { result } = renderTransfer();
    await ready(result);
    const killSwitch = vi.spyOn(network, "isCoreEvmTransferEnabled").mockReturnValue(false);

    const outcome = await result.current.submit("coreToEvm", "1");

    killSwitch.mockRestore();
    expect(outcome).toMatchObject({ status: "failed", reason: "submissionFailed" });
    expect(mocks.executeCoreToEvm).not.toHaveBeenCalled();
    expect(storedFlow()).toBeUndefined();
  });

  it("drops the flow and reports a failure when HL rejects the action", async () => {
    mocks.executeCoreToEvm.mockRejectedValue(new WithdrawWriteError("rejected", "nope"));
    const { result } = renderTransfer();
    await ready(result);

    await expect(result.current.submit("coreToEvm", "1")).resolves.toMatchObject({
      status: "failed",
      reason: "submissionFailed",
    });
    expect(storedFlow()).toBeUndefined();
    await waitFor(() =>
      expect(result.current.submitFailure).toMatchObject({ reason: "submissionFailed" }),
    );
    act(() => result.current.reset());
    expect(result.current.submitFailure).toBeNull();
  });

  describe("Spot→EVM 提交前闸", () => {
    it("USDC：闸关着时不发 sendAsset，结果带原因；按当前网络与 master 地址读闸", async () => {
      mocks.readHyperEvmWithdrawalGateFor.mockResolvedValue({
        coreDepositWalletPaused: false,
        usdcPaused: false,
        recipientBlacklisted: true,
      });
      const { result } = renderTransfer(usdc);
      await ready(result);

      const submitted = await result.current.submit("coreToEvm", "1");

      expect(submitted).toEqual({
        status: "failed",
        reason: "gateBlocked",
        block: "recipientBlacklisted",
      });
      expect(mocks.executeCoreToEvm).not.toHaveBeenCalled();
      expect(mocks.readHyperEvmWithdrawalGateFor).toHaveBeenCalledWith(
        network,
        masterWallet.address,
      );
      expect(storedFlow()).toBeUndefined();
      await waitFor(() => expect(result.current.submitFailure).toEqual(submitted));
    });

    it("USDC：读不到闸时 fail closed，原因为 unreadable", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const error = new Error("RPC unavailable");
      mocks.readHyperEvmWithdrawalGateFor.mockRejectedValue(error);
      const { result } = renderTransfer(usdc);
      await ready(result);

      await expect(result.current.submit("coreToEvm", "1")).resolves.toEqual({
        status: "failed",
        reason: "gateBlocked",
        block: "unreadable",
        error,
      });
      expect(mocks.executeCoreToEvm).not.toHaveBeenCalled();
    });

    it("ERC-20：模拟到账调用会 revert 就不让签", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      mocks.simulateLinkedTransferOn.mockResolvedValue("reverts");
      const { result } = renderTransfer(asset);
      await ready(result);

      await expect(result.current.submit("coreToEvm", "1")).resolves.toEqual({
        status: "failed",
        reason: "gateBlocked",
        block: "linkedTransferReverts",
      });
      expect(mocks.simulateLinkedTransferOn).toHaveBeenCalledWith(
        network.getHyperEvmRpcUrl(),
        expect.objectContaining({ systemAddress: asset.systemAddress }),
        masterWallet.address,
        10n ** 18n,
      );
      expect(mocks.executeCoreToEvm).not.toHaveBeenCalled();
      expect(mocks.readHyperEvmWithdrawalGateFor).not.toHaveBeenCalled();
    });

    it("HYPE native：不读闸、不模拟", async () => {
      const { result } = renderTransfer(hype);
      await ready(result);
      void result.current.submit("coreToEvm", "0.01");
      await waitFor(() => expect(storedFlow()?.stage).toBe("processing"));

      expect(mocks.readHyperEvmWithdrawalGateFor).not.toHaveBeenCalled();
      expect(mocks.simulateLinkedTransferOn).not.toHaveBeenCalled();
      expect(mocks.executeCoreToEvm).toHaveBeenCalledOnce();
    });
  });
});
