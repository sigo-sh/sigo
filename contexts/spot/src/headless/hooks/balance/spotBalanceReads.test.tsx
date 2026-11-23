// @vitest-environment jsdom
/**
 * 余额读的细粒度门（ADR-0129 决策 4）：估值价口径（SIGLA-64）、weiDecimals 反查、
 * PM 服务端值与 lending metadata，以及 WS 帧压过 HTTP 兜底这条互斥（SIGLA-702）。
 *
 * 每个断言只挂它自己那一个 hook——门拆细之后，测试也不再需要「取一个巨型对象再挑字段」。
 */
import type { ReactNode } from "react";
import { WebSocketRequestError, type InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { SpotBalance } from "../../../domain/entities/SpotBalance";
import { SpotRuntimeProvider } from "../../providers/SpotRuntimeProvider";
import { useSpotTokenDirectory } from "../market-data/useSpotTokenDirectory";
import {
  useSpotBalanceMarkPx,
  useSpotMarkPx,
  useSpotUsdcValuation,
  useSpotValuationPx,
} from "../market-data/useSpotUsdcValuation";
import { useSpotAccountMargin } from "./useSpotAccountMargin";
import { useSpotBalanceList } from "./useSpotBalanceList";
import { useSpotLendingSupplies } from "./useSpotLendingSupplies";

const WS_COIN = "@107";
/** 用户不持有的另一个市场：它推帧不该带动只看持仓的订阅（SIGLA-1075）。 */
const OTHER_WS_COIN = "@108";
const ONE_HOP_WS_COIN = "@109";
const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;

const spotMeta = {
  universe: [
    { name: WS_COIN, index: 107, tokens: [1, 0] },
    { name: OTHER_WS_COIN, index: 108, tokens: [2, 0] },
    // ACDD 只有一个以 HYPE 计价的市场（对应 testnet 的 ACDD/TZERO，SIGLA-1249）。
    { name: ONE_HOP_WS_COIN, index: 109, tokens: [3, 1] },
  ],
  tokens: [
    { name: "USDC", szDecimals: 8, weiDecimals: 8, tokenId: "0xusdc", isCanonical: true, index: 0 },
    {
      name: "HYPE",
      szDecimals: 2,
      weiDecimals: 8,
      tokenId: "0xhype",
      isCanonical: false,
      index: 1,
    },
    {
      name: "PURR",
      szDecimals: 0,
      weiDecimals: 5,
      tokenId: "0xpurr",
      isCanonical: false,
      index: 2,
    },
    {
      name: "ACDD",
      szDecimals: 2,
      weiDecimals: 8,
      tokenId: "0xacdd",
      isCanonical: false,
      index: 3,
    },
  ],
};

const ctxFrame = [
  {
    coin: WS_COIN,
    markPx: "32.55",
    midPx: "33.3825",
    prevDayPx: "34",
    dayNtlVlm: "1000",
    circulatingSupply: "1000000",
  },
];

function setup<T>(useHook: () => T) {
  const subscriptionClient = new FakeSubscriptionClient();
  const spotClearinghouseState = vi.fn(() =>
    Promise.resolve({
      balances: [{ coin: "HYPE", token: 1, total: "2.66741599", hold: "0", entryNtl: "181.91" }],
      portfolioMarginRatio: "0.75",
      tokenToPortfolioBorrowRatio: [[0, "1.2"]],
    }),
  );
  const infoClient = {
    spotMetaAndAssetCtxs: () => Promise.resolve([spotMeta, []]),
    spotClearinghouseState,
    allBorrowLendReserveStates: () => Promise.resolve([[1, { oraclePx: "32.5", ltv: "0.65" }]]),
  } as unknown as InfoClient;

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <SpotRuntimeProvider
        deps={{
          infoClient,
          ...subscriptionClient.realtime(),
          network: "testnet",
          orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
          isOnline: () => true,
        }}
      >
        {children}
      </SpotRuntimeProvider>
    </QueryClientProvider>
  );

  const { result } = renderHook(useHook, { wrapper });
  return { result, subscriptionClient, spotClearinghouseState };
}

