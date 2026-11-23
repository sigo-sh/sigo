// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { NetworkConfig, type Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { FundingRoute, HyperEvmFundingRoute } from "../../../domain/FundingRoute";
import type { FundsLedgerEntry } from "../../../domain/ledger/FundsLedgerEntry";
import { createDefaultFundsIo } from "../../providers/fundsIo";
import type { FundsLedgerSource } from "../../providers/fundsRuntime";
import { fundsRuntimeSlot } from "../../providers/fundsRuntimeSlot";
import { bindFundsDeviceStorage } from "../../stores/bindFundsDeviceStorage";
import { depositFlowKey, depositFlowStore } from "../../stores/depositFlowStore";
import type { FundsDeviceStorage } from "../../stores/fundsDeviceStorage";
import { useDeposit } from "./useDeposit";
import { useDepositFlow } from "./useDepositFlow";
import { useHyperEvmDeposit } from "./useHyperEvmDeposit";

const ACCOUNT_A: Address = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ACCOUNT_B: Address = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const LEGACY_TX = "0x99578c8c33468946e8b0da80a4acd535258f4cf75b610f457182c910518cc67f";
const CCTP_TX = "0x785a8ad18ef09c1400c5cc9df21119922eb5ab165a61e97f14b6a3d88fded0ff";
// 未锁网的 NetworkConfig：沿用原单例的缺省网络（mainnet），断言依赖它。
const platform = createTestPlatformRuntime({ network: new NetworkConfig(null) });
const { network } = platform;

const mocks = vi.hoisted(() => ({
  executeDeposit: vi.fn(),
  executeEvmToCore: vi.fn(),
  accountMode: "unifiedAccount" as string | undefined,
}));

vi.mock("../../../infrastructure/deposit/DepositExecutor", () => ({
  executeDeposit: mocks.executeDeposit,
}));

vi.mock("../../../infrastructure/CoreEvmTransferExecutor", () => ({
  executeEvmToCore: mocks.executeEvmToCore,
}));

vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useAccountMode: () => ({ data: mocks.accountMode }),
}));

/** 假账本流：测试手动推帧；`read` 回 `backfill`。 */
function createFakeLedger() {
  const listeners = new Set<(entries: FundsLedgerEntry[]) => void>();
  const backfill: FundsLedgerEntry[] = [];
  const source: FundsLedgerSource = {
    subscribe: (_user, onEntries) => {
      listeners.add(onEntries);
      return () => listeners.delete(onEntries);
    },
    read: vi.fn(async () => backfill),
  };
  return {
    source,
    backfill,
    push: (entries: FundsLedgerEntry[]) => {
      for (const listener of listeners) listener(entries);
    },
    get subscriberCount() {
      return listeners.size;
    },
  };
}

let ledger = createFakeLedger();

/** 假来源链 receipt：测试按 tx hash 决定何时、以何状态结算。 */
function createFakeReceipts() {
  const pending = new Map<string, (status: "success" | "reverted") => void>();
  return {
    source: {
      wait: vi.fn(
        (_network: string, txHash: string) =>
          new Promise<"success" | "reverted">((resolve) => pending.set(txHash, resolve)),
      ),
    },
    settle: (txHash: string, status: "success" | "reverted") => pending.get(txHash)?.(status),
  };
}

let receipts = createFakeReceipts();

function wrapper({ children }: PropsWithChildren) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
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
            ledger: ledger.source,
            withdrawalArrivals: { read: async () => [] },
            coreEvmTransferArrivals: { read: async () => [] },
            depositSourceReceipts: receipts.source,
          }),
        ],
      },
      children,
    ),
  );
}

function wallet(address: Address): SessionWallet {
  return {
    address,
    custody: "phone",
    label: "Master",
    getEthereumProvider: vi.fn(),
    switchChain: vi.fn(),
  };
}

const LEGACY_ROUTE = { id: "legacy-bridge", asset: "USDC" } as FundingRoute;
const CCTP_ROUTE = { id: "cctp", asset: "USDC" } as FundingRoute;

/** 同一次渲染里挂「提交方」与「读方」，与壳里 DepositDialogHost 的用法一致。 */
function useHost(address: Address, route: FundingRoute = LEGACY_ROUTE, cctpFeeUsdc = null) {
  return {
    deposit: useDeposit({ wallet: wallet(address), route, cctpFeeUsdc }),
    flow: useDepositFlow(address),
  };
}

function legacyCredit(time: number): FundsLedgerEntry {
  return { time, hash: LEGACY_TX, delta: { type: "deposit", usdc: "5.0" } };
}

