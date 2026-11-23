// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, asAddress, type Address } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import type { VaultsRuntimeDeps } from "../providers/vaultsRuntime";
import { VaultsRuntimeProvider } from "../providers/VaultsRuntimeProvider";
import { useVaultDiscovery } from "./useVaultDiscovery";

const VAULT_ADDRESS = asAddress("0x49d05977597b22e3c73d654c351adde9d9920e18");
const USER_A = asAddress("0x0000000000000000000000000000000000000001");
const USER_B = asAddress("0x0000000000000000000000000000000000000002");

const mocks = vi.hoisted(() => ({
  getUserVaultEquities: vi.fn(),
  getVaultDetails: vi.fn(),
  fetch: vi.fn(),
}));

const vaultsRuntimeDeps = {
  infoClient: {
    userVaultEquities: mocks.getUserVaultEquities,
    vaultDetails: mocks.getVaultDetails,
    userNonFundingLedgerUpdates: vi.fn(),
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

const vaultStatsRow = {
  apr: 0.5,
  pnls: [],
  summary: {
    name: "Test Vault",
    vaultAddress: VAULT_ADDRESS,
    leader: VAULT_ADDRESS,
    tvl: "1000",
    isClosed: false,
    relationship: { type: "normal" },
    createTimeMillis: Date.now(),
  },
};

function createQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { readonly children: ReactNode }): React.ReactElement {
    return (
      <VaultsRuntimeProvider deps={vaultsRuntimeDeps}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </VaultsRuntimeProvider>
    );
  };
}

describe("useVaultDiscovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetch.mockResolvedValue(Response.json([vaultStatsRow]));
    mocks.getUserVaultEquities.mockResolvedValue([
      { vaultAddress: VAULT_ADDRESS, equity: "25", lockedUntilTimestamp: 0 },
    ]);
    vi.stubGlobal("fetch", mocks.fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("user 从 undefined 到地址：stats 只拉一次，equities 在地址到位后拉一次", async () => {
    const queryClient = createQueryClient();
    const { result, rerender } = renderHook(
      ({ user }: { readonly user: Address | undefined }) =>
        useVaultDiscovery(user, ACTIVE_MARKET_DATA_DEMAND),
      {
        wrapper: createWrapper(queryClient),
        initialProps: { user: undefined as Address | undefined },
      },
    );

    await waitFor(() => expect(result.current.data).not.toBeUndefined());
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.getUserVaultEquities).not.toHaveBeenCalled();

    rerender({ user: USER_A });

    await waitFor(() => expect(result.current.data?.[0]?.yourDepositUsd).toBe("25"));
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.getUserVaultEquities).toHaveBeenCalledOnce();
    expect(mocks.getUserVaultEquities).toHaveBeenCalledWith({ user: USER_A });
  });

  it("换号（地址 A → B）不重调 stats", async () => {
    const queryClient = createQueryClient();
    const { result, rerender } = renderHook(
      ({ user }: { readonly user: Address }) => useVaultDiscovery(user, ACTIVE_MARKET_DATA_DEMAND),
      { wrapper: createWrapper(queryClient), initialProps: { user: USER_A } },
    );

    await waitFor(() => expect(result.current.data).not.toBeUndefined());
    expect(mocks.fetch).toHaveBeenCalledOnce();

    rerender({ user: USER_B });

    await waitFor(() => expect(mocks.getUserVaultEquities).toHaveBeenCalledWith({ user: USER_B }));
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it("equities 失败时列表仍出（降级为无存款），不进 error 态；stats 失败才进 error 态", async () => {
    mocks.getUserVaultEquities.mockRejectedValue(new Error("equities unavailable"));
    const queryClient = createQueryClient();

    const { result } = renderHook(() => useVaultDiscovery(USER_A, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => expect(result.current.data).not.toBeUndefined());
    expect(result.current.isError).toBe(false);
    expect(result.current.data?.[0]).toMatchObject({ yourDepositUsd: "0" });

    mocks.fetch.mockRejectedValue(new Error("stats-data unavailable"));
    const { result: failingResult } = renderHook(
      () => useVaultDiscovery(USER_A, ACTIVE_MARKET_DATA_DEMAND),
      { wrapper: createWrapper(createQueryClient()) },
    );

    await waitFor(() => expect(failingResult.current.isError).toBe(true));
  });
});
