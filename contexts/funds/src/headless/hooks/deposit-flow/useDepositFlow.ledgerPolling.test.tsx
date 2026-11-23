// @vitest-environment jsdom
/**
 * 回归（SIGLA-953）：WS 推送丢失时 Deposit Flow 仍能靠定时补查到账。
 * testnet 实测：CCTP 2 USDC 提交后约 9 s 入账本（扣 0.2 fee 后 1.8），挂载时那次补查早于入账，
 * WS 增量没送达，旧实现永久停在 slow。
 */
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { NetworkConfig, type Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { FundsLedgerEntry } from "../../../domain/ledger/FundsLedgerEntry";
import { createDefaultFundsIo } from "../../providers/fundsIo";
import type { FundsLedgerSource } from "../../providers/fundsRuntime";
import { fundsRuntimeSlot } from "../../providers/fundsRuntimeSlot";
import { depositFlowKey, depositFlowStore } from "../../stores/depositFlowStore";
import { useDepositFlow } from "./useDepositFlow";

vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useAccountMode: () => ({ data: "unifiedAccount" }),
}));

const ACCOUNT: Address = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const CCTP_TX = "0xbe08f1083f84922d6c898ee229ae18709c7ae04951acb4e38799dc79f68c2312";
// 未锁网的 NetworkConfig：沿用原单例的缺省网络（mainnet），断言依赖它。
const platform = createTestPlatformRuntime({ network: new NetworkConfig(null) });
const { network } = platform;

/** WS 永远不推；`read` 回 `backfill` 当下的快照。 */
const backfill: FundsLedgerEntry[] = [];
const ledger: FundsLedgerSource = {
  subscribe: () => () => undefined,
  read: vi.fn(async () => [...backfill]),
};

function wrapper({ children }: PropsWithChildren) {
  return createElement(
    QueryClientProvider,
    { client: new QueryClient() },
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

function startCctpFlow(): void {
  depositFlowStore.getState().recordSubmitted(
    depositFlowKey(network.getCurrentNetwork(), ACCOUNT),
    {
      amount: "2",
      asset: "USDC",
      sourceNetwork: "arbitrum",
      routeId: "cctp",
      origin: "wallet",
      maxFeeUsdc: "0.2",
      coreSystemAddress: null,
    },
    { txHash: CCTP_TX, submittedAt: Date.now() },
  );
}

/** CoreDepositWallet → 本账户的 USDC send（扣 Circle fee 后金额）。 */
function cctpCredit(time: number): FundsLedgerEntry {
  return {
    time,
    hash: "0x13682c8dcfe9974714e1042aced1ce0000a344736aecb619b730d7e08eed7131",
    delta: {
      type: "send",
      user: network.getCoreDepositWalletAddress(),
      destination: ACCOUNT,
      token: "USDC",
      amount: "1.8",
      nonce: null,
      nativeTokenFee: null,
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  backfill.length = 0;
  vi.mocked(ledger.read).mockClear();
  depositFlowStore.setState({ flows: {}, consumedLedgerHashes: {} });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useDepositFlow — WS 推送丢失仍能到账（SIGLA-953）", () => {
  it("首次补查早于入账 ⇒ 定时补查读到入账即 credited", async () => {
    startCctpFlow();
    const { result } = renderHook(() => useDepositFlow(ACCOUNT), { wrapper });
    await waitFor(() => expect(ledger.read).toHaveBeenCalledTimes(1));
    expect(result.current.flow?.phase).toBe("crediting");

    backfill.push(cctpCredit(Date.now() + 9_000));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(result.current.flow).toMatchObject({ phase: "credited", creditedAmount: "1.8" });
  });

  it("进入 slow 后照常补查：超过 slow 阈值才入账也能 credited", async () => {
    startCctpFlow();
    const { result } = renderHook(() => useDepositFlow(ACCOUNT), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180_001);
    });
    expect(result.current.flow?.phase).toBe("slow");

    backfill.push(cctpCredit(Date.now()));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(result.current.flow?.phase).toBe("credited");
  });

  it("到账后停止补查", async () => {
    startCctpFlow();
    backfill.push(cctpCredit(Date.now()));
    const { result } = renderHook(() => useDepositFlow(ACCOUNT), { wrapper });
    await waitFor(() => expect(result.current.flow?.phase).toBe("credited"));

    const reads = vi.mocked(ledger.read).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(ledger.read).toHaveBeenCalledTimes(reads);
  });
});
