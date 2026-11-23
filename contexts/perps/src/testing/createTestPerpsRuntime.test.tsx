// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { AccountSummary } from "../domain/entities/AccountSummary";
import type { AssetCtx } from "../domain/entities/AssetCtx";
import { Position } from "../domain/entities/Position";
import {
  useAccountSummary,
  useOpenOrders,
  useUserFills,
} from "../headless/hooks/account/useAccountRead";
import { useUserFees } from "../headless/hooks/account/useUserFees";
import { useAllAssetCtxs } from "../headless/hooks/market-data/useAllAssetCtxs";
import { useAssetCtx } from "../headless/hooks/market-data/useAssetCtx";
import { useMarketFundingHistory } from "../headless/hooks/market-data/useMarketFundingHistory";
import { useAllPerpMarkets, useMarketMid } from "../headless/hooks/market-data/useMarketMid";
import { useTwapStates } from "../headless/hooks/order/useTwapRead";
import { usePerpsDexPositions } from "../headless/hooks/position/usePerpsDexPositions";
import { perpsRuntimeSlot } from "../headless/providers/perpsRuntimeSlot";
import { usePerpTicker } from "../headless/read-models/usePerpMarketReadModels";
import {
  createTestPerpsRuntime,
  type TestPerpsRuntime,
  type TestPerpsRuntimeOptions,
} from "./createTestPerpsRuntime";

const USER = asAddress("0x1111111111111111111111111111111111111111");

const BTC_CTX: AssetCtx = {
  dayNtlVlm: "1000000",
  funding: "0.0000125",
  openInterest: "100",
  prevDayPx: "60000",
  markPx: "61200",
  midPx: "61199.5",
  oraclePx: "61210",
  premium: "0.0001",
};

function harness(options: TestPerpsRuntimeOptions): {
  readonly runtime: TestPerpsRuntime;
  readonly wrapper: (props: { readonly children: ReactNode }) => ReactNode;
} {
  const runtime = createTestPerpsRuntime(options);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { readonly children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(perpsRuntimeSlot, runtime),
          ]}
        >
          {children}
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    );
  }
  return { runtime, wrapper: Wrapper };
}

afterEach(cleanup);

