// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { NetworkConfig, type Address, type Network } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { FundingRoute } from "../../../domain/FundingRoute";
import type { FundsLedgerEntry } from "../../../domain/ledger/FundsLedgerEntry";
import { WithdrawWriteError } from "../../../domain/withdraw/WithdrawError";
import {
  WITHDRAWAL_CONFIRMING_GRACE_MS,
  WITHDRAWAL_CONFIRMING_WINDOW_MS,
  WITHDRAWAL_FLOW_END_TRACKING_AFTER_MS,
} from "../../../domain/withdrawal-flow/WithdrawalFlow";
import {
  USDC_SYSTEM_ADDRESS,
  type WithdrawalArrivalRecord,
} from "../../../domain/withdrawal-flow/withdrawalMatch";
import { createDefaultFundsIo } from "../../providers/fundsIo";
import type { FundsLedgerSource, WithdrawalArrivalSource } from "../../providers/fundsRuntime";
import { fundsRuntimeSlot } from "../../providers/fundsRuntimeSlot";
import { bindFundsDeviceStorage } from "../../stores/bindFundsDeviceStorage";
import type { FundsDeviceStorage } from "../../stores/fundsDeviceStorage";
import { withdrawalFlowKey, withdrawalFlowStore } from "../../stores/withdrawalFlowStore";
import { withdrawDestinationMemoryStore } from "../../stores/withdrawDestinationMemoryStore";
import { useWithdraw } from "./useWithdraw";
import {
  useWithdrawalFlow,
  useWithdrawalFlowView,
  WITHDRAWAL_ARRIVAL_POLL_MS,
  WITHDRAWAL_CONFIRMING_POLL_MS,
} from "./useWithdrawalFlow";

// 实测样本见 docs/spikes/hl-withdraw-shape/FINDINGS.md（SIGLA-935，CCTP run1 / Legacy run1）。
const ACCOUNT_A: Address = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const ACCOUNT_B: Address = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
/** 内嵌钱包用户自填的 Arbitrum 收款地址（ADR-0160）。 */
const DESTINATION: Address = "0xab5801a7d398351b8be11c439e05c5b3259aec9b";
const CCTP_NONCE = 1790749555912;
const LEGACY_NONCE = 1790749589243;
const CCTP_LEDGER_HASH = "0x3edb0fce9644dbd04054042a8d391201020027b43147faa2e2a3bb215548b5ba";
const CCTP_ARB_TX = "0xee2a5b1221bee0064b796f2dc30250c9dd9b6bd9642e4f962ce99cc512a41c66";
const LEGACY_ARB_TX = "0x59ac7c7e29fa3584bca15d3a44c8fce20b080cff6bcc9c1c5f64f2550b33c372";

const mocks = vi.hoisted(() => ({
  executeWithdraw: vi.fn(),
  nextNonce: 0,
  masterWallet: null as SessionWallet | null,
}));

/** useWithdraw 自取 Account Supplier 的 master 钱包（ADR-0108 A5）；`useHost` 按地址换。 */
vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useAccountContext: () => ({ masterWallet: mocks.masterWallet }),
}));

/** 假执行器：按真实执行器的顺序发布进度、在 withdraw action 里取一次 nonce。 */
vi.mock("../../../infrastructure/withdraw/WithdrawExecutor", () => ({
  executeWithdraw: mocks.executeWithdraw,
}));
vi.mock("../../../infrastructure/FundsExchangeClient", () => ({
  createFundsExchange: (_network: unknown, _wallet: unknown, nonceManager: () => number) => ({
    nonceManager,
  }),
  nextFundsNonce: () => mocks.nextNonce,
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
  };
}

/** 假目标链入账源：`records` 就是「链上当前能读到的入账」。 */
function createFakeArrivals() {
  const records: WithdrawalArrivalRecord[] = [];
  const source: WithdrawalArrivalSource = { read: vi.fn(async () => [...records]) };
  return { source, records };
}

let ledger = createFakeLedger();
let arrivals = createFakeArrivals();

/** 平台 runtime 绑到指定网络（真实 NetworkConfig，不持久化）；提交方与读方同读这一份。 */
function wrapperOn(network: Network) {
  const platform = createTestPlatformRuntime({ network: realNetworkOf(network) });
  return function wrapper({ children }: PropsWithChildren) {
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
              withdrawalArrivals: arrivals.source,
              coreEvmTransferArrivals: { read: async () => [] },
              depositSourceReceipts: { wait: () => new Promise(() => undefined) },
            }),
          ],
        },
        children,
      ),
    );
  };
}

