// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { HyperEvmFundingRoute } from "../../../domain/FundingRoute";
import type { FundsLedgerEntry } from "../../../domain/ledger/FundsLedgerEntry";
import {
  HyperEvmWithdrawalBlockedError,
  type HyperEvmWithdrawalGateReading,
} from "../../../domain/withdraw/hyperEvmWithdrawalGate";
import {
  withdrawSubmissionDisposition,
  WithdrawWriteError,
} from "../../../domain/withdraw/WithdrawError";
import { WITHDRAWAL_CONFIRMING_WINDOW_MS } from "../../../domain/withdrawal-flow/WithdrawalFlow";
import {
  USDC_SYSTEM_ADDRESS,
  type WithdrawalArrivalRecord,
} from "../../../domain/withdrawal-flow/withdrawalMatch";
import { createDefaultFundsIo } from "../../providers/fundsIo";
import type { FundsLedgerSource, WithdrawalArrivalSource } from "../../providers/fundsRuntime";
import { fundsRuntimeSlot } from "../../providers/fundsRuntimeSlot";
import { withdrawalFlowStore } from "../../stores/withdrawalFlowStore";
import { useHyperEvmWithdraw } from "./useHyperEvmWithdraw";
import {
  useWithdrawalFlow,
  WITHDRAWAL_ARRIVAL_POLL_MS,
  WITHDRAWAL_CONFIRMING_POLL_MS,
} from "./useWithdrawalFlow";

// 实测样本见 docs/spikes/hl-hyperevm-withdraw-shape/FINDINGS.md（ADR-0159）。
const ACCOUNT: Address = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const LEDGER_HASH = "0x562c0e50aa11bb22cc33dd44ee55ff6600778899aabbccddeeff00112cc29d93";
const SYSTEM_TX = "0xbaaecd427d4ccfde5b7f3ad9a29689709a24f36225dc4fa9b44d4d704574e7b0";
const OPEN: HyperEvmWithdrawalGateReading = {
  coreDepositWalletPaused: false,
  usdcPaused: false,
  recipientBlacklisted: false,
};

const mocks = vi.hoisted(() => ({
  executeCoreToEvm: vi.fn(),
  readGate: vi.fn(),
  nextNonce: 0,
}));

// 现役托管形态都不能在 App 外动用外链资产（canSpendOutsideApp 恒 false），HyperEVM 提现执行面
// 在生产上暂不可达；这里把「能在 App 外动用」钉给 phone，保住下游执行 / 账本核实的覆盖。
// local 保持真实谓词（false），继续覆盖 app 托管钱包被拦的分支。
// 谓词由 domain/FundingRoute 经 `@sigla/account/server` 读取（包根已不导出），故偏 mock 打在该门上。
vi.mock("@sigla/account/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sigla/account/server")>();
  return {
    ...actual,
    canSpendOutsideApp: (wallet: { readonly custody: string }) =>
      wallet.custody === "phone" ? true : actual.canSpendOutsideApp(wallet as never),
  };
});
vi.mock("../../../infrastructure/CoreEvmTransferExecutor", () => ({
  executeCoreToEvm: mocks.executeCoreToEvm,
}));
vi.mock("../../../infrastructure/withdraw/HyperEvmWithdrawalGateReader", () => ({
  readHyperEvmWithdrawalGateFor: mocks.readGate,
}));
vi.mock("../../../infrastructure/FundsExchangeClient", () => ({
  createFundsExchange: (_network: unknown, _wallet: unknown, nonceManager: () => number) => ({
    nonceManager,
  }),
  nextFundsNonce: () => mocks.nextNonce,
}));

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
  };
}

function createFakeArrivals() {
  const records: WithdrawalArrivalRecord[] = [];
  const source: WithdrawalArrivalSource = { read: vi.fn(async () => [...records]) };
  return { source, records };
}

let ledger = createFakeLedger();
let arrivals = createFakeArrivals();
// 平台 runtime 绑定的网络替身；个别用例（kill switch）在 render 前换掉，beforeEach 复位。
let platformNetwork: unknown;

