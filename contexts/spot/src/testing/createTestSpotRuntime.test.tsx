// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { SpotMarket } from "../domain/entities/SpotMarket";
import { useSpotBalanceList } from "../headless/hooks/balance/useSpotBalanceList";
import { useSpotTicker } from "../headless/hooks/market-data/useSpotAssetCtx";
import { useSpotMarkets } from "../headless/hooks/market-data/useSpotMarkets";
import { spotRuntimeSlot } from "../headless/providers/spotRuntimeSlot";
import { createTestSpotRuntime, type TestSpotRuntimeOptions } from "./createTestSpotRuntime";

const USER = asAddress("0x1111111111111111111111111111111111111111");
const HYPE = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: true,
  baseDisplayName: "HYPE",
});

function wrapperFor(options: TestSpotRuntimeOptions) {
  const runtime = createTestSpotRuntime(options);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { readonly children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(spotRuntimeSlot, runtime),
          ]}
        >
          {children}
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    );
  };
}

afterEach(cleanup);

describe("createTestSpotRuntime", () => {
  it("markets 摆设经真 useSpotMarkets 投影成实体（显示名保留）", async () => {
    const { result } = renderHook(() => useSpotMarkets(ACTIVE_MARKET_DATA_DEMAND), {
      wrapper: wrapperFor({ markets: [HYPE] }),
    });
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.markets.map((m) => [m.wsCoin, m.displayName])).toEqual([
      ["@107", "HYPE/USDC"],
    ]);
  });

  it("marketsError → isError", async () => {
    const { result } = renderHook(() => useSpotMarkets(ACTIVE_MARKET_DATA_DEMAND), {
      wrapper: wrapperFor({ marketsError: new Error("down") }),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it("balances 摆设经账户 feed 的 HTTP 首拉落到 useSpotBalanceList", async () => {
    const { result } = renderHook(() => useSpotBalanceList(USER, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper: wrapperFor({
        balances: [{ coin: "HYPE", token: 150, total: "2", hold: "0", entryNtl: "40" }],
      }),
    });
    await waitFor(() => expect(result.current.balances).toHaveLength(1));
    expect(result.current.balances[0]?.total.toFixed()).toBe("2");
  });

  it("assetCtxs 摆设在订阅建立后推首帧，useSpotTicker 得到 ticker", async () => {
    const { result } = renderHook(() => useSpotTicker(HYPE, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper: wrapperFor({
        assetCtxs: [
          {
            coin: "@107",
            markPx: "20",
            midPx: "20.1",
            prevDayPx: "19",
            dayNtlVlm: "1000",
            circulatingSupply: "100",
          },
        ],
      }),
    });
    await waitFor(() => expect(result.current?.markPx.toFixed()).toBe("20"));
  });
});