const wrapper = wrapperOn("testnet");

function wallet(address: Address): SessionWallet {
  return {
    address,
    custody: "phone",
    label: "Master",
    getEthereumProvider: vi.fn(),
    switchChain: vi.fn(),
  };
}

const CCTP_ROUTE = { id: "cctp", asset: "USDC" } as FundingRoute;
const LEGACY_ROUTE = {
  id: "legacy-bridge",
  asset: "USDC",
  withdraw: { kind: "legacy-withdraw3", feeUsdc: "1" },
} as FundingRoute;

/** `useWithdraw` 执行层复查目的地要读协议地址：给真实 NetworkConfig（不持久化），不手写假件。 */
function realNetworkOf(network: Network): NetworkConfig {
  const config = new NetworkConfig(null);
  config.switchNetwork(network);
  return config;
}

/** 同一次渲染里挂「提交方」与「读方」，与壳里 WithdrawDialogHost 的用法一致。 */
/** Account Supplier 此刻的 master 钱包（`useHost` 每次渲染按地址设）。 */
function supplyMaster(address: Address): void {
  mocks.masterWallet = wallet(address);
}

function useHost(address: Address, route: FundingRoute = CCTP_ROUTE) {
  supplyMaster(address);
  return {
    withdraw: useWithdraw({
      route,
      cctpFeeUsdc: route.id === "cctp" ? "0.2" : null,
      usdcRouting: { depositRouteId: "cctp", withdrawalRouteId: route.id as "cctp" },
      afterWrite: () => undefined,
    }),
    flow: useWithdrawalFlow(address),
  };
}

const VARS = {
  amountUsdc: "7",
  destination: ACCOUNT_A,
  balances: { perpWithdrawable: "0", maxWithdrawableUsdc: "100" },
  isUnified: true,
};

/** 让假执行器像真执行器一样：发布 withdraw 进度 → SDK 取 nonce → HL 回 ok。 */
function acceptWithNonce(nonce: number, amountUsdc = "7") {
  mocks.executeWithdraw.mockImplementation(
    async ({
      exchange,
      onProgress,
    }: {
      exchange: { nonceManager: () => number };
      onProgress: (progress: unknown) => void;
    }) => {
      onProgress({ phase: "withdraw", step: 1, total: 1 });
      mocks.nextNonce = nonce;
      exchange.nonceManager();
      return { amountUsdc, spotToPerpUsdc: null };
    },
  );
}

function cctpLedgerSend(time: number, nonce = CCTP_NONCE): FundsLedgerEntry {
  return {
    time,
    hash: CCTP_LEDGER_HASH,
    delta: {
      type: "send",
      user: ACCOUNT_A,
      destination: USDC_SYSTEM_ADDRESS,
      token: "USDC",
      amount: "7.0",
      nonce: String(nonce),
      nativeTokenFee: "0.00002",
    },
  };
}

function cctpArrival(time: number): WithdrawalArrivalRecord {
  return {
    routeId: "cctp",
    txHash: CCTP_ARB_TX,
    claimKey: `${CCTP_ARB_TX}:19`,
    recipient: ACCOUNT_A,
    amount: "6.8",
    nonce: String(CCTP_NONCE),
    time,
  };
}

async function submit(result: { current: ReturnType<typeof useHost> }) {
  act(() => result.current.withdraw.mutate(VARS));
  await waitFor(() => expect(result.current.flow.flow?.phase).toBe("processing"));
}

