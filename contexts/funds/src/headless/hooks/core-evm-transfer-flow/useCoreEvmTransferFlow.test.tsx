// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address, Network } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type {
  CoreEvmTransferFlowAsset,
  CoreEvmTransferFlowIntent,
} from "../../../domain/core-evm-transfer-flow/CoreEvmTransferFlow";
import type { CoreEvmTransferSystemTxRecord } from "../../../domain/core-evm-transfer-flow/coreEvmTransferMatch";
import type { FundsLedgerEntry } from "../../../domain/ledger/FundsLedgerEntry";
import { createDefaultFundsIo } from "../../providers/fundsIo";
import type { CoreEvmTransferArrivalSource, FundsLedgerSource } from "../../providers/fundsRuntime";
import { fundsRuntimeSlot } from "../../providers/fundsRuntimeSlot";
import {
  coreEvmTransferFlowKey,
  coreEvmTransferFlowStore,
} from "../../stores/coreEvmTransferFlowStore";
import { useCoreEvmTransferFlow, useCoreEvmTransferFlowWatch } from "./useCoreEvmTransferFlow";

// 样本见 docs/spikes/hl-core-evm-transfer-system-tx/FINDINGS.md（testnet 2026-11-03）。
const MASTER: Address = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const PURR: CoreEvmTransferFlowAsset = {
  name: "PURR",
  displayName: "PURR",
  tokenIndex: 1,
  kind: "erc20",
  systemAddress: "0x2000000000000000000000000000000000000001",
  linkedContract: "0xa9056c15938f9aff34cd497c722ce33db0c2fd57",
  evmWeiDecimals: 18,
};
const PURR_SYSTEM_TX = "0x7bc205f43df9a1d5c7bc0aa1e7f78096c790d13d7681e66bf55d7c1b979597fe";
const PURR_LEDGER_HASH = "0x57385bc606a9a53d58b2042d42c3aa00007373aba1acc40ffb010718c5ad7f27";
const EVM_TX = "0xb67b31e05308820d0f661216933e7faaeec4712de6b8f5a8ee5d10bd08400337";

const NETWORK = {
  getCurrentNetwork: (): Network => "testnet",
  getExplorerTxUrl: (hash: string) => `https://app.hyperliquid-testnet.xyz/explorer/tx/${hash}`,
  getExplorerAddressUrl: (address: Address) =>
    `https://app.hyperliquid-testnet.xyz/explorer/address/${address}`,
};
const platform = createTestPlatformRuntime({ network: NETWORK as never });

const key = coreEvmTransferFlowKey("testnet", MASTER);
const records: CoreEvmTransferSystemTxRecord[] = [];
const backfill: FundsLedgerEntry[] = [];
let receipt: (status: "success" | "reverted") => void = () => undefined;
const arrivals: CoreEvmTransferArrivalSource = { read: vi.fn(async () => [...records]) };
const ledger: FundsLedgerSource = {
  subscribe: () => () => undefined,
  read: vi.fn(async () => [...backfill]),
};
let queryClient: QueryClient;

function wrapper({ children }: PropsWithChildren) {
  return createElement(
    QueryClientProvider,
    { client: queryClient },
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
            coreEvmTransferArrivals: arrivals,
            depositSourceReceipts: {
              wait: () =>
                new Promise<"success" | "reverted">((resolve) => {
                  receipt = resolve;
                }),
            },
          }),
        ],
      },
      children,
    ),
  );
}

function host() {
  return renderHook(
    () => {
      useCoreEvmTransferFlowWatch(MASTER);
      return useCoreEvmTransferFlow(MASTER);
    },
    { wrapper },
  );
}

function start(direction: CoreEvmTransferFlowIntent["direction"], amount: string) {
  const store = coreEvmTransferFlowStore.getState();
  store.begin(key, { direction, asset: PURR, amount, master: MASTER });
  store.dispatch(key, {
    type: "submitted",
    evmTxHash: direction === "evmToCore" ? EVM_TX : null,
    submittedAt: Date.now(),
  });
}

beforeEach(() => {
  coreEvmTransferFlowStore.setState({ flows: {}, claimedArrivals: {} });
  records.length = 0;
  backfill.length = 0;
  queryClient = new QueryClient();
  vi.clearAllMocks();
});

describe("useCoreEvmTransferFlowWatch", () => {
  it("Spot→EVM: claims the system tx and invalidates the HyperEVM balances", async () => {
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    start("coreToEvm", "1");
    records.push({
      txHash: PURR_SYSTEM_TX,
      from: PURR.systemAddress,
      recipient: MASTER,
      amount: "1",
      time: Date.now(),
      check: "clear",
    });
    const { result } = host();

    await waitFor(() => expect(result.current.flow?.phase).toBe("arrived"));
    expect(result.current.flow).toMatchObject({
      arrivalTxHash: PURR_SYSTEM_TX,
      // system tx 在浏览器上打不开（ADR-0159 决策 10）。
      arrivalTxUrl: null,
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["funds", "core-evm", "balances"] });
    expect(arrivals.read).toHaveBeenCalledWith(
      expect.objectContaining({ master: MASTER, asset: PURR }),
    );
  });

  it("Spot→EVM: a system tx whose re-simulation reverts ends as unverified", async () => {
    start("coreToEvm", "1");
    records.push({
      txHash: PURR_SYSTEM_TX,
      from: PURR.systemAddress,
      recipient: MASTER,
      amount: "1",
      time: Date.now(),
      check: "reverts",
    });
    const { result } = host();

    await waitFor(() => expect(result.current.flow?.phase).toBe("unverified"));
    expect(result.current.flow?.arrivalTxHash).toBe(PURR_SYSTEM_TX);
    act(() => result.current.finish());
    expect(result.current.flow).toBeNull();
  });

  it("EVM→Spot: a reverted user tx fails the flow for good", async () => {
    start("evmToCore", "0.5");
    const { result } = host();
    await waitFor(() => expect(result.current.flow?.phase).toBe("processing"));

    act(() => receipt("reverted"));

    await waitFor(() => expect(result.current.flow?.phase).toBe("failed"));
    expect(result.current.flow?.evmTxHash).toBe(EVM_TX);
  });

  it("EVM→Spot: the ledger spotTransfer from the system address is the arrival", async () => {
    start("evmToCore", "0.5");
    backfill.push({
      time: Date.now(),
      hash: PURR_LEDGER_HASH,
      delta: {
        type: "spotTransfer",
        token: "PURR",
        amount: "0.5",
        user: PURR.systemAddress,
        destination: MASTER,
      },
    });
    const { result } = host();

    await waitFor(() => expect(result.current.flow?.phase).toBe("arrived"));
    expect(result.current.flow?.arrivalTxUrl).toBe(NETWORK.getExplorerTxUrl(PURR_LEDGER_HASH));
    expect(arrivals.read).not.toHaveBeenCalled();
  });

  it("survives the dialog: the flow is read from the store, not from a component", async () => {
    start("coreToEvm", "1");
    const first = host();
    await waitFor(() => expect(first.result.current.flow?.phase).toBe("processing"));
    first.unmount();

    const reopened = renderHook(() => useCoreEvmTransferFlow(MASTER), { wrapper });
    expect(reopened.result.current.flow).toMatchObject({
      phase: "processing",
      direction: "coreToEvm",
      amount: "1",
    });
  });
});
