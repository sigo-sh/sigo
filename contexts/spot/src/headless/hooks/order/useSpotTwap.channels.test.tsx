// @vitest-environment jsdom
/**
 * 单 channel 的现货 TWAP WS 桥：History / Fill History 各订各的，宿主按子表门控时
 * 停在哪张才开哪条，另一条不开；addr 置空即退订。
 */
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { type Address } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { SpotRuntimeProvider } from "../../providers/SpotRuntimeProvider";
import { useSpotTwapHistoryStream, useSpotTwapSliceFillsStream } from "./useSpotTwap";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;

function makeHarness() {
  const subscriptionClient = new FakeSubscriptionClient();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const deps = {
    infoClient: {} as InfoClient,
    ...subscriptionClient.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <SpotRuntimeProvider deps={deps}>{children}</SpotRuntimeProvider>
    </QueryClientProvider>
  );
  return { subscriptionClient, queryClient, wrapper };
}

describe("单 channel 的现货 TWAP WS 桥", () => {
  it("History 桥只开 userTwapHistory，帧写进 History cache", async () => {
    const { subscriptionClient, queryClient, wrapper } = makeHarness();
    renderHook(() => useSpotTwapHistoryStream(USER), { wrapper });

    await waitFor(() =>
      expect(subscriptionClient.activeKeys()).toEqual([`userTwapHistory:${USER}`]),
    );
    act(() =>
      subscriptionClient.push("userTwapHistory", { user: USER }, { history: [], isSnapshot: true }),
    );
    expect(
      queryClient.getQueriesData({ queryKey: ["spot", "twapHistory", USER] }).map(([, d]) => d),
    ).toEqual([[]]);
  });

  it("Fill History 桥只开 userTwapSliceFills，帧写进 Fill cache", async () => {
    const { subscriptionClient, queryClient, wrapper } = makeHarness();
    renderHook(() => useSpotTwapSliceFillsStream(USER), { wrapper });

    await waitFor(() =>
      expect(subscriptionClient.activeKeys()).toEqual([`userTwapSliceFills:${USER}`]),
    );
    act(() =>
      subscriptionClient.push(
        "userTwapSliceFills",
        { user: USER },
        { twapSliceFills: [], isSnapshot: true },
      ),
    );
    expect(
      queryClient.getQueriesData({ queryKey: ["spot", "twapSliceFills", USER] }).map(([, d]) => d),
    ).toEqual([[]]);
  });

  it("addr 置空：不开订阅，已开的退订", async () => {
    const { subscriptionClient, wrapper } = makeHarness();
    const { rerender } = renderHook(
      ({ addr }: { readonly addr: Address | undefined }) => useSpotTwapHistoryStream(addr),
      { wrapper, initialProps: { addr: USER as Address | undefined } },
    );
    await waitFor(() => expect(subscriptionClient.activeKeys()).toHaveLength(1));

    rerender({ addr: undefined });

    await waitFor(() => expect(subscriptionClient.activeKeys()).toEqual([]));
  });
});