beforeEach(() => {
  ledger = createFakeLedger();
  arrivals = createFakeArrivals();
  mocks.executeWithdraw.mockReset();
  withdrawalFlowStore.setState({ flows: {}, claimedArrivals: {}, notSentKeys: {} });
  withdrawDestinationMemoryStore.setState({ lastDestinations: {} });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useWithdrawalFlow — 提交到到账（CCTP）", () => {
  it("签名中 ⇒ signing；HL 接受 ⇒ processing；账本出账补上 HL 链接；Arbitrum 入账 ⇒ arrived 带回执；finish ⇒ 结束", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let accept: () => void = () => undefined;
    mocks.executeWithdraw.mockImplementation(
      ({
        exchange,
        onProgress,
      }: {
        exchange: { nonceManager: () => number };
        onProgress: (progress: unknown) => void;
      }) => {
        onProgress({ phase: "withdraw", step: 1, total: 1 });
        mocks.nextNonce = CCTP_NONCE;
        exchange.nonceManager();
        return new Promise((resolve) => {
          accept = () => resolve({ amountUsdc: "7", spotToPerpUsdc: null });
        });
      },
    );
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });

    act(() => result.current.withdraw.mutate(VARS));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("signing"));
    expect(result.current.flow.flow?.signingStep).toEqual({ phase: "withdraw", step: 1, total: 1 });

    await act(async () => accept());
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("processing"));
    expect(result.current.flow.flow).toMatchObject({
      amount: "7",
      routeId: "cctp",
      destination: ACCOUNT_A,
      hlTxUrl: null,
      targetTxUrl: null,
    });

    act(() => ledger.push([cctpLedgerSend(Date.now())]));
    expect(result.current.flow.flow).toMatchObject({
      phase: "processing",
      hlTxHash: CCTP_LEDGER_HASH,
      hlTxUrl: `https://app.hyperliquid-testnet.xyz/explorer/tx/${CCTP_LEDGER_HASH}`,
    });

    arrivals.records.push(cctpArrival(Date.now()));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.cctp);
    });
    expect(result.current.flow.flow?.phase).toBe("arrived");
    expect(result.current.flow.flow).toMatchObject({
      amount: "7",
      fee: { amount: "0.2", asset: "USDC" },
      arrivedAmount: "6.8",
      targetTxHash: CCTP_ARB_TX,
      targetTxUrl: `https://sepolia.arbiscan.io/tx/${CCTP_ARB_TX}`,
      destinationExplorerUrl: `https://sepolia.arbiscan.io/address/${ACCOUNT_A}#tokentxns`,
    });

    act(() => result.current.flow.finish());
    expect(result.current.flow.flow).toBeNull();
  });

  it("钱包拒签 ⇒ Flow 结束，不留进度", async () => {
    mocks.executeWithdraw.mockRejectedValue(Object.assign(new Error("rejected"), { code: 4001 }));
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });

    act(() => result.current.withdraw.mutate(VARS));
    await waitFor(() => expect(result.current.withdraw.isError).toBe(true));
    expect(withdrawDestinationMemoryStore.getState().lastDestinations).toEqual({});
    expect(result.current.flow.flow).toBeNull();
  });

  it("HL 明确拒绝（提交前失败）⇒ Flow 结束，不进 processing", async () => {
    mocks.executeWithdraw.mockRejectedValue(
      new WithdrawWriteError("rejected", "Insufficient balance for withdrawal"),
    );
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });

    act(() => result.current.withdraw.mutate(VARS));
    await waitFor(() => expect(result.current.withdraw.isError).toBe(true));
    expect(result.current.flow.flow).toBeNull();
  });

  it("分离账户双签：每一签都能读到当前步骤；第二签被拒 ⇒ Flow 结束", async () => {
    let rejectSecond: () => void = () => undefined;
    let signFirst: () => void = () => undefined;
    mocks.executeWithdraw.mockImplementation(
      async ({ onProgress }: { onProgress: (progress: unknown) => void }) => {
        onProgress({ phase: "transfer", step: 1, total: 2 });
        await new Promise<void>((resolve) => {
          signFirst = resolve;
        });
        onProgress({ phase: "withdraw", step: 2, total: 2 });
        await new Promise<void>((_resolve, reject) => {
          rejectSecond = () =>
            reject(
              new WithdrawWriteError("preDispatch", "User rejected the request", {
                cause: Object.assign(new Error("rejected"), { code: 4001 }),
                settledSpotToPerpUsdc: "7",
              }),
            );
        });
      },
    );
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });

    act(() => result.current.withdraw.mutate({ ...VARS, isUnified: false }));
    await waitFor(() =>
      expect(result.current.flow.flow?.signingStep).toEqual({
        phase: "transfer",
        step: 1,
        total: 2,
      }),
    );
    expect(result.current.flow.flow?.phase).toBe("signing");

    await act(async () => signFirst());
    await waitFor(() =>
      expect(result.current.flow.flow?.signingStep).toEqual({
        phase: "withdraw",
        step: 2,
        total: 2,
      }),
    );

    await act(async () => rejectSecond());
    await waitFor(() => expect(result.current.withdraw.isError).toBe(true));
    expect(result.current.flow.flow).toBeNull();
  });

  it("分离账户双签：签名步骤随执行计划推进，提现 nonce 取第二签", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.executeWithdraw.mockImplementation(
      async ({
        exchange,
        onProgress,
      }: {
        exchange: { nonceManager: () => number };
        onProgress: (progress: unknown) => void;
      }) => {
        onProgress({ phase: "transfer", step: 1, total: 2 });
        mocks.nextNonce = CCTP_NONCE - 5_000;
        exchange.nonceManager();
        onProgress({ phase: "withdraw", step: 2, total: 2 });
        mocks.nextNonce = CCTP_NONCE;
        exchange.nonceManager();
        return { amountUsdc: "7", spotToPerpUsdc: "7" };
      },
    );
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submit(result);

    arrivals.records.push(cctpArrival(Date.now()));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.cctp);
    });
    expect(result.current.flow.flow?.phase).toBe("arrived");
  });
});

