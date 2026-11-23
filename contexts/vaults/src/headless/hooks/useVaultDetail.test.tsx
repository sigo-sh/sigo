// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import type { RawVaultDetail } from "../../application/vaultDetailMapper";
import type { VaultsRuntimeDeps } from "../providers/vaultsRuntime";
import { VaultsRuntimeProvider } from "../providers/VaultsRuntimeProvider";
import { useVaultDetail } from "./useVaultDetail";

const CRAZY_FRANCK_ADDRESS = asAddress("0x49d05977597b22e3c73d654c351adde9d9920e18");
const USER_ADDRESS = asAddress("0x0000000000000000000000000000000000000001");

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

const crazyFranckRawDetail: RawVaultDetail = {
  name: "Crazy Franck",
  vaultAddress: CRAZY_FRANCK_ADDRESS,
  leader: "0x8401000000000000000000000000000000008c46",
  description: "",
  portfolio: [["allTime", { accountValueHistory: [[1, "200000.2500"]], pnlHistory: [], vlm: "0" }]],
  apr: 1.8138,
  followerState: null,
  leaderFraction: 0.1,
  leaderCommission: 0.1,
  followers: [],
  maxDistributable: 62380,
  maxWithdrawable: 0,
  isClosed: false,
  relationship: { type: "normal" },
  allowDeposits: true,
  alwaysCloseOnWithdraw: false,
};

/** stats-data wire 行：与列表同源的 `summary.tvl`。 */
const crazyFranckStatsRow = {
  apr: 1.8138,
  pnls: [],
  summary: {
    name: "Crazy Franck",
    vaultAddress: CRAZY_FRANCK_ADDRESS,
    leader: "0x8401000000000000000000000000000000008c46",
    tvl: "141845.12",
    isClosed: false,
    relationship: { type: "normal" },
    createTimeMillis: Date.now() - 10 * 24 * 60 * 60 * 1000,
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

describe("useVaultDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUserVaultEquities.mockRejectedValue(new Error("equities unavailable"));
    mocks.getVaultDetails.mockRejectedValue(new Error("vault details unavailable"));
    mocks.fetch.mockRejectedValue(new Error("stats-data unavailable"));
    vi.stubGlobal("fetch", mocks.fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stats 缓存为空（深链冷启动）时主动拉 stats-data，TVL仍取详情账户价值", async () => {
    mocks.getVaultDetails.mockResolvedValue(crazyFranckRawDetail);
    mocks.fetch.mockResolvedValue(Response.json([crazyFranckStatsRow]));

    const { result } = renderHook(() => useVaultDetail(CRAZY_FRANCK_ADDRESS, undefined), {
      wrapper: createWrapper(createQueryClient()),
    });

    await waitFor(() =>
      expect(result.current.data).toMatchObject({ tvlUsd: "200000.25", ageDays: 10 }),
    );
    expect(result.current.data?.ageDays).toBe(10);
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it("stats-data 失败时age为无数据，TVL保留详情账户价值，其余字段照常", async () => {
    mocks.getVaultDetails.mockResolvedValue(crazyFranckRawDetail);
    const queryClient = createQueryClient();

    const { result } = renderHook(() => useVaultDetail(CRAZY_FRANCK_ADDRESS, undefined), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() =>
      expect(queryClient.getQueryState(["vaults", "stats"])?.status).toBe("error"),
    );
    expect(result.current.isSuccess).toBe(true);
    expect(result.current.data).toMatchObject({
      tvlUsd: "200000.25",
      ageDays: null,
      maxDistributableUsd: "62380",
    });
  });

  it("从列表进入（stats 已缓存）不重发 stats-data", async () => {
    mocks.getVaultDetails.mockResolvedValue(crazyFranckRawDetail);
    const queryClient = createQueryClient();
    queryClient.setQueryData(["vaults", "stats"], [crazyFranckStatsRow]);

    const { result } = renderHook(() => useVaultDetail(CRAZY_FRANCK_ADDRESS, USER_ADDRESS), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => expect(result.current.data?.tvlUsd).toBe("200000.25"));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("列表 cache 已有 vault 时复用 stats；详情失败保持 error，不伪装成 not found", async () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(["vaults", "stats"], [crazyFranckStatsRow]);

    const { result } = renderHook(() => useVaultDetail(CRAZY_FRANCK_ADDRESS, USER_ADDRESS), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