beforeEach(() => {
  ledger = createFakeLedger();
  receipts = createFakeReceipts();
  mocks.accountMode = "unifiedAccount";
  mocks.executeDeposit.mockReset();
  mocks.executeEvmToCore.mockReset();
  depositFlowStore.setState({ flows: {}, consumedLedgerHashes: {} });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useDepositFlow — 提交到到账", () => {
  it("签名中 ⇒ signing；上链 ⇒ crediting 带 tx 链接；账本 deposit 命中 ⇒ credited；finish ⇒ 结束", async () => {
    let resolveTx: (value: unknown) => void = () => undefined;
    mocks.executeDeposit.mockReturnValue(new Promise((resolve) => (resolveTx = resolve)));
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });

    act(() => result.current.deposit.mutate("5"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("signing"));

    await act(async () => resolveTx({ txHash: LEGACY_TX, routeId: "legacy-bridge" }));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));
    expect(result.current.flow.flow).toMatchObject({
      amount: "5",
      txHash: LEGACY_TX,
      sourceTxUrl: `https://arbiscan.io/tx/${LEGACY_TX}`,
      destination: "unified",
    });

    act(() => ledger.push([legacyCredit(Date.now())]));
    expect(result.current.flow.flow).toMatchObject({ phase: "credited", creditedAmount: "5.0" });

    act(() => result.current.flow.finish());
    expect(result.current.flow.flow).toBeNull();
  });

  it("钱包拒签 ⇒ Flow 结束，不留进度", async () => {
    mocks.executeDeposit.mockRejectedValue(Object.assign(new Error("rejected"), { code: 4001 }));
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });

    act(() => result.current.deposit.mutate("5"));
    await waitFor(() => expect(result.current.deposit.isError).toBe(true));
    expect(result.current.flow.flow).toBeNull();
  });

  it("CCTP：账本 CoreDepositWallet send（扣费后金额）命中，展示实际到账额", async () => {
    mocks.executeDeposit.mockResolvedValue({ txHash: CCTP_TX, routeId: "cctp" });
    const { result } = renderHook(
      () => ({
        deposit: useDeposit({ wallet: wallet(ACCOUNT_A), route: CCTP_ROUTE, cctpFeeUsdc: "0.2" }),
        flow: useDepositFlow(ACCOUNT_A),
      }),
      { wrapper },
    );

    act(() => result.current.deposit.mutate("6"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));

    act(() =>
      ledger.push([
        {
          time: Date.now(),
          hash: "0x6d87",
          delta: {
            type: "send",
            user: network.getCoreDepositWalletAddress(),
            destination: ACCOUNT_A,
            token: "USDC",
            amount: "5.8",
            nonce: null,
            nativeTokenFee: null,
          },
        },
      ]),
    );
    expect(result.current.flow.flow).toMatchObject({
      phase: "credited",
      amount: "6",
      creditedAmount: "5.8",
    });
  });
});

describe("useDepositFlow — 回归：判据只看账本", () => {
  it("equity（浮盈）上涨、账本没有本次 deposit ⇒ 保持 crediting", async () => {
    mocks.executeDeposit.mockResolvedValue({ txHash: LEGACY_TX, routeId: "legacy-bridge" });
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    act(() => result.current.deposit.mutate("5"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));

    // 持仓浮盈上涨不产生账本条目；账本里只有无关变动与提交前的旧 deposit。
    act(() =>
      ledger.push([
        { time: 1, hash: "0xold", delta: { type: "deposit", usdc: "5.0" } },
        {
          time: Date.now(),
          hash: "0xother",
          delta: {
            type: "send",
            user: ACCOUNT_B,
            destination: ACCOUNT_A,
            token: "USDC",
            amount: "5",
            nonce: null,
            nativeTokenFee: null,
          },
        },
      ]),
    );
    expect(result.current.flow.flow?.phase).toBe("crediting");
  });
});

describe("useDepositFlow — slow", () => {
  it("crediting 超 3 分钟派生为 slow，之后账本命中仍转 credited", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.executeDeposit.mockResolvedValue({ txHash: LEGACY_TX, routeId: "legacy-bridge" });
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    act(() => result.current.deposit.mutate("5"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(180_001);
    });
    expect(result.current.flow.flow?.phase).toBe("slow");

    act(() => ledger.push([legacyCredit(Date.now())]));
    expect(result.current.flow.flow?.phase).toBe("credited");
  });
});