describe("useWithdrawalFlow — 目的地址 ≠ master（ADR-0160）", () => {
  it("提交到目的地址；回执按 master 账本取 hash；到账盯目的地址；HL 历史链接仍指 master", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    acceptWithNonce(CCTP_NONCE);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    act(() => result.current.withdraw.mutate({ ...VARS, destination: DESTINATION }));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("processing"));

    expect(mocks.executeWithdraw).toHaveBeenCalledWith(
      expect.objectContaining({ destination: DESTINATION }),
    );
    // 被接受后记住本账户上次用过的目的地址，下次预填。
    expect(withdrawDestinationMemoryStore.getState().lastDestinations[`testnet:${ACCOUNT_A}`]).toBe(
      DESTINATION,
    );
    expect(result.current.flow.flow).toMatchObject({
      destination: DESTINATION,
      hlHistoryUrl: `https://app.hyperliquid-testnet.xyz/explorer/address/${ACCOUNT_A}`,
    });
    await waitFor(() =>
      expect(arrivals.source.read).toHaveBeenCalledWith(
        expect.objectContaining({ master: ACCOUNT_A, destination: DESTINATION }),
      ),
    );

    act(() => ledger.push([cctpLedgerSend(Date.now())]));
    await waitFor(() => expect(result.current.flow.flow?.hlTxHash).toBe(CCTP_LEDGER_HASH));

    // 给 master 的入账不是本笔；给目的地址的才是。
    arrivals.records.push(cctpArrival(Date.now()));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.cctp);
    });
    expect(result.current.flow.flow?.phase).toBe("processing");

    arrivals.records.push({
      ...cctpArrival(Date.now()),
      recipient: DESTINATION,
      claimKey: `${CCTP_ARB_TX}:20`,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.cctp);
    });
    expect(result.current.flow.flow).toMatchObject({
      phase: "arrived",
      targetTxHash: CCTP_ARB_TX,
      destinationExplorerUrl: `https://sepolia.arbiscan.io/address/${DESTINATION}#tokentxns`,
    });
  });
});

describe("useWithdraw — 执行层复查目的地（SIGLA-1398 包 B）", () => {
  it.each([
    ["零地址", "0x0000000000000000000000000000000000000000"],
    ["HyperCore system address", "0x2000000000000000000000000000000000000000"],
    ["大小写混排但 checksum 错", "0xAb5801a7d398351b8be11c439e05c5b3259aec9B"],
  ])("%s ⇒ preDispatch，不进执行器", async (_label, destination) => {
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });

    await act(async () => {
      result.current.withdraw.mutate({ ...VARS, destination: destination as Address });
    });
    await waitFor(() => expect(result.current.withdraw.isError).toBe(true));

    expect((result.current.withdraw.error as WithdrawWriteError).kind).toBe("preDispatch");
    expect(mocks.executeWithdraw).not.toHaveBeenCalled();
  });
});

describe("useWithdraw — 只记住用户自填的目的地址（ADR-0160）", () => {
  it("目的地 = master（外部钱包固定 / 内嵌钱包过渡期）⇒ 不记，免得日后给内嵌用户预填内嵌 master", async () => {
    acceptWithNonce(CCTP_NONCE);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submit(result);
    expect(withdrawDestinationMemoryStore.getState().lastDestinations).toEqual({});
  });
});

describe("useWithdrawalFlow — 回归：到账只看目标链", () => {
  it("HyperCore 已扣款（账本出账已到）但 Arbitrum 未入账 ⇒ 保持 processing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    acceptWithNonce(CCTP_NONCE);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submit(result);

    act(() => ledger.push([cctpLedgerSend(Date.now())]));
    // 链上只有无关入账：别人的、提交前的旧入账。
    arrivals.records.push(
      { ...cctpArrival(Date.now()), recipient: ACCOUNT_B },
      { ...cctpArrival(Date.now() - 3_600_000), claimKey: "0xold:1" },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.cctp * 3);
    });

    expect(result.current.flow.flow).toMatchObject({
      phase: "processing",
      hlTxHash: CCTP_LEDGER_HASH,
      targetTxHash: null,
    });
  });
});

