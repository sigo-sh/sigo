// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { NetworkConfig, type Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { createDefaultFundsIo } from "../providers/fundsIo";
import type { FundsLedgerSource } from "../providers/fundsRuntime";
import { fundsRuntimeSlot } from "../providers/fundsRuntimeSlot";
import { depositFlowStore } from "../stores/depositFlowStore";
import { useDepositFlow } from "./deposit-flow/useDepositFlow";
import { useEmbeddedAutoDeposit } from "./useEmbeddedAutoDeposit";

const ACCOUNT_A: Address = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ACCOUNT_B: Address = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const BRIDGE_TX = "0x99578c8c33468946e8b0da80a4acd535258f4cf75b610f457182c910518cc67f";
const POLL_MS = 10;
// 未锁网的 NetworkConfig：沿用原单例的缺省网络（mainnet），断言依赖它。
const platform = createTestPlatformRuntime({ network: new NetworkConfig(null) });

const mocks = vi.hoisted(() => ({
  executeDeposit: vi.fn(),
  readUsdc: vi.fn(),
  readEth: vi.fn(),
}));

vi.mock("../../infrastructure/deposit/DepositExecutor", () => ({
  executeDeposit: mocks.executeDeposit,
}));
vi.mock("../../infrastructure/deposit/UsdcBalanceReader", () => ({
  readWalletUsdcBalance: mocks.readUsdc,
}));
vi.mock("../../infrastructure/deposit/NativeBalanceReader", () => ({
  readWalletNativeBalance: mocks.readEth,
}));
vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useAccountMode: () => ({ data: "default" }),
}));

const ledger: FundsLedgerSource = {
  subscribe: () => () => undefined,
  read: async () => [],
};

function wrapper({ children }: PropsWithChildren) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return createElement(
    QueryClientProvider,
    { client },
    createElement(
      RuntimeRegistryProvider,
      {
        create: () => [
          bindRuntime(platformRuntimeSlot, platform),
          bindRuntime(fundsRuntimeSlot, {
            // 必绑（SIG-114）：I/O 显式走生产构造，其下的 infrastructure 模块已由本文件 vi.mock 替身。
            io: createDefaultFundsIo(),
            ledger,
            withdrawalArrivals: { read: async () => [] },
            coreEvmTransferArrivals: { read: async () => [] },
            depositSourceReceipts: { wait: () => new Promise(() => undefined) },
          }),
        ],
      },
      children,
    ),
  );
}

function embedded(address: Address): SessionWallet {
  return {
    address,
    custody: "local",
    label: "Master",
    getEthereumProvider: vi.fn(),
    switchChain: vi.fn(),
  };
}

interface HostProps {
  readonly wallet: SessionWallet | null;
  readonly enabled: boolean;
}

/** 壳里的用法：自动桥与 Flow 读方同处一个常驻宿主。 */
function useHost({ wallet, enabled }: HostProps) {
  return {
    auto: useEmbeddedAutoDeposit({ wallet, enabled, pollIntervalMs: POLL_MS }),
    flow: useDepositFlow(wallet?.address ?? null),
  };
}

beforeEach(() => {
  depositFlowStore.setState({ flows: {}, consumedLedgerHashes: {} });
  mocks.executeDeposit.mockReset();
  mocks.readUsdc.mockReset();
  mocks.readEth.mockReset();
  mocks.readUsdc.mockResolvedValue(new BigNumber("12.5"));
  mocks.readEth.mockResolvedValue(new BigNumber("1"));
  mocks.executeDeposit.mockResolvedValue({ txHash: BRIDGE_TX, routeId: "legacy-bridge" });
});

describe("useEmbeddedAutoDeposit — 自动桥写入 Deposit Flow（ADR-0155 决策 5）", () => {
  it("余额到位 ⇒ 自动桥发出一次，桥 tx 上链即进 crediting（来源 = 收款地址），没有签名阶段", async () => {
    const phases: (string | undefined)[] = [];
    const { result } = renderHook(
      () => {
        const host = useHost({ wallet: embedded(ACCOUNT_A), enabled: true });
        phases.push(host.flow.flow?.phase);
        return host;
      },
      { wrapper },
    );

    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));
    expect(result.current.flow.flow).toMatchObject({
      origin: "receive-address",
      amount: "12.5",
      txHash: BRIDGE_TX,
      sourceTxUrl: `https://arbiscan.io/tx/${BRIDGE_TX}`,
    });
    expect(phases).not.toContain("signing");
    expect(result.current.auto.phase).toBe("submitted");

    // 桥发出后停轮询，也不会再发第二笔。
    const reads = mocks.readUsdc.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 5));
    expect(mocks.readUsdc.mock.calls.length).toBe(reads);
    expect(mocks.executeDeposit).toHaveBeenCalledTimes(1);
  });

  it("桥签失败 ⇒ 不留 Flow", async () => {
    mocks.executeDeposit.mockRejectedValue(new Error("rpc down"));
    const { result } = renderHook(() => useHost({ wallet: embedded(ACCOUNT_A), enabled: true }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.auto.phase).toBe("error"));
    expect(result.current.flow.flow).toBeNull();
  });

  it("余额到位但 enabled=false（如提现在途，ADR-0160 决策 5）⇒ 不发桥；放行后照常自动桥", async () => {
    const { result, rerender } = renderHook((props: HostProps) => useHost(props), {
      wrapper,
      initialProps: { wallet: embedded(ACCOUNT_A), enabled: false } as HostProps,
    });
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 5));
    expect(mocks.executeDeposit).not.toHaveBeenCalled();

    rerender({ wallet: embedded(ACCOUNT_A), enabled: true });
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));
    expect(mocks.executeDeposit).toHaveBeenCalledTimes(1);
  });

  it("登出 ⇒ 停止轮询、不发桥", async () => {
    mocks.readUsdc.mockResolvedValue(new BigNumber("0"));
    const { result, rerender } = renderHook((props: HostProps) => useHost(props), {
      wrapper,
      initialProps: { wallet: embedded(ACCOUNT_A), enabled: true } as HostProps,
    });
    await waitFor(() => expect(result.current.auto.phase).toBe("need-funds"));

    rerender({ wallet: null, enabled: true });
    const reads = mocks.readUsdc.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 5));
    expect(mocks.readUsdc.mock.calls.length).toBe(reads);
    expect(mocks.executeDeposit).not.toHaveBeenCalled();
  });

  it("A 的桥已发出后切到 B ⇒ B 照常轮询并自动桥（只发一次的守卫按账户算）", async () => {
    const { result, rerender } = renderHook((props: HostProps) => useHost(props), {
      wrapper,
      initialProps: { wallet: embedded(ACCOUNT_A), enabled: true } as HostProps,
    });
    await waitFor(() => expect(result.current.auto.phase).toBe("submitted"));

    rerender({ wallet: embedded(ACCOUNT_B), enabled: true });
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));
    expect(mocks.executeDeposit).toHaveBeenCalledTimes(2);
    expect(mocks.executeDeposit.mock.calls[1]?.[0]).toMatchObject({
      wallet: { address: ACCOUNT_B },
    });
  });

  it("reset ⇒ 解除守卫，余额再到位时可再桥一笔（Deposit more）", async () => {
    const { result } = renderHook(() => useHost({ wallet: embedded(ACCOUNT_A), enabled: true }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.auto.phase).toBe("submitted"));

    act(() => result.current.auto.reset());
    await waitFor(() => expect(mocks.executeDeposit).toHaveBeenCalledTimes(2));
  });
});