describe("spot 余额读的细粒度门", () => {
  it("midPx ≠ markPx 时交出 markPx（官方 Balances 的 USDC Value 口径）", async () => {
    const { result, subscriptionClient } = setup(() => ({
      list: useSpotBalanceList(USER, ACTIVE_MARKET_DATA_DEMAND),
      markPx: useSpotMarkPx(ACTIVE_MARKET_DATA_DEMAND),
      valuation: useSpotUsdcValuation(ACTIVE_MARKET_DATA_DEMAND),
    }));

    await waitFor(() => expect(result.current.list.balances.length).toBe(1));
    act(() => subscriptionClient.push("spotAssetCtxs", undefined, ctxFrame));

    await waitFor(() =>
      expect(result.current.markPx(result.current.list.balances[0]!)).toBe("32.55"),
    );
    expect(result.current.valuation.markFor(1)?.toFixed()).toBe("32.55");
  });

  it("ctx 未到达时交出 null，不退回 mid", async () => {
    const { result } = setup(() => ({
      list: useSpotBalanceList(USER, ACTIVE_MARKET_DATA_DEMAND),
      markPx: useSpotMarkPx(ACTIVE_MARKET_DATA_DEMAND),
    }));

    await waitFor(() => expect(result.current.list.balances.length).toBe(1));
    expect(result.current.markPx(result.current.list.balances[0]!)).toBeNull();
  });

  it("按余额 token index 交出 weiDecimals，而非交易 szDecimals", async () => {
    const { result } = setup(() => ({
      list: useSpotBalanceList(USER, ACTIVE_MARKET_DATA_DEMAND),
      directory: useSpotTokenDirectory(ACTIVE_MARKET_DATA_DEMAND),
    }));

    await waitFor(() => expect(result.current.list.balances.length).toBe(1));
    expect(result.current.directory.weiDecimalsFor(result.current.list.balances[0]!.token)).toBe(8);
  });

  it("PM 服务端值与 lending metadata 各自成门", async () => {
    const { result } = setup(() => ({
      margin: useSpotAccountMargin(USER, ACTIVE_MARKET_DATA_DEMAND),
      supplies: useSpotLendingSupplies(),
    }));

    await waitFor(() => expect(result.current.supplies).toBeDefined());

    expect(result.current.margin.portfolioMarginRatio?.toFixed()).toBe("0.75");
    expect(result.current.margin.portfolioBorrowRatios.get(0)?.toFixed()).toBe("1.2");
    expect(result.current.supplies?.[0]?.oraclePx.toFixed()).toBe("32.5");
    expect(result.current.supplies?.[0]?.ltv.toFixed()).toBe("0.65");
  });

  it("🔴 WS 帧接管后以 WS 快照为准（HTTP 首屏快照被整份替换）", async () => {
    const { result, subscriptionClient } = setup(() =>
      useSpotBalanceList(USER, ACTIVE_MARKET_DATA_DEMAND),
    );

    await waitFor(() => expect(result.current.balances.length).toBe(1));
    expect(result.current.balances[0]?.total.toFixed()).toBe("2.66741599");

    act(() =>
      subscriptionClient.push(
        "spotState",
        { user: USER },
        {
          user: USER,
          spotState: {
            balances: [
              { coin: "HYPE", token: 1, total: "3.5", hold: "0.5", entryNtl: "181.91" },
              // dust 行（total=0 且 hold=0）不进展示集合。
              { coin: "TZERO", token: 9, total: "0", hold: "0", entryNtl: "0" },
            ],
          },
        },
      ),
    );

    await waitFor(() => expect(result.current.balances[0]?.total.toFixed()).toBe("3.5"));
    expect(result.current.balances.length).toBe(1);
  });

  describe("useSpotValuationPx：无直报价经 quote 一跳折算（SIGLA-1249）", () => {
    const acdd = new SpotBalance({
      coin: "ACDD",
      token: 3,
      total: "5",
      hold: "0",
      entryNtl: "12",
    });

    it("ACDD 只有 ACDD/HYPE 市场：估值价 = mark(@109) × mark(HYPE/USDC)；直报价 hook 仍交 null", async () => {
      const { result, subscriptionClient } = setup(() => ({
        valuationPx: useSpotValuationPx(ACTIVE_MARKET_DATA_DEMAND),
        markPx: useSpotMarkPx(ACTIVE_MARKET_DATA_DEMAND),
      }));
      act(() =>
        subscriptionClient.push("spotAssetCtxs", undefined, [
          { ...ctxFrame[0]!, coin: WS_COIN, markPx: "30" },
          { ...ctxFrame[0]!, coin: ONE_HOP_WS_COIN, markPx: "0.08" },
        ]),
      );

      await waitFor(() => expect(result.current.valuationPx(acdd)).toBe("2.4"));
      expect(result.current.markPx(acdd)).toBeNull();
    });

    it("quote 的 USDC 价缺帧：交 null，不拿 0 冒充", async () => {
      const { result, subscriptionClient } = setup(() => ({
        valuationPx: useSpotValuationPx(ACTIVE_MARKET_DATA_DEMAND),
      }));
      act(() =>
        subscriptionClient.push("spotAssetCtxs", undefined, [
          { ...ctxFrame[0]!, coin: ONE_HOP_WS_COIN, markPx: "0.08" },
        ]),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(result.current.valuationPx(acdd)).toBeNull();
    });
  });

  describe("useSpotBalanceMarkPx：只订持仓市场的 markPx（SIGLA-1075）", () => {
    function ctx(coin: string, markPx: string) {
      return { ...ctxFrame[0]!, coin, markPx };
    }

    function setupHeld() {
      let renders = 0;
      const harness = setup(() => {
        renders += 1;
        const list = useSpotBalanceList(USER, ACTIVE_MARKET_DATA_DEMAND);
        return { list, markPx: useSpotBalanceMarkPx(list.balances, ACTIVE_MARKET_DATA_DEMAND) };
      });
      return { ...harness, renderCount: () => renders };
    }

    it("交出持仓所在 USDC 市场的 markPx，口径同 useSpotMarkPx", async () => {
      const { result, subscriptionClient } = setupHeld();
      await waitFor(() => expect(result.current.list.balances.length).toBe(1));
      expect(result.current.markPx(result.current.list.balances[0]!)).toBeNull();

      act(() => subscriptionClient.push("spotAssetCtxs", undefined, [ctx(WS_COIN, "32.55")]));
      await waitFor(() =>
        expect(result.current.markPx(result.current.list.balances[0]!)).toBe("32.55"),
      );
    });

    it("只有非持仓市场推帧：不重渲、lookup 身份不变", async () => {
      const { result, subscriptionClient, renderCount } = setupHeld();
      await waitFor(() => expect(result.current.list.balances.length).toBe(1));
      act(() =>
        subscriptionClient.push("spotAssetCtxs", undefined, [
          ctx(WS_COIN, "32.55"),
          ctx(OTHER_WS_COIN, "0.1"),
        ]),
      );
      await waitFor(() =>
        expect(result.current.markPx(result.current.list.balances[0]!)).toBe("32.55"),
      );
      const lookup = result.current.markPx;
      const rendersBefore = renderCount();

      act(() =>
        subscriptionClient.push("spotAssetCtxs", undefined, [
          ctx(WS_COIN, "32.55"),
          ctx(OTHER_WS_COIN, "0.2"),
        ]),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(renderCount()).toBe(rendersBefore);
      expect(result.current.markPx).toBe(lookup);
    });

    it("持仓 markPx 变了才换 lookup", async () => {
      const { result, subscriptionClient } = setupHeld();
      await waitFor(() => expect(result.current.list.balances.length).toBe(1));
      act(() => subscriptionClient.push("spotAssetCtxs", undefined, [ctx(WS_COIN, "32.55")]));
      await waitFor(() =>
        expect(result.current.markPx(result.current.list.balances[0]!)).toBe("32.55"),
      );
      const lookup = result.current.markPx;

      act(() => subscriptionClient.push("spotAssetCtxs", undefined, [ctx(WS_COIN, "33")]));
      await waitFor(() => expect(result.current.markPx).not.toBe(lookup));
      expect(result.current.markPx(result.current.list.balances[0]!)).toBe("33");
    });
  });

  it("透出 spotState 推送流的 freshness：WS 帧到达为 fresh，订阅被丢弃当场转 stale", async () => {
    const { result, subscriptionClient } = setup(() =>
      useSpotBalanceList(USER, ACTIVE_MARKET_DATA_DEMAND),
    );
    await waitFor(() => expect(result.current.balances.length).toBe(1));

    act(() =>
      subscriptionClient.push(
        "spotState",
        { user: USER },
        {
          user: USER,
          spotState: {
            balances: [{ coin: "HYPE", token: 1, total: "3.5", hold: "0", entryNtl: "181.91" }],
          },
        },
      ),
    );
    await waitFor(() => expect(result.current.balances[0]?.total.toFixed()).toBe("3.5"));
    expect(result.current.freshness).toBe("fresh");

    // 重连后重订超时：SDK 丢弃已确认订阅，transport 当场判 stale（ADR-0324）。
    act(() =>
      subscriptionClient.failConfirmed(
        "spotState",
        { user: USER },
        new WebSocketRequestError("Request timed out after 10000 ms", { request: {} }),
      ),
    );
    await waitFor(() => expect(result.current.freshness).toBe("stale"));
  });
});
