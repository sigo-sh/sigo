import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { asAddress, type Address } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import type { VaultsRuntimeDeps } from "../providers/vaultsRuntime";
import { VaultsRuntimeProvider } from "../providers/VaultsRuntimeProvider";
import { useVaultLedgerUpdates } from "./useVaultLedgerUpdates";

const PARENT = asAddress("0xdfc24b077bc1425ad1dea75bcb6f8158e10df303");
const C1 = asAddress("0x010461c14e146ac35fe42271bdc1134ee31c703a");
const C2 = asAddress("0x31ca8395cf837de08b24da3f660e77761dfb974b");
const HLP = { id: PARENT, componentVaultAddresses: [C1, C2] };

function setup() {
  // wire 形状由本 hook 的 ACL 自己解码（含不成形 wire），替身按 `unknown` 返回；runtime 另一处
  // （VaultsInfoRepository）把同一端点声明成已成形的 wire，故注入时收窄一次。
  const ledger = vi.fn(
    async (_params: {
      readonly user: Address;
      readonly startTime?: number;
      readonly endTime?: number | null;
    }): Promise<unknown> => [],
  );
  const deps = {
    infoClient: {
      userVaultEquities: vi.fn(),
      vaultDetails: vi.fn(),
      userNonFundingLedgerUpdates:
        ledger as VaultsRuntimeDeps["infoClient"]["userNonFundingLedgerUpdates"],
      clearinghouseState: vi.fn(),
      spotClearinghouseState: vi.fn(),
      historicalOrders: vi.fn(),
      twapHistory: vi.fn(),
      frontendOpenOrders: vi.fn(),
      userTwapSliceFills: vi.fn(),
      userFills: vi.fn(),
      userFunding: vi.fn(),
    },
    network: "testnet",
    ...new FakeSubscriptionClient().realtime(),
  } satisfies VaultsRuntimeDeps;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { readonly children: ReactNode }): React.ReactElement {
    return (
      <VaultsRuntimeProvider deps={deps}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </VaultsRuntimeProvider>
    );
  }
  return { deps: { infoClient: { userNonFundingLedgerUpdates: ledger } }, Wrapper };
}

