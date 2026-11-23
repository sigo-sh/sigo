import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  OutcomeRuntimeProvider,
  useOutcomeOpenOrders,
  useOutcomeOrderHistory,
  useOutcomeUserFills,
} from "@sigla/outcome";
import { PerpsRuntimeProvider, useOpenOrders, useOrderHistory, useUserFills } from "@sigla/perps";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  asAddress,
  createInfoClient,
  HyperliquidTransport,
  NetworkConfig,
} from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";
import {
  SpotRuntimeProvider,
  useSpotOpenOrders,
  useSpotOrderHistory,
  useSpotUserFills,
} from "@sigla/spot";

const ADDRESS = asAddress("0x0000000000000000000000000000000000000001");

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("账户活动跨 context WS 复用", () => {
  it("Perps/Spot/Outcome 同时消费时 userFills 只打开一份；openOrders 按 dex 范围分两份（perps ALL_DEXS、spot/outcome 共享主 DEX，SIGLA-1290）", async () => {
    vi.useFakeTimers();
    const subscriptionClient = new FakeSubscriptionClient();
    const transport = new HyperliquidTransport();
    const infoClient = {
      frontendOpenOrders: vi.fn(() => Promise.resolve([])),
      userFills: vi.fn(() => Promise.resolve([])),
    } as unknown as InfoClient;
    const orderBookPreferences = new MemoryHlBookGroupingPreferenceStore();
    const deps = {
      infoClient,
      ...subscriptionClient.realtime(transport),
      network: "testnet" as const,
      orderBookPreferences,
      isOnline: () => true,
    };
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <PerpsRuntimeProvider deps={deps}>
          <SpotRuntimeProvider deps={deps}>
            <OutcomeRuntimeProvider deps={deps}>{children}</OutcomeRuntimeProvider>
          </SpotRuntimeProvider>
        </PerpsRuntimeProvider>
      </QueryClientProvider>
    );

    const { result } = renderHook(
      () => ({
        perpOrders: useOpenOrders(ADDRESS, ACTIVE_MARKET_DATA_DEMAND).data ?? [],
        perpFills: useUserFills(ADDRESS, ACTIVE_MARKET_DATA_DEMAND).data ?? [],
        spotOrders: useSpotOpenOrders(ADDRESS, ACTIVE_MARKET_DATA_DEMAND),
        spotFills: useSpotUserFills(ADDRESS, ACTIVE_MARKET_DATA_DEMAND).data,
        outcomeOrders: useOutcomeOpenOrders(ADDRESS, ACTIVE_MARKET_DATA_DEMAND).data,
        outcomeFills: useOutcomeUserFills(ADDRESS, ACTIVE_MARKET_DATA_DEMAND).data,
      }),
      { wrapper },
    );

    await act(() => vi.advanceTimersByTimeAsync(0));
    // perps 要 HIP-3 挂单，走独立的 ALL_DEXS 范围订阅（SIGLA-1290）；spot/outcome 不能跟着改
    // （HL 文档：spot 挂单只在第一个 perp DEX 下返回），仍共享主 DEX 的默认订阅。
    expect(
      subscriptionClient.opened.filter((key) => key === `openOrders:ALL_DEXS:${ADDRESS}`),
    ).toHaveLength(1);
    expect(subscriptionClient.opened.filter((key) => key === `openOrders:${ADDRESS}`)).toHaveLength(
      1,
    );
    expect(subscriptionClient.opened.filter((key) => key === `userFills:${ADDRESS}`)).toHaveLength(
      1,
    );

    act(() => {
      subscriptionClient.push(
        "openOrders",
        { user: ADDRESS, dex: "ALL_DEXS" },
        {
          orders: [openOrder("ETH", 1)],
        },
      );
      subscriptionClient.push(
        "openOrders",
        { user: ADDRESS },
        {
          orders: [openOrder("@1", 2), openOrder("#1", 3)],
        },
      );
      subscriptionClient.push(
        "userFills",
        { user: ADDRESS },
        {
          isSnapshot: true,
          fills: [fill("ETH", 1), fill("@1", 2), fill("#1", 3)],
        },
      );
    });

    // perps 账户读是 feed（SIG-64），展示层按 rAF 合帧：推进一帧再读。
    await act(() => vi.advanceTimersByTimeAsync(16));
    expect(result.current.perpOrders.map((order) => order.coin)).toEqual(["ETH"]);
    expect(result.current.spotOrders.map((order) => order.coin)).toEqual(["@1"]);
    expect(result.current.outcomeOrders.map((order) => order.coin)).toEqual(["#1"]);
    expect(result.current.perpFills.map((item) => item.coin)).toEqual(["ETH"]);
    expect(result.current.spotFills.map((item) => item.coin)).toEqual(["@1"]);
    expect(result.current.outcomeFills.map((item) => item.coin)).toEqual(["#1"]);

    for (let elapsed = 5_000; elapsed <= 60_000; elapsed += 5_000) {
      act(() => {
        subscriptionClient.push("openOrders", { user: ADDRESS, dex: "ALL_DEXS" }, { orders: [] });
        subscriptionClient.push("openOrders", { user: ADDRESS }, { orders: [] });
      });
      await act(() => vi.advanceTimersByTimeAsync(5_000));
    }
    const infoWeight =
      (vi.mocked(infoClient.frontendOpenOrders).mock.calls.length +
        vi.mocked(infoClient.userFills).mock.calls.length) *
      20;
    // perps openOrders + perps userFills + spot userFills 历史打底（WS 快照只带最近 N 笔，SIGLA-1041）；
    // WS 仍各只一份，60 秒内不轮询。
    expect(infoWeight).toBe(60);
    expect(infoWeight).toBeLessThanOrEqual(120);
  });

  it("历史订单只在活动 tab bootstrap 一次，60 秒内不轮询", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const network = new NetworkConfig(null);
    network.seedDefaultNetwork("testnet");
    const subscriptionClient = new FakeSubscriptionClient();
    const deps = {
      infoClient: createInfoClient(network),
      ...subscriptionClient.realtime(),
      network: "testnet" as const,
      orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
      isOnline: () => true,
    };
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <PerpsRuntimeProvider deps={deps}>
          <SpotRuntimeProvider deps={deps}>
            <OutcomeRuntimeProvider deps={deps}>{children}</OutcomeRuntimeProvider>
          </SpotRuntimeProvider>
        </PerpsRuntimeProvider>
      </QueryClientProvider>
    );
    const { rerender } = renderHook(
      ({ requested }: { requested: boolean }) => {
        const address = requested ? ADDRESS : undefined;
        useOrderHistory(address, ACTIVE_MARKET_DATA_DEMAND);
        useSpotOrderHistory(address);
        useOutcomeOrderHistory(address);
      },
      { initialProps: { requested: false }, wrapper },
    );

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(fetchMock).not.toHaveBeenCalled();

    rerender({ requested: true });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

function openOrder(coin: string, oid: number) {
  return {
    oid,
    coin,
    side: "B" as const,
    limitPx: "10",
    sz: "1",
    origSz: "1",
    timestamp: 1,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPx: "0",
    tif: "Gtc" as const,
    isPositionTpsl: false,
  };
}

function fill(coin: string, tid: number) {
  return {
    oid: tid,
    tid,
    coin,
    side: "B" as const,
    px: "10",
    sz: "1",
    time: tid,
    crossed: true,
    fee: "0.01",
    feeToken: "USDC",
    closedPnl: "0",
    hash: `0x${String(tid).padStart(64, "0")}`,
  };
}