describe("createTestPerpsRuntime", () => {
  it("markets 摆设经真 useAllPerpMarkets 投影成实体（主 DEX 下标 / HIP-3 asset id）", async () => {
    const { wrapper } = harness({
      markets: [
        { coin: "BTC", szDecimals: 5, maxLeverage: 40 },
        { coin: "ETH" },
        { coin: "xyz:NVDA", perpDex: "xyz", onlyIsolated: true },
      ],
    });
    const { result } = renderHook(() => useAllPerpMarkets(), { wrapper });
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(
      result.current.markets.map((m) => [m.coin, m.assetIndex, m.szDecimals, m.perpDex]),
    ).toEqual([
      ["BTC", 0, 5, null],
      ["ETH", 1, 4, null],
      ["xyz:NVDA", 110000, 4, "xyz"],
    ]);
  });

  it("多档 marginTiers 摆设落成 marginTables，实体拿回同一组 tier", async () => {
    const { wrapper } = harness({
      markets: [
        {
          coin: "AVAX",
          maxLeverage: 10,
          marginTiers: [
            { lowerBound: 0, maxLeverage: 10 },
            { lowerBound: "10000", maxLeverage: 5 },
          ],
        },
        { coin: "ETH", maxLeverage: 25 },
      ],
    });
    const { result } = renderHook(() => useAllPerpMarkets(), { wrapper });
    await waitFor(() => expect(result.current.isReady).toBe(true));
    const [avax, eth] = result.current.markets;
    expect(avax?.marginTiers.map((t) => [t.lowerBound.toFixed(), t.maxLeverage])).toEqual([
      ["0", 10],
      ["10000", 5],
    ]);
    expect(eth?.marginTiers.map((t) => [t.lowerBound.toFixed(), t.maxLeverage])).toEqual([
      ["0", 25],
    ]);
  });

  it("marketsError → isError", async () => {
    const { wrapper } = harness({ marketsError: new Error("down") });
    const { result } = renderHook(() => useAllPerpMarkets(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it("assetCtxs 摆设推到 activeAssetCtx 与 allDexsAssetCtxs，读模型 hook 派生 Ticker", async () => {
    const { wrapper } = harness({ markets: [{ coin: "BTC" }], assetCtxs: { BTC: BTC_CTX } });
    const { result } = renderHook(
      () => {
        const ctx = useAssetCtx("BTC", ACTIVE_MARKET_DATA_DEMAND);
        return {
          ctx,
          ticker: usePerpTicker("BTC", ACTIVE_MARKET_DATA_DEMAND),
          all: useAllAssetCtxs(ACTIVE_MARKET_DATA_DEMAND),
        };
      },
      { wrapper },
    );
    await waitFor(() => expect(result.current.ctx?.markPx).toBe("61200"));
    expect(result.current.ticker?.dailyChange?.diff.toFixed()).toBe("1200");
    await waitFor(() => expect(result.current.all.get("BTC")?.markPx).toBe("61200"));
  });

  it("mids 摆设推到 allMids（HIP-3 按 dex 分帧）", async () => {
    const { wrapper } = harness({ mids: { BTC: "61000", "xyz:NVDA": "180.5" } });
    const { result } = renderHook(
      () => ({
        btc: useMarketMid("BTC", ACTIVE_MARKET_DATA_DEMAND),
        nvda: useMarketMid("xyz:NVDA", ACTIVE_MARKET_DATA_DEMAND, "xyz"),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.btc).toBe("61000"));
    await waitFor(() => expect(result.current.nvda).toBe("180.5"));
  });

  it("账户摘要 / 挂单 / 成交 / Active TWAP 摆设落到真读 hook，新鲜度 fresh", async () => {
    const summary = new AccountSummary({
      address: USER,
      accountValue: "1000",
      totalMarginUsed: "100",
      withdrawable: "900",
      positions: [
        new Position({
          coin: "BTC",
          signedSize: "0.1",
          entryPrice: "60000",
          leverage: 10,
          marginMode: "cross",
        }),
      ],
    });
    const { wrapper } = harness({
      accountSummary: summary,
      openOrders: [
        {
          oid: 7,
          coin: "BTC",
          side: "buy",
          limitPx: "59000",
          sz: "0.01",
          origSz: "0.01",
          timestamp: 1,
          reduceOnly: false,
          orderType: "Limit",
          triggerCondition: "N/A",
          triggerPx: "0",
          tif: "Gtc",
          isPositionTpsl: false,
        },
      ],
      fills: [
        {
          oid: 7,
          tid: 70,
          coin: "BTC",
          side: "buy",
          px: "59000",
          sz: "0.01",
          timestamp: 2,
          fee: "0.1",
          closedPnl: "0",
          hash: "0x0",
        },
      ],
      twapStates: [],
    });
    const { result } = renderHook(
      () => ({
        summary: useAccountSummary(USER, ACTIVE_MARKET_DATA_DEMAND),
        orders: useOpenOrders(USER, ACTIVE_MARKET_DATA_DEMAND),
        fills: useUserFills(USER, ACTIVE_MARKET_DATA_DEMAND),
        twaps: useTwapStates(USER, ACTIVE_MARKET_DATA_DEMAND),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.summary.data).toBe(summary));
    expect(result.current.summary.freshness).toBe("fresh");
    await waitFor(() => expect(result.current.orders.data?.map((o) => o.oid)).toEqual([7]));
    await waitFor(() => expect(result.current.fills.data?.map((f) => f.tid)).toEqual([70]));
    await waitFor(() => expect(result.current.twaps.data).toEqual([]));
  });

  it("clearinghouseStates 摆设推到 allDexsClearinghouseState，持仓读拿到逐 DEX 切片", async () => {
    const { wrapper } = harness({
      address: USER,
      clearinghouseStates: [
        [
          "",
          {
            marginSummary: {
              accountValue: "1000",
              totalNtlPos: "200",
              totalRawUsd: "0",
              totalMarginUsed: "40",
            },
            crossMarginSummary: {
              accountValue: "1000",
              totalNtlPos: "200",
              totalRawUsd: "0",
              totalMarginUsed: "40",
            },
            crossMaintenanceMarginUsed: "5",
            withdrawable: "10",
            assetPositions: [
              {
                type: "oneWay",
                position: {
                  coin: "ETH",
                  szi: "2",
                  leverage: { type: "cross", value: 5 },
                  entryPx: "100",
                  positionValue: "200",
                  unrealizedPnl: "4",
                  returnOnEquity: "0.1",
                  liquidationPx: "60",
                  marginUsed: "40",
                  maxLeverage: 20,
                  cumFunding: { allTime: "0.5", sinceOpen: "0.25", sinceChange: "0.25" },
                },
              },
            ],
            time: 1,
          },
        ],
      ],
    });
    const { result } = renderHook(() => usePerpsDexPositions(USER, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data?.map(({ dex }) => dex)).toEqual([""]));
    expect(result.current.data?.[0]?.account.getOpenPositions()[0]?.coin).toBe("ETH");
  });

  it("userFees 摆设落到 useUserFees；sdk.push 可推新帧", async () => {
    const { runtime, wrapper } = harness({
      assetCtxs: { BTC: BTC_CTX },
      userFees: { dailyUserVlm: [], takerRate: "0.00045", makerRate: "0.00015" },
    });
    const { result } = renderHook(
      () => ({
        fees: useUserFees(USER, ACTIVE_MARKET_DATA_DEMAND),
        ctx: useAssetCtx("BTC", ACTIVE_MARKET_DATA_DEMAND),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.fees.data?.takerRate).toBe("0.00045"));
    await waitFor(() => expect(result.current.ctx?.markPx).toBe("61200"));
    act(() => {
      runtime.sdk.push(
        "activeAssetCtx",
        { coin: "BTC" },
        { coin: "BTC", ctx: { ...BTC_CTX, markPx: "62000" } },
      );
    });
    await waitFor(() => expect(result.current.ctx?.markPx).toBe("62000"));
  });

  it("marketFundingHistory 摆设落到 useMarketFundingHistory（按 coin / range 取）", async () => {
    const load = vi.fn(() => Promise.resolve([]));
    const { wrapper } = harness({ marketFundingHistory: load });
    const { result } = renderHook(() => useMarketFundingHistory("xyz:NVDA", "1d"), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([]));
    expect(load).toHaveBeenCalledWith("xyz:NVDA", "1d");
  });
});
