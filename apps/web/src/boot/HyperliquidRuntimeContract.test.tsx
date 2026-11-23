// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { InfoClient, SubscriptionClient } from "@nktkas/hyperliquid";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  OutcomeRuntimeProvider,
  useOutcomeCandleFeed,
  type OutcomeRuntimeDeps,
} from "@sigla/outcome";
import { PerpsRuntimeProvider, usePerpsCandleFeed, type PerpsRuntimeDeps } from "@sigla/perps";
import {
  createHlRawBookSource,
  HyperliquidTransport,
  type HlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel";
import { SpotRuntimeProvider, useSpotCandleFeed, type SpotRuntimeDeps } from "@sigla/spot";

describe("HL runtime composition contract", () => {
  it("fans out one wire subscription across Perps, Spot, and Outcome runtimes", async () => {
    const unsubscribe = vi.fn((): Promise<void> => Promise.resolve());
    const candle = vi.fn(() => Promise.resolve({ unsubscribe }));
    const subscriptionClient = { candle } as unknown as SubscriptionClient;
    const infoClient = {} as InfoClient;
    const transport = new HyperliquidTransport();
    const orderBookPreferences: HlBookGroupingPreferenceStore = {
      loadGrouping: () => Promise.resolve(null),
      saveGrouping: () => Promise.resolve(),
    };
    const deps = {
      infoClient,
      subscriptionClient,
      transport,
      rawBookSource: createHlRawBookSource({ client: subscriptionClient, transport }),
      network: "testnet" as const,
      orderBookPreferences,
      isOnline: () => true,
    } satisfies PerpsRuntimeDeps & SpotRuntimeDeps & OutcomeRuntimeDeps;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <PerpsRuntimeProvider deps={deps}>
        <SpotRuntimeProvider deps={deps}>
          <OutcomeRuntimeProvider deps={deps}>{children}</OutcomeRuntimeProvider>
        </SpotRuntimeProvider>
      </PerpsRuntimeProvider>
    );
    const { result } = renderHook(
      () => ({
        outcome: useOutcomeCandleFeed(),
        perps: usePerpsCandleFeed(),
        spot: useSpotCandleFeed(),
      }),
      { wrapper },
    );

    let releases: Array<() => void> = [];
    act(() => {
      releases = [
        result.current.perps.subscribeCandles("ETH", "1m", vi.fn()),
        result.current.spot.subscribeCandles("ETH", "1m", vi.fn()),
        result.current.outcome.subscribeCandles("ETH", "1m", vi.fn()),
      ];
    });
    await Promise.resolve();
    expect(candle).toHaveBeenCalledTimes(1);

    releases[0]?.();
    releases[1]?.();
    expect(unsubscribe).not.toHaveBeenCalled();
    releases[2]?.();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