function wrapper({ children }: PropsWithChildren) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return createElement(
    QueryClientProvider,
    { client },
    createElement(
      RuntimeRegistryProvider,
      {
        create: () => [
          bindRuntime(
            platformRuntimeSlot,
            createTestPlatformRuntime({ network: platformNetwork as never }),
          ),
          bindRuntime(fundsRuntimeSlot, {
            // 必绑（SIG-114）：I/O 显式走生产构造，其下的 infrastructure 模块已由本文件 vi.mock 替身。
            io: createDefaultFundsIo(),
            ledger: ledger.source,
            withdrawalArrivals: arrivals.source,
            coreEvmTransferArrivals: { read: async () => [] },
            depositSourceReceipts: { wait: () => new Promise(() => undefined) },
          }),
        ],
      },
      children,
    ),
  );
}

const WALLET: SessionWallet = {
  address: ACCOUNT,
  custody: "phone",
  label: "Master",
  getEthereumProvider: vi.fn(),
  switchChain: vi.fn(),
};
const ROUTE = {
  id: "hyperevm",
  asset: "USDC",
  coreEvmAsset: { transferableDecimals: 6 },
} as HyperEvmFundingRoute;
const TESTNET = {
  getCurrentNetwork: () => "testnet" as const,
  isCoreEvmTransferEnabled: () => true,
  getExplorerTxUrl: (hash: string) => `https://app.hyperliquid-testnet.xyz/explorer/tx/${hash}`,
  getExplorerAddressUrl: (address: Address) =>
    `https://app.hyperliquid-testnet.xyz/explorer/address/${address}`,
};

function useHost() {
  return {
    withdraw: useHyperEvmWithdraw({ wallet: WALLET, route: ROUTE }),
    flow: useWithdrawalFlow(ACCOUNT),
  };
}

/** 假执行器：SDK 签名前取一次 nonce，然后按 `outcome` 落地。 */
function sendAssetWith(nonce: number, outcome: () => Promise<string>) {
  mocks.executeCoreToEvm.mockImplementation(async (exchange: { nonceManager: () => number }) => {
    mocks.nextNonce = nonce;
    exchange.nonceManager();
    return outcome();
  });
}

function ledgerSend(time: number, nonce: number): FundsLedgerEntry {
  return {
    time,
    hash: LEDGER_HASH,
    delta: {
      type: "send",
      user: ACCOUNT,
      destination: USDC_SYSTEM_ADDRESS,
      token: "USDC",
      amount: "1.0",
      nonce: String(nonce),
      nativeTokenFee: "0.00002",
    },
  };
}

function systemTxArrival(
  time: number,
  targetCheck: "clear" | "blocked" = "clear",
): WithdrawalArrivalRecord {
  return {
    routeId: "hyperevm",
    txHash: SYSTEM_TX,
    claimKey: SYSTEM_TX,
    recipient: ACCOUNT,
    amount: "1",
    time,
    targetCheck,
  };
}

