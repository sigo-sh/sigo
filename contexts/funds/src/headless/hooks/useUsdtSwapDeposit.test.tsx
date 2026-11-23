// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { NetworkConfig } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { UsdtSwapQuote } from "../../domain/usdt-swap/UsdtSwapQuote";
import { depositFlowKey, depositFlowStore } from "../stores/depositFlowStore";
import { bindModuleMockedFundsRuntime } from "../testing/bindModuleMockedFundsRuntime";
import { useUsdtSwapDeposit, type UseUsdtSwapDepositOptions } from "./useUsdtSwapDeposit";

const SPENDER = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
const DEPOSIT_TX = `0x${"d".repeat(64)}`;

const mocks = vi.hoisted(() => ({
  readUsdtSwapQuote: vi.fn(),
  executeDeposit: vi.fn(),
  chain: {
    readUsdtBalance: vi.fn(),
    readUsdcBalance: vi.fn(),
    readAllowance: vi.fn(),
    sendApprove: vi.fn(),
    sendSwap: vi.fn(),
    waitForReceipt: vi.fn(),
  },
}));

vi.mock("../../infrastructure/usdt-swap/LifiQuoteReader", async (importActual) => ({
  ...(await importActual<typeof import("../../infrastructure/usdt-swap/LifiQuoteReader")>()),
  readUsdtSwapQuote: mocks.readUsdtSwapQuote,
}));
vi.mock("../../infrastructure/usdt-swap/UsdtSwapChain", () => ({
  createUsdtSwapChain: () => mocks.chain,
}));
vi.mock("../../infrastructure/deposit/DepositExecutor", () => ({
  executeDeposit: mocks.executeDeposit,
}));
// HL usdcRouting 读失败即 Legacy 兜底；这里直接给占位（mainnet CCTP 安全门关 ⇒ Legacy）。
vi.mock("./useUsdcRouting", async () => {
  const { defaultUsdcRouting } = await import("../../domain/usdcRouting");
  const { usePlatformRuntime } = await import("@sigla/runtime-registry");
  return {
    useUsdcRouting: () => ({ data: defaultUsdcRouting(usePlatformRuntime().network) }),
  };
});

const wallet: SessionWallet = {
  address: "0x1111111111111111111111111111111111111111",
  custody: "phone",
  label: "MetaMask",
  getEthereumProvider: vi.fn(),
  switchChain: vi.fn(),
};

function quoteFor(units: bigint, toAmountMinUsdc = "9.92"): UsdtSwapQuote {
  return {
    fromAmountUnits: units,
    toAmountUsdc: "9.97",
    toAmountMinUsdc,
    slippage: "0.005",
    approvalAddress: SPENDER,
    transaction: { to: SPENDER, data: "0x4666fc80", chainId: 42161, gas: null },
  };
}

function render(overrides: Partial<UseUsdtSwapDepositOptions> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const platform = createTestPlatformRuntime({ network });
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
    (props: Partial<UseUsdtSwapDepositOptions>) =>
      useUsdtSwapDeposit({
        wallet,
        amount: "10",
        minimumUsdt: "5",
        enabled: true,
        ...overrides,
        ...props,
      }),
    { wrapper, initialProps: {} },
  );
}

// 测试自持的 NetworkConfig（经平台 runtime 注入）；每个用例重建，不跨用例串网络 / spy。
let network: NetworkConfig;

function storedFlow() {
  return depositFlowStore.getState().flows[depositFlowKey("mainnet", wallet.address)];
}

/** 记录 Flow 在整个兑换过程中出现过的阶段（断言「签名阶段不写 Flow」）。 */
function recordFlowStages(): string[] {
  const stages: string[] = [];
  const unsubscribe = depositFlowStore.subscribe(() => {
    const flow = storedFlow();
    if (flow !== undefined) stages.push(flow.stage);
  });
  onTestFinished(unsubscribe);
  return stages;
}