describe("useDepositFlow — 按账户隔离、活过宿主卸载、持久化恢复", () => {
  it("账户 A 的 Flow 在账户 B 下不可见", async () => {
    mocks.executeDeposit.mockResolvedValue({ txHash: LEGACY_TX, routeId: "legacy-bridge" });
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    act(() => result.current.deposit.mutate("5"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));

    const other = renderHook(() => useDepositFlow(ACCOUNT_B), { wrapper });
    expect(other.result.current.flow).toBeNull();
  });

  it("宿主卸载后 Flow 仍在，重新挂载看到的是进度而不是空", async () => {
    mocks.executeDeposit.mockResolvedValue({ txHash: LEGACY_TX, routeId: "legacy-bridge" });
    const first = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    act(() => first.result.current.deposit.mutate("5"));
    await waitFor(() => expect(first.result.current.flow.flow?.phase).toBe("crediting"));
    first.unmount();
    expect(ledger.subscriberCount).toBe(0);

    const second = renderHook(() => useDepositFlow(ACCOUNT_A), { wrapper });
    expect(second.result.current.flow?.phase).toBe("crediting");
  });

  it("持久化后刷新能恢复；info 补查到账本条目即 credited", async () => {
    const disk = new Map<string, string>();
    const storage: FundsDeviceStorage = {
      getItem: (name) => disk.get(name) ?? null,
      setItem: (name, value) => void disk.set(name, value),
      removeItem: (name) => void disk.delete(name),
    };
    await bindFundsDeviceStorage(storage);

    mocks.executeDeposit.mockResolvedValue({ txHash: LEGACY_TX, routeId: "legacy-bridge" });
    const first = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    act(() => first.result.current.deposit.mutate("5"));
    await waitFor(() => expect(first.result.current.flow.flow?.phase).toBe("crediting"));
    first.unmount();

    // 「刷新」：内存态清空，只剩磁盘（清内存会顺手回写，先留住磁盘快照再放回去）。
    const persisted = disk.get("funds-deposit-flow");
    expect(persisted).toContain(LEGACY_TX);
    depositFlowStore.setState({ flows: {}, consumedLedgerHashes: {} });
    disk.set("funds-deposit-flow", persisted!);
    await depositFlowStore.persist.rehydrate();

    ledger.backfill.push(legacyCredit(Date.now()));
    const restored = renderHook(() => useDepositFlow(ACCOUNT_A), { wrapper });
    await waitFor(() => expect(restored.result.current.flow?.phase).toBe("credited"));
    expect(ledger.source.read).toHaveBeenCalledWith(ACCOUNT_A, expect.any(Number));
  });

  it("v1 落盘的 Flow（还没有来源字段）恢复后视作钱包签名来源", async () => {
    const disk = new Map<string, string>();
    const key = depositFlowKey(network.getCurrentNetwork(), ACCOUNT_A);
    const v1Flow = {
      stage: "crediting",
      amount: "5",
      asset: "USDC",
      sourceNetwork: "arbitrum",
      routeId: "legacy-bridge",
      maxFeeUsdc: "0",
      txHash: LEGACY_TX,
      submittedAt: Date.now(),
    };
    disk.set(
      "funds-deposit-flow",
      JSON.stringify({ state: { flows: { [key]: v1Flow }, consumedLedgerHashes: {} }, version: 1 }),
    );
    await bindFundsDeviceStorage({
      getItem: (name) => disk.get(name) ?? null,
      setItem: (name, value) => void disk.set(name, value),
      removeItem: (name) => void disk.delete(name),
    });

    const { result } = renderHook(() => useDepositFlow(ACCOUNT_A), { wrapper });
    expect(result.current.flow).toMatchObject({ phase: "crediting", origin: "wallet" });
  });

  it("signing 中的 Flow 不落盘（刷新后拿不到 tx hash，不留僵尸）", async () => {
    const disk = new Map<string, string>();
    await bindFundsDeviceStorage({
      getItem: (name) => disk.get(name) ?? null,
      setItem: (name, value) => void disk.set(name, value),
      removeItem: (name) => void disk.delete(name),
    });
    depositFlowStore.getState().begin(depositFlowKey("mainnet", ACCOUNT_A), {
      amount: "5",
      asset: "USDC",
      sourceNetwork: "arbitrum",
      routeId: "legacy-bridge",
      origin: "wallet",
      maxFeeUsdc: "0",
      coreSystemAddress: null,
    });

    expect(disk.get("funds-deposit-flow")).not.toContain("signing");
  });
});

