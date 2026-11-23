// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, asAddress } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import type { RawVaultDetail } from "../../application/vaultDetailMapper";
import type { VaultsRuntimeDeps } from "../providers/vaultsRuntime";
import { VaultsRuntimeProvider } from "../providers/VaultsRuntimeProvider";
import { useVaultsAllTimePnl } from "./useVaultsAllTimePnl";

const USER = asAddress("0x0000000000000000000000000000000000000001");
const VAULT_A = asAddress("0x00000000000000000000000000000000000000aa");
const VAULT_B = asAddress("0x00000000000000000000000000000000000000bb");

const mocks = vi.hoisted(() => ({
  userVaultEquities: vi.fn(),
  vaultDetails: vi.fn(),
  fetch: vi.fn(),
}));

const deps = {
  infoClient: {
    userVaultEquities: mocks.userVaultEquities,
    vaultDetails: mocks.vaultDetails,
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

const detailOf = (vaultAddress: string, allTimePnl: string | null): RawVaultDetail =>
  ({
    name: "V",
    vaultAddress,
    leader: USER,
    description: "",
    portfolio: [],
    apr: 0,
    followerState:
      allTimePnl === null
        ? null
        : {
            user: USER,
            vaultEquity: "1",
            pnl: "0",
            allTimePnl,
            daysFollowing: 1,
            vaultEntryTime: 1,
            lockupUntil: 0,
          },
    leaderFraction: 0,
    leaderCommission: 0,
    followers: [],
    maxDistributable: 0,
    maxWithdrawable: 0,
    isClosed: false,
    relationship: { type: "normal" },
    allowDeposits: true,
    alwaysCloseOnWithdraw: false,
  }) as RawVaultDetail;

function wrapper({ children }: { readonly children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <VaultsRuntimeProvider deps={deps}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </VaultsRuntimeProvider>
  );
}

describe("useVaultsAllTimePnl", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", mocks.fetch);
  });

  it("逐 vault 读 followerState.allTimePnl 并带符号求和，不碰 stats-data", async () => {
    mocks.userVaultEquities.mockResolvedValue([
      { vaultAddress: VAULT_A, equity: "10" },
      { vaultAddress: VAULT_B, equity: "5" },
    ]);
    mocks.vaultDetails.mockImplementation(async ({ vaultAddress }: { vaultAddress: string }) =>
      vaultAddress === VAULT_A ? detailOf(VAULT_A, "100.5") : detailOf(VAULT_B, "-30.25"),
    );
    const { result } = renderHook(() => useVaultsAllTimePnl(USER, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data?.toFixed()).toBe("70.25"));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("无持有 ⇒ 合计 0 且不发 vaultDetails", async () => {
    mocks.userVaultEquities.mockResolvedValue([]);
    const { result } = renderHook(() => useVaultsAllTimePnl(USER, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data?.toFixed()).toBe("0"));
    expect(mocks.vaultDetails).not.toHaveBeenCalled();
  });

  it("任一 vault 读失败 ⇒ undefined", async () => {
    mocks.userVaultEquities.mockResolvedValue([{ vaultAddress: VAULT_A, equity: "10" }]);
    mocks.vaultDetails.mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useVaultsAllTimePnl(USER, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });
    await waitFor(() => expect(mocks.vaultDetails).toHaveBeenCalled());
    expect(result.current.data).toBeUndefined();
  });
});