beforeEach(() => {
  ledger = createFakeLedger();
  arrivals = createFakeArrivals();
  platformNetwork = TESTNET;
  mocks.executeCoreToEvm.mockReset();
  mocks.readGate.mockReset();
  mocks.readGate.mockResolvedValue(OPEN);
  withdrawalFlowStore.setState({ flows: {}, claimedArrivals: {}, notSentKeys: {} });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useHyperEvmWithdraw — 提交前闸（fail closed，ADR-0159 决策 9）", () => {
  it("🔴 Core↔EVM kill switch 关闭 ⇒ preDispatch，不读闸、不签名、不建 Flow（SIGLA-1398 包 B）", async () => {
    platformNetwork = { ...TESTNET, isCoreEvmTransferEnabled: () => false };
    const { result } = renderHook(
      () => ({
        withdraw: useHyperEvmWithdraw({ wallet: WALLET, route: ROUTE }),
        flow: useWithdrawalFlow(ACCOUNT),
      }),
      { wrapper },
    );

    act(() => result.current.withdraw.mutate("1"));
    await waitFor(() => expect(result.current.withdraw.isError).toBe(true));

    expect((result.current.withdraw.error as WithdrawWriteError).kind).toBe("preDispatch");
    expect(mocks.readGate).not.toHaveBeenCalled();
    expect(mocks.executeCoreToEvm).not.toHaveBeenCalled();
    expect(result.current.flow.flow).toBeNull();
  });

  it("🔴 app 托管钱包 ⇒ preDispatch、不读闸、不签名、不建 Flow——提到自己 HyperEVM 地址即搁浅", async () => {
    const embedded: SessionWallet = { ...WALLET, custody: "local" };
    const { result } = renderHook(
      () => ({
        withdraw: useHyperEvmWithdraw({
          wallet: embedded,
          route: ROUTE,
        }),
        flow: useWithdrawalFlow(ACCOUNT),
      }),
      { wrapper },
    );

    act(() => result.current.withdraw.mutate("1"));
    await waitFor(() => expect(result.current.withdraw.isError).toBe(true));

    expect((result.current.withdraw.error as WithdrawWriteError).kind).toBe("preDispatch");
    expect(mocks.readGate).not.toHaveBeenCalled();
    expect(mocks.executeCoreToEvm).not.toHaveBeenCalled();
    expect(result.current.flow.flow).toBeNull();
  });

  it.each([
    [
      "CoreDepositWallet paused",
      { ...OPEN, coreDepositWalletPaused: true },
      "coreDepositWalletPaused",
    ],
    ["USDC paused", { ...OPEN, usdcPaused: true }, "usdcPaused"],
    ["收款人被拉黑", { ...OPEN, recipientBlacklisted: true }, "recipientBlacklisted"],
    ["读不到", null, "unreadable"],
  ] as const)("%s ⇒ preDispatch、不弹签名、Flow 结束", async (_label, reading, reason) => {
    if (reading === null) {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      mocks.readGate.mockRejectedValue(new Error("eth_call failed"));
    } else {
      mocks.readGate.mockResolvedValue(reading);
    }
    const { result } = renderHook(() => useHost(), { wrapper });

    act(() => result.current.withdraw.mutate("1"));
    await waitFor(() => expect(result.current.withdraw.isError).toBe(true));
    const error = result.current.withdraw.error as HyperEvmWithdrawalBlockedError;
    expect(error).toBeInstanceOf(HyperEvmWithdrawalBlockedError);
    expect(error.reason).toBe(reason);
    expect(withdrawSubmissionDisposition(error)).toBe("notSubmitted");
    expect(mocks.executeCoreToEvm).not.toHaveBeenCalled();
    expect(result.current.flow.flow).toBeNull();
    expect(mocks.readGate).toHaveBeenCalledWith(TESTNET, ACCOUNT);
  });
});