// ADR-0158：HyperEVM 入金并入 Deposit Flow。样本见 docs/spikes/hl-hyperevm-deposit-ledger-shape/FINDINGS.md。
describe("useDepositFlow — HyperEVM route", () => {
  const SYSTEM = "0x2000000000000000000000000000000000000000";
  const HYPEREVM_TX = "0xe32dde2da96950365d4984eb7d440abfc88053c15429797603bd09cc337991de";
  const HYPEREVM_ROUTE = {
    id: "hyperevm",
    asset: "USDC",
    coreEvmAsset: { tokenIndex: 0, systemAddress: SYSTEM },
  } as unknown as HyperEvmFundingRoute;

  function useHyperEvmHost(address: Address) {
    return {
      deposit: useHyperEvmDeposit({ wallet: wallet(address), route: HYPEREVM_ROUTE }),
      flow: useDepositFlow(address),
    };
  }

  function spotTransfer(amount: string): FundsLedgerEntry {
    return {
      time: Date.now(),
      hash: "0x7d0ae70db4f8e105",
      delta: { type: "spotTransfer", user: SYSTEM, destination: ACCOUNT_A, token: "USDC", amount },
    };
  }

  it("两签：signing 逐步显示 approve → deposit；deposit 发出即 crediting；账本 spotTransfer 命中即 credited", async () => {
    let step: (s: "approve" | "deposit") => void = () => undefined;
    let resolveTx: (hash: string) => void = () => undefined;
    mocks.executeEvmToCore.mockImplementation(
      (_w, _c, _a, _amount, _r, hooks: { onSigningStep: (s: "approve" | "deposit") => void }) => {
        step = hooks.onSigningStep;
        return new Promise((resolve) => (resolveTx = resolve));
      },
    );
    const { result } = renderHook(() => useHyperEvmHost(ACCOUNT_A), { wrapper });

    act(() => result.current.deposit.mutate("1"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("signing"));
    expect(result.current.flow.flow?.signingStep).toBeNull();

    act(() => step("approve"));
    expect(result.current.flow.flow).toMatchObject({ phase: "signing", signingStep: "approve" });
    act(() => step("deposit"));
    expect(result.current.flow.flow).toMatchObject({ phase: "signing", signingStep: "deposit" });

    await act(async () => resolveTx(HYPEREVM_TX));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));
    expect(result.current.flow.flow).toMatchObject({
      sourceNetwork: "hyperevm",
      routeId: "hyperevm",
      signingStep: null,
      txHash: HYPEREVM_TX,
    });
    expect(receipts.source.wait).toHaveBeenCalledWith("hyperevm", HYPEREVM_TX);

    act(() => ledger.push([spotTransfer("1.0")]));
    expect(result.current.flow.flow).toMatchObject({ phase: "credited", creditedAmount: "1.0" });
  });

  it("approve 签了、deposit 被拒 ⇒ Flow 结束（资金未动）", async () => {
    mocks.executeEvmToCore.mockImplementation(
      async (_w, _c, _a, _amount, _r, hooks: { onSigningStep: (s: string) => void }) => {
        hooks.onSigningStep("approve");
        hooks.onSigningStep("deposit");
        throw Object.assign(new Error("rejected"), { code: 4001 });
      },
    );
    const { result } = renderHook(() => useHyperEvmHost(ACCOUNT_A), { wrapper });

    act(() => result.current.deposit.mutate("1"));
    await waitFor(() => expect(result.current.deposit.isError).toBe(true));
    expect(result.current.flow.flow).toBeNull();
  });

  it("来源 tx receipt 回滚 ⇒ reverted 终态；finish 结束", async () => {
    mocks.executeEvmToCore.mockResolvedValue(HYPEREVM_TX);
    const { result } = renderHook(() => useHyperEvmHost(ACCOUNT_A), { wrapper });
    act(() => result.current.deposit.mutate("1"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));

    await act(async () => receipts.settle(HYPEREVM_TX, "reverted"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("reverted"));
    expect(result.current.flow.flow?.txHash).toBe(HYPEREVM_TX);

    act(() => result.current.flow.finish());
    expect(result.current.flow.flow).toBeNull();
  });

  it("receipt 成功不改变 Flow：仍等账本", async () => {
    mocks.executeEvmToCore.mockResolvedValue(HYPEREVM_TX);
    const { result } = renderHook(() => useHyperEvmHost(ACCOUNT_A), { wrapper });
    act(() => result.current.deposit.mutate("1"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));

    await act(async () => receipts.settle(HYPEREVM_TX, "success"));
    expect(result.current.flow.flow?.phase).toBe("crediting");
  });

  it("分离账户模式：入账目的地是 Spot；testnet 无 HyperEVM 浏览器 ⇒ 不给 tx 链接", async () => {
    mocks.accountMode = "default";
    mocks.executeEvmToCore.mockResolvedValue(HYPEREVM_TX);
    const { result } = renderHook(() => useHyperEvmHost(ACCOUNT_A), { wrapper });
    act(() => result.current.deposit.mutate("1"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));

    expect(result.current.flow.flow?.destination).toBe("spot");
    expect(result.current.flow.flow?.sourceTxUrl).toBe(
      network.getCurrentNetwork() === "mainnet"
        ? `https://hyperevmscan.io/tx/${HYPEREVM_TX}`
        : null,
    );
  });

  it("超 60s 未到账即 slow", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.executeEvmToCore.mockResolvedValue(HYPEREVM_TX);
    const { result } = renderHook(() => useHyperEvmHost(ACCOUNT_A), { wrapper });
    act(() => result.current.deposit.mutate("1"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("crediting"));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_001);
    });
    expect(result.current.flow.flow?.phase).toBe("slow");
  });
});