describe("useWithdrawalFlow — HL 交易 hash 不只靠 WS", () => {
  it("接受时账本还没有条目、WS 也没推：之后的 HTTP 补查补上 HL 链接", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    acceptWithNonce(CCTP_NONCE);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submit(result);
    expect(result.current.flow.flow?.hlTxHash).toBeNull();

    ledger.backfill.push(cctpLedgerSend(Date.now()));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(result.current.flow.flow?.hlTxHash).toBe(CCTP_LEDGER_HASH);
  });
});

describe("useWithdrawalFlow — slow（按路线阈值）", () => {
  it("Legacy：超 10 分钟派生 slow，之后 FinalizedWithdrawal 入账仍转 arrived", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    acceptWithNonce(LEGACY_NONCE, "6");
    const { result } = renderHook(() => useHost(ACCOUNT_A, LEGACY_ROUTE), { wrapper });
    act(() => result.current.withdraw.mutate({ ...VARS, amountUsdc: "6" }));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("processing"));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600_001);
    });
    expect(result.current.flow.flow?.phase).toBe("slow");

    arrivals.records.push({
      routeId: "legacy-bridge",
      txHash: LEGACY_ARB_TX,
      claimKey: `${LEGACY_ARB_TX}:21`,
      recipient: ACCOUNT_A,
      amount: "5",
      nonce: `${LEGACY_NONCE}000`,
      time: Date.now(),
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.cctp);
    });
    expect(result.current.flow.flow).toMatchObject({
      phase: "arrived",
      fee: { amount: "1", asset: "USDC" },
      arrivedAmount: "5",
      hlTxHash: null,
    });
  });
});

describe("useWithdrawalFlow — 结束跟踪（SIGLA-944）", () => {
  it("Legacy 等到账超 60 分钟才可结束：阈值前 endTracking 无效；结束后 Flow 消失、停止轮询，可再次提现", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    acceptWithNonce(LEGACY_NONCE, "6");
    const { result } = renderHook(() => useHost(ACCOUNT_A, LEGACY_ROUTE), { wrapper });
    act(() => result.current.withdraw.mutate({ ...VARS, amountUsdc: "6" }));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("processing"));
    expect(result.current.flow.flow?.canEndTracking).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600_001);
    });
    expect(result.current.flow.flow).toMatchObject({ phase: "slow", canEndTracking: false });
    act(() => result.current.flow.endTracking());
    expect(result.current.flow.flow?.phase).toBe("slow");

    // 跨过结束阈值那一刻派生时钟重渲染，不靠别的状态变化。
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_FLOW_END_TRACKING_AFTER_MS["legacy-bridge"]);
    });
    expect(result.current.flow.flow).toMatchObject({ phase: "slow", canEndTracking: true });

    act(() => result.current.flow.endTracking());
    expect(result.current.flow.flow).toBeNull();
    const readsAtEnd = vi.mocked(arrivals.source.read).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS["legacy-bridge"] * 3);
    });
    expect(arrivals.source.read).toHaveBeenCalledTimes(readsAtEnd);
    // 旧笔此后才到：store 里没有 Flow，到账事件无处可落，不会复活已结束的 Flow。
    const key = withdrawalFlowKey("testnet", ACCOUNT_A);
    act(() => {
      withdrawalFlowStore.getState().applyArrivals(key, [
        {
          routeId: "legacy-bridge",
          txHash: LEGACY_ARB_TX,
          claimKey: `${LEGACY_ARB_TX}:21`,
          recipient: ACCOUNT_A,
          amount: "5",
          nonce: `${LEGACY_NONCE}000`,
          time: Date.now(),
        },
      ]);
      withdrawalFlowStore.getState().dispatch(key, {
        type: "arrived",
        arrival: { txHash: LEGACY_ARB_TX, amount: "5", time: Date.now(), claimKey: "late" },
      });
    });
    expect(result.current.flow.flow).toBeNull();
    expect(withdrawalFlowStore.getState().flows[key]).toBeUndefined();

    act(() => result.current.withdraw.reset());
    act(() => result.current.withdraw.mutate({ ...VARS, amountUsdc: "6" }));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("processing"));
  });
});