describe("useHyperEvmWithdraw — 提交到到账", () => {
  it("签名中单签 ⇒ HL ok ⇒ processing；账本按签名 nonce 补 hash 与 HYPE 手续费；system tx ⇒ arrived 回执；finish 结束", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nonce = Date.now();
    let accept: () => void = () => undefined;
    sendAssetWith(nonce, () => new Promise((resolve) => (accept = () => resolve("1"))));
    const { result } = renderHook(() => useHost(), { wrapper });

    act(() => result.current.withdraw.mutate("1"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("signing"));
    expect(result.current.flow.flow).toMatchObject({
      routeId: "hyperevm",
      targetNetwork: "hyperevm",
      signingStep: { phase: "withdraw", step: 1, total: 1 },
    });

    await act(async () => accept());
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("processing"));
    expect(result.current.flow.flow).toMatchObject({ arrivalEta: "seconds", hlTxHash: null });

    // 同窗口另一笔同额出账（nonce 不同）不记；本笔 nonce 的出账才补 hash。
    act(() => ledger.push([ledgerSend(Date.now(), nonce - 70_000)]));
    expect(result.current.flow.flow?.hlTxHash).toBeNull();
    act(() => ledger.push([ledgerSend(Date.now(), nonce)]));
    expect(result.current.flow.flow?.hlTxHash).toBe(LEDGER_HASH);

    arrivals.records.push(systemTxArrival(Date.now()));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.hyperevm);
    });
    expect(result.current.flow.flow).toMatchObject({
      phase: "arrived",
      amount: "1",
      arrivedAmount: "1",
      fee: { amount: "0.00002", asset: "HYPE" },
      targetTxHash: SYSTEM_TX,
      targetTxUrl: null,
      destinationExplorerUrl: null,
      hlTxUrl: `https://app.hyperliquid-testnet.xyz/explorer/tx/${LEDGER_HASH}`,
    });
    expect(arrivals.source.read).toHaveBeenCalledWith(
      // HyperEVM 路线协议上只能到自身地址（ADR-0160 不波及）：目的地恒为 master。
      expect.objectContaining({ routeId: "hyperevm", master: ACCOUNT, destination: ACCOUNT }),
    );

    act(() => result.current.flow.finish());
    expect(result.current.flow.flow).toBeNull();
  });

  it("到账后复查翻转 ⇒ unverified（来由 arrival），不再轮询；用户可 finish 结束", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sendAssetWith(Date.now(), () => Promise.resolve("1"));
    const { result } = renderHook(() => useHost(), { wrapper });
    act(() => result.current.withdraw.mutate("1"));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("processing"));

    arrivals.records.push(systemTxArrival(Date.now(), "blocked"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.hyperevm);
    });
    expect(result.current.flow.flow).toMatchObject({
      phase: "unverified",
      unverifiedReason: "arrival",
    });
    const polls = vi.mocked(arrivals.source.read).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.hyperevm * 3);
    });
    expect(vi.mocked(arrivals.source.read).mock.calls.length).toBe(polls);

    act(() => result.current.flow.finish());
    expect(result.current.flow.flow).toBeNull();
  });

  it("钱包拒签 ⇒ preDispatch，Flow 结束", async () => {
    sendAssetWith(Date.now(), () =>
      Promise.reject(new WithdrawWriteError("preDispatch", "User rejected")),
    );
    const { result } = renderHook(() => useHost(), { wrapper });
    act(() => result.current.withdraw.mutate("1"));
    await waitFor(() => expect(result.current.withdraw.isError).toBe(true));
    expect(result.current.flow.flow).toBeNull();
  });

  it("HL 明确拒绝 ⇒ rejected，Flow 结束", async () => {
    sendAssetWith(Date.now(), () =>
      Promise.reject(new WithdrawWriteError("rejected", "Insufficient balance")),
    );
    const { result } = renderHook(() => useHost(), { wrapper });
    act(() => result.current.withdraw.mutate("1"));
    await waitFor(() => expect(result.current.withdraw.isError).toBe(true));
    expect(result.current.flow.flow).toBeNull();
  });
});

describe("useHyperEvmWithdraw — 结果未知 ⇒ confirming ⇒ 账本核实", () => {
  const WINDOW_MS = WITHDRAWAL_CONFIRMING_WINDOW_MS.hyperevm;

  async function submitAmbiguous(nonce: number) {
    sendAssetWith(nonce, () =>
      Promise.reject(new WithdrawWriteError("ambiguous", "socket hang up")),
    );
    const hook = renderHook(() => useHost(), { wrapper });
    act(() => hook.result.current.withdraw.mutate("1"));
    await waitFor(() => expect(hook.result.current.flow.flow?.phase).toBe("confirming"));
    return hook;
  }

  it("账本读到本笔（签名 nonce）出账 ⇒ processing，带 HL hash 与 HYPE 手续费", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nonce = Date.now();
    const { result } = await submitAmbiguous(nonce);
    expect(result.current.flow.flow).toMatchObject({ confirmingEta: "underAMinute" });

    ledger.backfill.push(ledgerSend(nonce + 2_000, nonce));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_CONFIRMING_POLL_MS.hyperevm);
    });
    expect(result.current.flow.flow).toMatchObject({
      phase: "processing",
      hlTxHash: LEDGER_HASH,
    });
  });

  it("核实窗口结束后的补查只有别的出账 ⇒ 确认没发出，Flow 结束、notSent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nonce = Date.now();
    const { result } = await submitAmbiguous(nonce);
    ledger.backfill.push(ledgerSend(nonce + 2_000, nonce + 1));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(WINDOW_MS + WITHDRAWAL_CONFIRMING_POLL_MS.hyperevm);
    });
    expect(result.current.flow.flow).toBeNull();
    expect(result.current.flow.notSent).toBe(true);
  });
});