describe("useVaultLedgerUpdates", () => {
  const DAY = 86_400_000;
  const NOW = 1_791_172_554_000; // 2026-10-05T05:55:54Z
  const DEPOSITOR = asAddress("0xd129836a243bab3ac83a3b07b1a5528a5e199b2c");
  const hash = (seed: number) => `0x${seed.toString(16).padStart(64, "0")}`;
  const deposit = (time: number, usdc: string, vault: Address = PARENT, seed = time) => ({
    time,
    hash: hash(seed),
    delta: { type: "vaultDeposit", vault, usdc },
  });

  it("选中才取数；只读 vault 自身账本（不并 Component Vault）；账本不满一页即一次读到创建那条", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const { Wrapper, deps } = setup();
    deps.infoClient.userNonFundingLedgerUpdates.mockImplementation(async () => [
      {
        time: 1,
        hash: hash(1),
        delta: { type: "vaultCreate", vault: PARENT, usdc: "290000.0", fee: "10000.0" },
      },
      deposit(2, "14.303909"),
      { time: 3, hash: hash(3), delta: { type: "deposit", usdc: "5.0" } },
      {
        time: 4,
        hash: hash(4),
        delta: {
          type: "vaultWithdraw",
          vault: PARENT,
          user: DEPOSITOR,
          requestedUsd: "125074.47",
          commission: "2229.287195",
          closingCost: "0.0",
          basis: "100000.0",
          netWithdrawnUsd: "122845.182805",
        },
      },
    ]);
    const { result, rerender } = renderHook(
      ({ enabled }: { readonly enabled: boolean }) => useVaultLedgerUpdates(HLP, { enabled }),
      { wrapper: Wrapper, initialProps: { enabled: false } },
    );
    expect(deps.infoClient.userNonFundingLedgerUpdates).not.toHaveBeenCalled();

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.rows).toHaveLength(3));
    vi.useRealTimers();

    expect(deps.infoClient.userNonFundingLedgerUpdates).toHaveBeenCalledOnce();
    expect(deps.infoClient.userNonFundingLedgerUpdates).toHaveBeenCalledWith({
      user: PARENT,
      startTime: 0,
      endTime: NOW,
    });
    expect(result.current.rows.map((row) => [row.kind, row.valueChange.toFixed()])).toEqual([
      ["vaultWithdraw", "-125074.47"],
      ["vaultDeposit", "14.303909"],
      ["vaultCreate", "290000"],
    ]);
  });

  it("账本满页（被 HL 从新端截断）⇒ 从现在起反向 1 天 / 2 天… 回看，凑齐一页即停；Parent → Component 划转记为流出", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const { Wrapper, deps } = setup();
    const page = (from: number, count: number) =>
      Array.from({ length: count }, (_, index) => deposit(from + index, "1", PARENT, from + index));
    deps.infoClient.userNonFundingLedgerUpdates.mockImplementation(
      async ({ startTime }: { readonly startTime?: number }) => {
        // 整段历史：最旧的 2000 条（几个月前）。
        if (startTime === 0) return page(1_000, 2000);
        // 最近 1 天：1200 条，含一笔 Parent 存往 Component 的划转。
        if (startTime === NOW - DAY + 1)
          return [...page(NOW - DAY + 10, 1199), deposit(NOW - 5, "30085.29137", C2, 7)];
        // 再往前 2 天：900 条（不满页）⇒ 凑够 2000 停。
        if (startTime === NOW - 3 * DAY + 1) return page(NOW - 3 * DAY + 10, 900);
        throw new Error(`unexpected window ${String(startTime)}`);
      },
    );
    const { result } = renderHook(() => useVaultLedgerUpdates(HLP, { enabled: true }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    vi.useRealTimers();

    expect(result.current.isError).toBe(false);
    expect(deps.infoClient.userNonFundingLedgerUpdates).toHaveBeenCalledTimes(3);
    expect(result.current.rows).toHaveLength(2100);
    expect(result.current.rows[0]?.valueChange.toFixed()).toBe("-30085.29137");
    expect(result.current.rows.every((row) => row.time > NOW - 3 * DAY)).toBe(true);
  });

  it("窗口内满页：从页尾时间本身续读，重叠行去重", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const { Wrapper, deps } = setup();
    const page = (from: number, count: number) =>
      Array.from({ length: count }, (_, index) => deposit(from + index, "1", PARENT, from + index));
    deps.infoClient.userNonFundingLedgerUpdates.mockImplementation(
      async ({ startTime }: { readonly startTime?: number }) => {
        if (startTime === 0) return page(1_000, 2000);
        if (startTime === NOW - DAY + 1) return page(NOW - DAY + 1, 2000);
        // 续页从上一页末条（NOW - DAY + 2000）本身开始：那条重读一次。
        if (startTime === NOW - DAY + 2000) return page(NOW - DAY + 2000, 50);
        throw new Error(`unexpected window ${String(startTime)}`);
      },
    );
    const { result } = renderHook(() => useVaultLedgerUpdates(HLP, { enabled: true }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    vi.useRealTimers();

    expect(deps.infoClient.userNonFundingLedgerUpdates).toHaveBeenCalledTimes(3);
    expect(result.current.rows).toHaveLength(2049);
    expect(new Set(result.current.rows.map((row) => row.id)).size).toBe(2049);
  });

  it("账本不成形 ⇒ isError（不把失败伪装成空表）", async () => {
    const { Wrapper, deps } = setup();
    deps.infoClient.userNonFundingLedgerUpdates.mockImplementation(async () => ({ error: "x" }));
    const { result } = renderHook(() => useVaultLedgerUpdates(HLP, { enabled: true }), {
      wrapper: Wrapper,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.rows).toEqual([]);
  });
});