describe("useWithdrawalFlow — 按账户 / 网络隔离、活过宿主卸载、持久化恢复", () => {
  it("账户 A 的 Flow 在账户 B 下不可见", async () => {
    acceptWithNonce(CCTP_NONCE);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submit(result);

    const other = renderHook(() => useWithdrawalFlow(ACCOUNT_B), { wrapper });
    expect(other.result.current.flow).toBeNull();
  });

  it("testnet 的 Flow 在 mainnet 下不可见", async () => {
    acceptWithNonce(CCTP_NONCE);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submit(result);

    const mainnet = renderHook(() => useWithdrawalFlow(ACCOUNT_A), {
      wrapper: wrapperOn("mainnet"),
    });
    expect(mainnet.result.current.flow).toBeNull();
  });

  it("宿主卸载后 Flow 仍在，重新挂载看到的是进度而不是空，并继续判到账", async () => {
    acceptWithNonce(CCTP_NONCE);
    const first = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submit(first.result);
    first.unmount();

    arrivals.records.push(cctpArrival(Date.now()));
    const second = renderHook(() => useWithdrawalFlow(ACCOUNT_A), { wrapper });
    expect(second.result.current.flow?.phase).toBe("processing");
    await waitFor(() => expect(second.result.current.flow?.phase).toBe("arrived"));
  });

  it("持久化后刷新能恢复；首轮补查到账本与目标链入账即 arrived 且带 HL 链接", async () => {
    const disk = new Map<string, string>();
    const storage: FundsDeviceStorage = {
      getItem: (name) => disk.get(name) ?? null,
      setItem: (name, value) => void disk.set(name, value),
      removeItem: (name) => void disk.delete(name),
    };
    await bindFundsDeviceStorage(storage);

    acceptWithNonce(CCTP_NONCE);
    const first = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submit(first.result);
    first.unmount();

    // 「刷新」：内存态清空，只剩磁盘（清内存会顺手回写，先留住磁盘快照再放回去）。
    const persisted = disk.get("funds-withdrawal-flow");
    expect(persisted).toContain(String(CCTP_NONCE));
    withdrawalFlowStore.setState({ flows: {}, claimedArrivals: {}, notSentKeys: {} });
    disk.set("funds-withdrawal-flow", persisted!);
    await withdrawalFlowStore.persist.rehydrate();

    ledger.backfill.push(cctpLedgerSend(Date.now()));
    arrivals.records.push(cctpArrival(Date.now()));
    const restored = renderHook(() => useWithdrawalFlow(ACCOUNT_A), { wrapper });
    await waitFor(() => expect(restored.result.current.flow?.phase).toBe("arrived"));
    await waitFor(() => expect(restored.result.current.flow?.hlTxHash).toBe(CCTP_LEDGER_HASH));
  });

  it("已认领的入账不被下一笔 Flow 复用", async () => {
    acceptWithNonce(CCTP_NONCE);
    arrivals.records.push(cctpArrival(Date.now()));
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    act(() => result.current.withdraw.mutate(VARS));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("arrived"));
    act(() => result.current.flow.finish());

    // 同一 nonce 的下一笔（极端情况）：已认领的那条入账不能再让它到账。
    await submit(result);
    await waitFor(() => expect(arrivals.source.read).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.flow.flow?.phase).toBe("processing");
  });

  it("signing 中的 Flow 不落盘（刷新后签名请求已随页面消失，不留僵尸）", async () => {
    const disk = new Map<string, string>();
    await bindFundsDeviceStorage({
      getItem: (name) => disk.get(name) ?? null,
      setItem: (name, value) => void disk.set(name, value),
      removeItem: (name) => void disk.delete(name),
    });
    mocks.executeWithdraw.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });

    act(() => result.current.withdraw.mutate(VARS));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("signing"));
    expect(disk.get("funds-withdrawal-flow")).not.toContain("signing");
  });
});

const CCTP_WINDOW_MS = WITHDRAWAL_CONFIRMING_WINDOW_MS.cctp;
const UNVERIFIED_AFTER_MS = CCTP_WINDOW_MS + WITHDRAWAL_CONFIRMING_GRACE_MS;

/** 假执行器：提现 action 取过 nonce（已签名、已 POST）后传输层断开 ⇒ 结果未知。 */
function failAmbiguouslyAfterNonce(nonce: number) {
  mocks.executeWithdraw.mockImplementation(
    async ({
      exchange,
      onProgress,
    }: {
      exchange: { nonceManager: () => number };
      onProgress: (progress: unknown) => void;
    }) => {
      onProgress({ phase: "withdraw", step: 1, total: 1 });
      mocks.nextNonce = nonce;
      exchange.nonceManager();
      throw new WithdrawWriteError("ambiguous", "fetch failed");
    },
  );
}

async function submitUnknown(result: { current: ReturnType<typeof useHost> }, vars = VARS) {
  act(() => result.current.withdraw.mutate(vars));
  await waitFor(() => expect(result.current.withdraw.isError).toBe(true));
}

