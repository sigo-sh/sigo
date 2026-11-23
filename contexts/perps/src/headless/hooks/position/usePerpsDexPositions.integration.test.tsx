// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  DATA_ONLY_MARKET_DATA_DEMAND,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { usePerpsAccountRisk } from "./usePerpsAccountRisk";
import { usePerpsDexPositions } from "./usePerpsDexPositions";

const ADDRESS = "0x7fea6971eb1663623690edbb779a05dd9440d824" as const;
const CHANNEL = `allDexsClearinghouseState:${ADDRESS}`;

function makeHarness() {
  const subscriptionClient = new FakeSubscriptionClient();
  const infoClient = {
    allPerpMetas: vi.fn().mockResolvedValue([
      { collateralToken: 0, universe: [], marginTables: [] },
      { collateralToken: 360, universe: [], marginTables: [] },
      { collateralToken: 0, universe: [], marginTables: [] },
    ]),
    perpDexs: vi.fn().mockResolvedValue([null, { name: "xyz" }, { name: "flx" }]),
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

function assetPosition(coin: string, szi: string, type: "cross" | "isolated" = "cross") {
  return {
    type: "oneWay",
    position: {
      coin,
      szi,
      leverage: type === "cross" ? { type, value: 5 } : { type, value: 3, rawUsd: "120" },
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

function dexState(
  accountValue: string,
  assetPositions: ReadonlyArray<ReturnType<typeof assetPosition>>,
  time = 1,
) {
  return {
    marginSummary: {
      accountValue,
      totalNtlPos: "200",
      totalRawUsd: "0",
      totalMarginUsed: "40",
    },
    crossMarginSummary: {
      accountValue,
      totalNtlPos: "200",
      totalRawUsd: "0",
      totalMarginUsed: "40",
    },
    crossMaintenanceMarginUsed: "5",
    withdrawable: "10",
    assetPositions,
    time,
  };
}

describe("usePerpsDexPositions", () => {
  it("按 DEX 归属产出持仓切片：只含有持仓的 DEX，账户切片取所属 DEX，附抵押币 index", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result } = renderHook(() => usePerpsDexPositions(ADDRESS, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });

    await waitFor(() => expect(subscriptionClient.opened).toContain(CHANNEL));
    expect(result.current.isLoading).toBe(true);
    act(() => {
      subscriptionClient.push(
        "allDexsClearinghouseState",
        { user: ADDRESS },
        {
          user: ADDRESS,
          clearinghouseStates: [
            ["", dexState("1000", [assetPosition("ETH", "2")])],
            ["xyz", dexState("300", [assetPosition("xyz:XYZ100", "-1.5", "isolated")])],
            ["flx", dexState("0", [])],
          ],
        },
      );
    });

    await waitFor(() => expect(result.current.data?.map(({ dex }) => dex)).toEqual(["", "xyz"]));
    await waitFor(() => expect(result.current.data?.[1]?.collateralToken).toBe(360));
    expect(result.current.isLoading).toBe(false);
    const [main, xyz] = result.current.data ?? [];
    expect(main?.collateralToken).toBe(0);
    expect(main?.account.accountValue.toFixed()).toBe("1000");
    expect(xyz?.account.accountValue.toFixed()).toBe("300");
    const position = xyz?.account.getOpenPositions()[0];
    expect(position?.coin).toBe("xyz:XYZ100");
    expect(position?.signedSize.toFixed()).toBe("-1.5");
    expect(position?.isIsolated).toBe(true);
    expect(position?.liquidationPrice?.toFixed()).toBe("60");
    expect(position?.cumFunding.sinceOpen.toFixed()).toBe("0.25");
  });

  it("与 usePerpsAccountRisk 共用同一条 allDexsClearinghouseState 订阅，不新开 WS", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { result } = renderHook(
      () => ({
        risk: usePerpsAccountRisk(ADDRESS, ACTIVE_MARKET_DATA_DEMAND),
        positions: usePerpsDexPositions(ADDRESS, ACTIVE_MARKET_DATA_DEMAND),
      }),
      { wrapper },
    );

    await waitFor(() => expect(subscriptionClient.opened).toContain(CHANNEL));
    act(() => {
      subscriptionClient.push(
        "allDexsClearinghouseState",
        { user: ADDRESS },
        {
          user: ADDRESS,
          clearinghouseStates: [
            ["", dexState("1000", [assetPosition("ETH", "2")])],
            ["xyz", dexState("300", [assetPosition("xyz:XYZ100", "-1.5")])],
            ["flx", dexState("0", [])],
          ],
        },
      );
    });

    await waitFor(() => expect(result.current.risk.data).toHaveLength(3));
    await waitFor(() => expect(result.current.positions.data).toHaveLength(2));
    expect(subscriptionClient.opened.filter((key) => key === CHANNEL)).toHaveLength(1);
  });

  it("只有 `time` 在动的新帧交回同一个 data，不重渲", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;
        return usePerpsDexPositions(ADDRESS, ACTIVE_MARKET_DATA_DEMAND);
      },
      { wrapper },
    );
    const push = (time: number, szi = "-1.5") =>
      act(() => {
        subscriptionClient.push(
          "allDexsClearinghouseState",
          { user: ADDRESS },
          {
            user: ADDRESS,
            clearinghouseStates: [
              ["", dexState("1000", [])],
              ["xyz", dexState("300", [assetPosition("xyz:XYZ100", szi)], time)],
            ],
          },
        );
      });

    await waitFor(() => expect(subscriptionClient.opened).toContain(CHANNEL));
    push(1);
    await waitFor(() => expect(result.current.data?.[0]?.collateralToken).toBe(360));
    const settled = renders;
    const data = result.current.data;

    push(2);
    expect(renders).toBe(settled);
    expect(result.current.data).toBe(data);

    push(3, "-1");
    await waitFor(() => expect(result.current.data).not.toBe(data));
    expect(result.current.data?.[0]?.account.getOpenPositions()[0]?.signedSize.toFixed()).toBe(
      "-1",
    );
  });

  it("晚挂载的读首帧即同步拿到最新持仓，不等下一次 WS 推送（SIGLA-1443）", async () => {
    const { subscriptionClient, wrapper: Wrapper } = makeHarness();
    const earlyReads: Array<ReadonlyArray<string> | undefined> = [];
    const lateReads: Array<ReadonlyArray<string> | undefined> = [];
    function Early() {
      const { data } = usePerpsDexPositions(ADDRESS, ACTIVE_MARKET_DATA_DEMAND);
      earlyReads.push(data?.map(({ dex }) => dex));
      return null;
    }
    function Late() {
      const { data } = usePerpsDexPositions(ADDRESS, ACTIVE_MARKET_DATA_DEMAND);
      lateReads.push(data?.map(({ dex }) => dex));
      return null;
    }
    const view = render(
      <Wrapper>
        <Early />
      </Wrapper>,
    );

    await waitFor(() => expect(subscriptionClient.opened).toContain(CHANNEL));
    act(() => {
      subscriptionClient.push(
        "allDexsClearinghouseState",
        { user: ADDRESS },
        {
          user: ADDRESS,
          clearinghouseStates: [
            ["", dexState("1000", [assetPosition("ETH", "2")])],
            ["xyz", dexState("300", [])],
          ],
        },
      );
    });
    await waitFor(() => expect(earlyReads.at(-1)).toEqual([""]));

    view.rerender(
      <Wrapper>
        <Early />
        <Late />
      </Wrapper>,
    );

    expect(lateReads[0]).toEqual([""]);
    expect(subscriptionClient.opened.filter((key) => key === CHANNEL)).toHaveLength(1);
  });

  it("展示需求翻转（被盖满屏 sheet 遮住再露出）不退订重订 WS（ADR-0115）", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { rerender } = renderHook(
      ({ demand }: { demand: MarketDataDemand }) => usePerpsDexPositions(ADDRESS, demand),
      { wrapper, initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND } },
    );
    await waitFor(() => expect(subscriptionClient.opened).toContain(CHANNEL));

    rerender({ demand: DATA_ONLY_MARKET_DATA_DEMAND });
    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    await act(async () => {
      await Promise.resolve();
    });

    expect(subscriptionClient.opened.filter((key) => key === CHANNEL)).toHaveLength(1);
  });
});