beforeEach(() => {
  depositFlowStore.setState({ flows: {}, consumedLedgerHashes: {} });
  network = new NetworkConfig(null);
  network.switchNetwork("mainnet");
  // 放量前白名单：生产默认空数组（所有人被拒）；常规用例放行测试账户。
  vi.spyOn(network, "getUsdtSwapAllowlist").mockReturnValue([wallet.address]);
  mocks.readUsdtSwapQuote.mockImplementation(({ fromAmountUnits }: { fromAmountUnits: bigint }) =>
    Promise.resolve(quoteFor(fromAmountUnits)),
  );
  mocks.chain.readUsdtBalance.mockResolvedValue(new BigNumber("20"));
  const usdc = [new BigNumber("0"), new BigNumber("9.95")];
  mocks.chain.readUsdcBalance.mockImplementation(() =>
    Promise.resolve(usdc.shift() ?? new BigNumber("9.95")),
  );
  mocks.chain.readAllowance.mockResolvedValue(0n);
  mocks.chain.sendApprove.mockResolvedValue(`0x${"a".repeat(64)}`);
  mocks.chain.sendSwap.mockResolvedValue(`0x${"b".repeat(64)}`);
  mocks.chain.waitForReceipt.mockResolvedValue("success");
  mocks.executeDeposit.mockResolvedValue({ txHash: DEPOSIT_TX });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("useUsdtSwapDeposit", () => {
  it("🔴 白名单不含当前账户（生产默认空数组）⇒ mutationFn 签名前拒绝，approve / swap / deposit 一个都不调（SIGLA-1398 包 B）", async () => {
    vi.spyOn(network, "getUsdtSwapAllowlist").mockReturnValue([]);
    const { result } = render();
    await waitFor(() => expect(result.current.canSubmit).toBe(true));

    act(() => result.current.submit());

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(mocks.chain.readAllowance).not.toHaveBeenCalled();
    expect(mocks.chain.sendApprove).not.toHaveBeenCalled();
    expect(mocks.chain.sendSwap).not.toHaveBeenCalled();
    expect(mocks.executeDeposit).not.toHaveBeenCalled();
  });

  it("testnet ⇒ 不可用，一次 LI.FI 请求都不发", async () => {
    network.switchNetwork("testnet");
    const { result } = render();

    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(result.current.isAvailable).toBe(false);
    expect(result.current.canSubmit).toBe(false);
    expect(mocks.readUsdtSwapQuote).not.toHaveBeenCalled();
    expect(depositFlowStore.getState().flows).toEqual({});
  });

  it("展示 quote：到手额 / 最坏到手额 / 滑点，按 Legacy deposit 最小额放行提交", async () => {
    const { result } = render();

    await waitFor(() => expect(result.current.quoteStatus).toBe("ready"));
    expect(result.current.quote).toMatchObject({ toAmountUsdc: "9.97", slippage: "0.005" });
    expect(result.current.depositMinimumUsdc).toBe("5");
    expect(result.current.usdtBalance).toBe("20");
    expect(result.current.canSubmit).toBe(true);
    expect(mocks.readUsdtSwapQuote).toHaveBeenCalledWith(
      expect.objectContaining({ fromAddress: wallet.address, fromAmountUnits: 10_000_000n }),
    );
  });

  it("全链路：精确额度 approve → swap → 用 USDC 增量走默认 Legacy deposit", async () => {
    const { result } = render();
    await waitFor(() => expect(result.current.canSubmit).toBe(true));
    expect(result.current.isFlowUnresolved).toBe(false);

    act(() => result.current.submit());

    await waitFor(() => expect(result.current.phase).toBe("deposited"));
    expect(mocks.chain.sendApprove).toHaveBeenCalledWith(SPENDER, 10_000_000n);
    expect(mocks.executeDeposit).toHaveBeenCalledWith(
      expect.objectContaining({
        wallet,
        amountUsdc: "9.95",
        cctpFeeUsdc: null,
        route: expect.objectContaining({ id: "legacy-bridge" }),
      }),
    );
    expect(result.current.progress).toMatchObject({
      approve: "done",
      swap: "done",
      deposit: "done",
    });
    expect(result.current.canSubmit).toBe(false);
    expect(result.current.isFlowUnresolved).toBe(true);
  });

  it("swap 成功 deposit 失败 ⇒ 不许整条重发，只能 retryDeposit（不重走 swap）", async () => {
    mocks.executeDeposit.mockRejectedValueOnce({ code: 4001 });
    const { result } = render();
    await waitFor(() => expect(result.current.canSubmit).toBe(true));

    act(() => result.current.submit());
    await waitFor(() => expect(result.current.canRetryDeposit).toBe(true));
    expect(result.current.progress).toMatchObject({ deposit: "failed", receivedUsdc: "9.95" });
    expect(result.current.canSubmit).toBe(false);

    act(() => result.current.retryDeposit());
    await waitFor(() => expect(result.current.phase).toBe("deposited"));
    expect(mocks.chain.sendSwap).toHaveBeenCalledTimes(1);
    expect(mocks.executeDeposit).toHaveBeenCalledTimes(2);
  });

  it("quote 最坏到手额低于 deposit 最小额 ⇒ 标记且禁止提交", async () => {
    mocks.readUsdtSwapQuote.mockResolvedValue(quoteFor(5_000_000n, "4.96"));
    const { result } = render({ amount: "5" });

    await waitFor(() => expect(result.current.quoteStatus).toBe("ready"));
    expect(result.current.isOutputBelowDepositMinimum).toBe(true);
    expect(result.current.canSubmit).toBe(false);
  });

  it("LI.FI 不可达 ⇒ quote unavailable，禁止提交（不拿默认值顶上）", async () => {
    mocks.readUsdtSwapQuote.mockRejectedValue(new Error("429"));
    const { result } = render();

    await waitFor(() => expect(result.current.quoteStatus).toBe("unavailable"));
    expect(result.current.canSubmit).toBe(false);
  });

  describe("deposit 那一步交接给 Deposit Flow（SIGLA-932）", () => {
    it("deposit 上链 ⇒ 建 crediting Flow，金额是实测到手额而非 quote 估算，签名期间不写 Flow", async () => {
      const stages = recordFlowStages();
      const { result } = render();
      await waitFor(() => expect(result.current.canSubmit).toBe(true));

      act(() => result.current.submit());
      await waitFor(() => expect(result.current.phase).toBe("deposited"));

      // quote 预计 9.97、最坏 9.92；钱包实测增量 9.95 才是 deposit 金额。
      expect(storedFlow()).toMatchObject({
        stage: "crediting",
        amount: "9.95",
        asset: "USDC",
        sourceNetwork: "arbitrum",
        routeId: "legacy-bridge",
        origin: "wallet",
        maxFeeUsdc: "0",
        txHash: DEPOSIT_TX,
      });
      expect(stages).not.toContain("signing");
    });

    it.each([
      [
        "approve 拒签",
        () => mocks.chain.sendApprove.mockRejectedValueOnce({ code: 4001 }),
        { approve: "failed" },
      ],
      [
        "swap 回滚",
        () =>
          mocks.chain.waitForReceipt
            .mockResolvedValueOnce("success")
            .mockResolvedValueOnce("reverted"),
        { swap: "failed" },
      ],
      [
        "deposit 拒签",
        () => mocks.executeDeposit.mockRejectedValueOnce({ code: 4001 }),
        { deposit: "failed" },
      ],
    ])("%s ⇒ 不建 Flow，沿用兑换自己的失败态", async (_label, arrange, failedStep) => {
      arrange();
      const { result } = render();
      await waitFor(() => expect(result.current.canSubmit).toBe(true));

      act(() => result.current.submit());
      await waitFor(() => expect(result.current.phase).toBe("failed"));

      expect(result.current.progress).toMatchObject(failedStep);
      expect(depositFlowStore.getState().flows).toEqual({});
    });

    it("deposit 失败后单独重试成功 ⇒ 按同一笔到手额建 Flow", async () => {
      mocks.executeDeposit
        .mockRejectedValueOnce({ code: 4001 })
        .mockResolvedValueOnce({ txHash: DEPOSIT_TX });
      const { result } = render();
      await waitFor(() => expect(result.current.canSubmit).toBe(true));

      act(() => result.current.submit());
      await waitFor(() => expect(result.current.canRetryDeposit).toBe(true));
      expect(depositFlowStore.getState().flows).toEqual({});

      act(() => result.current.retryDeposit());
      await waitFor(() => expect(result.current.phase).toBe("deposited"));
      expect(storedFlow()).toMatchObject({
        stage: "crediting",
        amount: "9.95",
        txHash: DEPOSIT_TX,
      });
    });

    it("表单（弹窗）在 deposit 上链前卸载 ⇒ 上链后照样建 Flow", async () => {
      let submitDeposit: (value: { txHash: string }) => void = () => undefined;
      mocks.executeDeposit.mockReturnValueOnce(
        new Promise((resolve) => {
          submitDeposit = resolve;
        }),
      );
      const { result, unmount } = render();
      await waitFor(() => expect(result.current.canSubmit).toBe(true));

      act(() => result.current.submit());
      await waitFor(() => expect(mocks.executeDeposit).toHaveBeenCalledTimes(1));
      unmount();
      await act(async () => submitDeposit({ txHash: DEPOSIT_TX }));

      expect(storedFlow()).toMatchObject({
        stage: "crediting",
        amount: "9.95",
        txHash: DEPOSIT_TX,
      });
    });
  });

  it("金额超余额 ⇒ 不取 quote", async () => {
    const { result } = render({ amount: "25" });

    await waitFor(() => expect(result.current.amountIssue).toBe("exceeds-balance"));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(mocks.readUsdtSwapQuote).not.toHaveBeenCalled();
  });
});