describe("useWithdrawalFlowView — 只读投影（角落 toast 等旁观者用）", () => {
  it("与检测方读同一条 Flow；自身不做到账检测，检测方推进后同步看到 arrived", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    acceptWithNonce(CCTP_NONCE);
    const host = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submit(host.result);
    host.unmount();

    const view = renderHook(() => useWithdrawalFlowView(ACCOUNT_A), { wrapper });
    expect(view.result.current).toMatchObject({ phase: "processing", amount: "7" });

    // 链上已入账，但只挂旁观者：不轮询目标链，Flow 保持 processing。
    arrivals.records.push(cctpArrival(Date.now()));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.cctp * 2);
    });
    expect(view.result.current?.phase).toBe("processing");

    // 检测方（常驻的弹窗宿主）挂上 ⇒ 判到账，旁观者同步看到。
    renderHook(() => useWithdrawalFlow(ACCOUNT_A), { wrapper });
    await waitFor(() => expect(view.result.current?.phase).toBe("arrived"));
    expect(view.result.current?.arrivedAmount).toBe("6.8");
  });

  it("按账户 / 网络隔离：别的账户或网络下为 null", async () => {
    acceptWithNonce(CCTP_NONCE);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submit(result);

    expect(
      renderHook(() => useWithdrawalFlowView(ACCOUNT_B), { wrapper }).result.current,
    ).toBeNull();
    expect(
      renderHook(() => useWithdrawalFlowView(ACCOUNT_A), { wrapper: wrapperOn("mainnet") }).result
        .current,
    ).toBeNull();
  });
});

