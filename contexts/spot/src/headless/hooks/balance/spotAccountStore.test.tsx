// @vitest-environment jsdom
/**
 * spot 余额帧 的订阅不随展示需求翻转（SIGLA-1444，ADR-0115）：被盖满屏 sheet 遮住只停展示，
 * 不改数据需求——feed 无宽限期，数据持有一旦随 display 一起 cleanup，WS 当场退订重订。
 */
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  DATA_ONLY_MARKET_DATA_DEMAND,
  type Address,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { SpotRuntimeProvider } from "../../providers/SpotRuntimeProvider";
import { useSpotAccountStore } from "./spotAccountStore";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;

function makeWrapper(subscriptionClient: FakeSubscriptionClient) {
  const infoClient = {
    spotMetaAndAssetCtxs: () => Promise.resolve([{ universe: [], tokens: [] }, []]),
    spotClearinghouseState: vi.fn(() => Promise.resolve({ balances: [] })),
  } as unknown as InfoClient;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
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
  };
}

describe("useSpotAccountStore 展示需求翻转", () => {
  it("ACTIVE → DATA_ONLY → ACTIVE 不退订重订 WS", async () => {
    const subscriptionClient = new FakeSubscriptionClient();
    const { rerender } = renderHook(
      ({ demand }: { demand: MarketDataDemand }) =>
        ((demand) => useSpotAccountStore(USER, demand))(demand),
      {
        wrapper: makeWrapper(subscriptionClient),
        initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND },
      },
    );
    await waitFor(() => expect(subscriptionClient.opened).toHaveLength(1));

    rerender({ demand: DATA_ONLY_MARKET_DATA_DEMAND });
    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    await act(async () => {
      await Promise.resolve();
    });

    expect(subscriptionClient.closed).toEqual([]);
    expect(subscriptionClient.opened).toHaveLength(1);
  });
});
