import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { asAddress, HyperliquidTransport, type Address } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import type { VaultsRuntimeDeps } from "../providers/vaultsRuntime";
import { VaultsRuntimeProvider } from "../providers/VaultsRuntimeProvider";
import { useVaultAccountState } from "./useVaultAccountState";

const PARENT = asAddress("0xdfc24b077bc1425ad1dea75bcb6f8158e10df303");
const C1 = asAddress("0x010461c14e146ac35fe42271bdc1134ee31c703a");
const C2 = asAddress("0x31ca8395cf837de08b24da3f660e77761dfb974b");

function clearinghouse(accountValue: string, positions: ReadonlyArray<readonly [string, string]>) {
  return {
    marginSummary: { accountValue },
    assetPositions: positions.map(([coin, szi]) => ({
      type: "oneWay",
      position: {
        coin,
        szi,
        entryPx: "10",
        positionValue: "10",
        leverage: { type: "cross", value: 10 },
        liquidationPx: null,
        marginUsed: "1",
        cumFunding: { allTime: "0", sinceOpen: "0", sinceChange: "0" },
      },
    })),
  };
}

const httpState: Readonly<Record<Address, unknown>> = {
  [PARENT]: clearinghouse("100", []),
  [C1]: clearinghouse("50", [["BTC", "3"]]),
  [C2]: clearinghouse("50", [["BTC", "-1"]]),
};

function setup() {
  const subscriptions = new FakeSubscriptionClient();
  const transport = new HyperliquidTransport();
  const deps = {
    infoClient: {
      userVaultEquities: vi.fn(),
      vaultDetails: vi.fn(),
      userNonFundingLedgerUpdates: vi.fn(),
      clearinghouseState: vi.fn(async ({ user }: { readonly user: Address }) => httpState[user]),
      spotClearinghouseState: vi.fn(async () => ({ balances: [] })),
      historicalOrders: vi.fn(),
      twapHistory: vi.fn(),
      frontendOpenOrders: vi.fn(),
      userTwapSliceFills: vi.fn(),
      userFills: vi.fn(),
      userFunding: vi.fn(),
    },
    network: "testnet",
    ...subscriptions.realtime(transport),
  } satisfies VaultsRuntimeDeps;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { readonly children: ReactNode }): React.ReactElement {
    return (
      <VaultsRuntimeProvider deps={deps}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </VaultsRuntimeProvider>
    );
  }
  return { subscriptions, transport, deps, Wrapper };
}

describe("useVaultAccountState", () => {
  it("Parent Vault：并发读 parent + 全部 component，按币种轧差出行", async () => {
    const { Wrapper, deps } = setup();
    const { result } = renderHook(
      () => useVaultAccountState({ id: PARENT, componentVaultAddresses: [C1, C2] }),
      { wrapper: Wrapper },
    );

    await waitFor(() => expect(result.current.state).toBeDefined());
    expect(deps.infoClient.clearinghouseState).toHaveBeenCalledTimes(3);
    expect(result.current.state?.positions.map((row) => row.signedSize.toFixed())).toEqual(["2"]);
    expect(result.current.state?.perpBalance?.total.toFixed()).toBe("200");
  });

  it("在共享 transport 上按地址订阅 clearinghouseState / spotState，推送即重投影", async () => {
    const { Wrapper, subscriptions, transport } = setup();
    const { result, unmount } = renderHook(
      () => useVaultAccountState({ id: PARENT, componentVaultAddresses: [C1, C2] }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.state).toBeDefined());
    expect(subscriptions.opened).toEqual(
      expect.arrayContaining([
        `clearinghouseState:${PARENT}`,
        `clearinghouseState:${C1}`,
        `clearinghouseState:${C2}`,
        `spotState:${C1}`,
      ]),
    );
    expect(transport.activeChannelCount()).toBe(6);

    act(() => {
      subscriptions.push(
        "clearinghouseState",
        { user: C2 },
        { clearinghouseState: clearinghouse("50", [["BTC", "-3"]]) },
      );
    });
    // 两腿 3 / −3 轧差为零 ⇒ 该币不出行
    await waitFor(() => expect(result.current.state?.positions).toEqual([]));

    unmount();
    await waitFor(() => expect(transport.activeChannelCount()).toBe(0));
  });

  it("普通 vault 只观察自身地址", async () => {
    const { Wrapper, deps } = setup();
    const { result } = renderHook(
      () => useVaultAccountState({ id: C1, componentVaultAddresses: [] }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.state).toBeDefined());
    expect(deps.infoClient.clearinghouseState).toHaveBeenCalledOnce();
    expect(result.current.state?.positions[0]?.legCount).toBe(1);
  });

  it("任一地址读取失败 ⇒ isError，不拿缺腿的合并数字冒充", async () => {
    const { Wrapper, deps } = setup();
    deps.infoClient.clearinghouseState.mockImplementation(async ({ user }) =>
      user === C2 ? { malformed: true } : httpState[user],
    );
    const { result } = renderHook(
      () => useVaultAccountState({ id: PARENT, componentVaultAddresses: [C1, C2] }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.state).toBeUndefined();
  });
});
