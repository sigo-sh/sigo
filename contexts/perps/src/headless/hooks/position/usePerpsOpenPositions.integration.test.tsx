// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { usePerpsOpenPositions } from "./usePerpsOpenPositions";

const ADDRESS = "0x7fea6971eb1663623690edbb779a05dd9440d824" as const;
const CHANNEL = `allDexsClearinghouseState:${ADDRESS}`;

function makeHarness(allPerpMetas: () => Promise<unknown>) {
  const subscriptionClient = new FakeSubscriptionClient();
  const infoClient = {
    allPerpMetas: vi.fn(allPerpMetas),
    perpDexs: vi.fn().mockResolvedValue([null, { name: "xyz" }]),
  } as unknown as InfoClient;
  const deps = {
    infoClient,
    ...subscriptionClient.realtime(),
    network: "mainnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
    </QueryClientProvider>
  );
  return { subscriptionClient, wrapper };
}

const METAS = [
  {
    collateralToken: 0,
    universe: [{ name: "ETH", szDecimals: 4, maxLeverage: 25 }],
    marginTables: [],
  },
  {
    collateralToken: 0,
    universe: [{ name: "xyz:TSLA", szDecimals: 3, maxLeverage: 10 }],
    marginTables: [],
  },
];

function assetPosition(coin: string, szi: string) {
  return {
    type: "oneWay",
    position: {
      coin,
      szi,
      leverage: { type: "isolated", value: 3, rawUsd: "120" },
      entryPx: "100",
      positionValue: "200",
      unrealizedPnl: "4",
      returnOnEquity: "0.1",
      liquidationPx: "60",
      marginUsed: "40",
      maxLeverage: 20,
      cumFunding: { allTime: "0.5", sinceOpen: "0.25", sinceChange: "0.25" },
    },
  };
}

function dexState(accountValue: string, assetPositions: ReadonlyArray<unknown>) {
  const summary = { accountValue, totalNtlPos: "200", totalRawUsd: "0", totalMarginUsed: "40" };
  return {
    marginSummary: summary,
    crossMarginSummary: summary,
    crossMaintenanceMarginUsed: "5",
    withdrawable: "10",
    assetPositions,
    time: 1,
  };
}

function pushFrame(subscriptionClient: FakeSubscriptionClient) {
  subscriptionClient.push(
    "allDexsClearinghouseState",
    { user: ADDRESS },
    {
      user: ADDRESS,
      clearinghouseStates: [
        ["", dexState("1000", [assetPosition("ETH", "2")])],
        ["xyz", dexState("300", [assetPosition("xyz:TSLA", "-0.04")])],
      ],
    },
  );
}

describe("usePerpsOpenPositions", () => {
  it("全 DEX 持仓 join 全 multiverse 市场：HIP-3 行带自己 DEX 的账户切片", async () => {
    const { subscriptionClient, wrapper } = makeHarness(() => Promise.resolve(METAS));
    const { result } = renderHook(() => usePerpsOpenPositions(ADDRESS, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() => expect(subscriptionClient.opened).toContain(CHANNEL));
    expect(result.current.data).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
    act(() => pushFrame(subscriptionClient));

    await waitFor(() =>
      expect(result.current.data?.map((v) => v.position.coin)).toEqual(["ETH", "xyz:TSLA"]),
    );
    expect(result.current.isLoading).toBe(false);
    const tsla = result.current.data?.[1];
    expect(tsla?.market.coin).toBe("xyz:TSLA");
    expect(tsla?.account.accountValue.toFixed()).toBe("300");
    expect(tsla?.position.signedSize.toFixed()).toBe("-0.04");
  });

  it("市场目录未到：不交出半截行（零行 ≠ 没有仓位）", async () => {
    const { subscriptionClient, wrapper } = makeHarness(() => new Promise(() => undefined));
    const { result } = renderHook(() => usePerpsOpenPositions(ADDRESS, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() => expect(subscriptionClient.opened).toContain(CHANNEL));
    act(() => pushFrame(subscriptionClient));

    await waitFor(() => expect(result.current.isLoading).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  it("未登录：不加载、无行", () => {
    const { wrapper } = makeHarness(() => Promise.resolve(METAS));
    const { result } = renderHook(
      () => usePerpsOpenPositions(undefined, ACTIVE_MARKET_DATA_DEMAND),
      { wrapper },
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toBeUndefined();
  });
});