describe("useWithdrawalFlow — 结果未知 ⇒ confirming，由 HL 账本核实", () => {
  it("unknown ⇒ confirming（不结束 Flow）；WS 推来本笔出账 ⇒ processing 带 HL 链接，之后照常判到账", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nonce = Date.now();
    failAmbiguouslyAfterNonce(nonce);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submitUnknown(result);
    expect(result.current.flow.flow).toMatchObject({
      phase: "confirming",
      amount: "7",
      hlTxHash: null,
      hlHistoryUrl: `https://app.hyperliquid-testnet.xyz/explorer/address/${ACCOUNT_A}`,
    });

    act(() => ledger.push([cctpLedgerSend(Date.now(), nonce)]));
    expect(result.current.flow.flow).toMatchObject({
      phase: "processing",
      hlTxHash: CCTP_LEDGER_HASH,
    });

    arrivals.records.push({ ...cctpArrival(Date.now()), routeId: "cctp", nonce: String(nonce) });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.cctp);
    });
    expect(result.current.flow.flow?.phase).toBe("arrived");
  });

  it("WS 没推：账本补查能判定已发出", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nonce = Date.now();
    failAmbiguouslyAfterNonce(nonce);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submitUnknown(result);
    expect(result.current.flow.flow?.phase).toBe("confirming");

    ledger.backfill.push(cctpLedgerSend(nonce + 1_500, nonce));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_CONFIRMING_POLL_MS.cctp);
    });
    expect(result.current.flow.flow).toMatchObject({
      phase: "processing",
      hlTxHash: CCTP_LEDGER_HASH,
    });
  });

  it("核实窗口结束后的补查仍没有 ⇒ Flow 结束、notSent；下一笔发起即清除", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nonce = Date.now();
    failAmbiguouslyAfterNonce(nonce);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submitUnknown(result);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CCTP_WINDOW_MS / 2);
    });
    expect(result.current.flow.flow?.phase).toBe("confirming");
    expect(result.current.flow.notSent).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CCTP_WINDOW_MS / 2 + WITHDRAWAL_CONFIRMING_POLL_MS.cctp);
    });
    expect(result.current.flow.flow).toBeNull();
    expect(result.current.flow.notSent).toBe(true);

    mocks.executeWithdraw.mockReturnValue(new Promise(() => undefined));
    act(() => result.current.withdraw.mutate(VARS));
    await waitFor(() => expect(result.current.flow.flow?.phase).toBe("signing"));
    expect(result.current.flow.notSent).toBe(false);
  });

  it("dismissNotSent 后不再提示", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nonce = Date.now();
    failAmbiguouslyAfterNonce(nonce);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submitUnknown(result);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CCTP_WINDOW_MS + WITHDRAWAL_CONFIRMING_POLL_MS.cctp);
    });
    expect(result.current.flow.notSent).toBe(true);

    act(() => result.current.flow.dismissNotSent());
    expect(result.current.flow.notSent).toBe(false);
  });

  it("账本一直读不到：窗口 + 宽限到期 ⇒ unverified（不无限转圈）；后台照常核实，读到本笔出账仍转 processing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(ledger.source.read).mockRejectedValue(new Error("fetch failed"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const nonce = Date.now();
    failAmbiguouslyAfterNonce(nonce);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submitUnknown(result);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(UNVERIFIED_AFTER_MS - 5_000);
    });
    expect(result.current.flow.flow?.phase).toBe("confirming");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(result.current.flow.flow?.phase).toBe("unverified");
    expect(result.current.flow.notSent).toBe(false);

    vi.mocked(ledger.source.read).mockResolvedValue([cctpLedgerSend(nonce + 1_500, nonce)]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_CONFIRMING_POLL_MS.cctp);
    });
    expect(result.current.flow.flow?.phase).toBe("processing");
  });

  it("unverified 不能被用户 finish 掉：只有核实结论能结束 confirming", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(ledger.source.read).mockRejectedValue(new Error("fetch failed"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const nonce = Date.now();
    failAmbiguouslyAfterNonce(nonce);
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submitUnknown(result);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(UNVERIFIED_AFTER_MS + 1_000);
    });
    expect(result.current.flow.flow?.phase).toBe("unverified");

    act(() => result.current.flow.finish());
    expect(result.current.flow.flow?.phase).toBe("unverified");
  });

  it("Legacy：账本要等 finalize，窗口内目标链先入账 ⇒ 直接 arrived", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nonce = Date.now();
    failAmbiguouslyAfterNonce(nonce);
    const { result } = renderHook(() => useHost(ACCOUNT_A, LEGACY_ROUTE), { wrapper });
    await submitUnknown(result, { ...VARS, amountUsdc: "6" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(result.current.flow.flow?.phase).toBe("confirming");

    arrivals.records.push({
      routeId: "legacy-bridge",
      txHash: LEGACY_ARB_TX,
      claimKey: `${LEGACY_ARB_TX}:21`,
      recipient: ACCOUNT_A,
      amount: "5",
      nonce: `${nonce}000`,
      time: nonce + 216_000,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WITHDRAWAL_ARRIVAL_POLL_MS.cctp);
    });
    expect(result.current.flow.flow).toMatchObject({ phase: "arrived", arrivedAmount: "5" });
  });

  it("分离账户第一腿（划转）结果未知：提现 action 还没发 ⇒ Flow 结束，不进 confirming", async () => {
    mocks.executeWithdraw.mockImplementation(
      async ({
        exchange,
        onProgress,
      }: {
        exchange: { nonceManager: () => number };
        onProgress: (progress: unknown) => void;
      }) => {
        onProgress({ phase: "transfer", step: 1, total: 2 });
        mocks.nextNonce = CCTP_NONCE;
        exchange.nonceManager();
        throw new WithdrawWriteError("ambiguous", "fetch failed");
      },
    );
    const { result } = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submitUnknown(result, { ...VARS, isUnified: false });
    expect(result.current.flow.flow).toBeNull();
    expect(result.current.flow.notSent).toBe(false);
  });

  it("confirming 落盘：刷新后继续核实，补查命中 ⇒ processing", async () => {
    const disk = new Map<string, string>();
    await bindFundsDeviceStorage({
      getItem: (name) => disk.get(name) ?? null,
      setItem: (name, value) => void disk.set(name, value),
      removeItem: (name) => void disk.delete(name),
    });
    const nonce = Date.now();
    failAmbiguouslyAfterNonce(nonce);
    const first = renderHook(() => useHost(ACCOUNT_A), { wrapper });
    await submitUnknown(first.result);
    expect(first.result.current.flow.flow?.phase).toBe("confirming");
    first.unmount();

    const persisted = disk.get("funds-withdrawal-flow");
    expect(persisted).toContain("confirming");
    withdrawalFlowStore.setState({ flows: {}, claimedArrivals: {}, notSentKeys: {} });
    disk.set("funds-withdrawal-flow", persisted!);
    await withdrawalFlowStore.persist.rehydrate();

    ledger.backfill.push(cctpLedgerSend(nonce + 1_500, nonce));
    const restored = renderHook(() => useWithdrawalFlow(ACCOUNT_A), { wrapper });
    await waitFor(() => expect(restored.result.current.flow?.phase).toBe("processing"));
    expect(restored.result.current.flow?.hlTxHash).toBe(CCTP_LEDGER_HASH);
  });
});
