// @vitest-environment jsdom
/**
 * 空 coin 不发线上订阅（SIGLA-69 回归，线格式层断言）。
 *
 * 与同目录 `useAssetCtx.test.tsx` 的分工：那条 fake 掉 feed 的下游 repo、断言「feed 没被
 * retain」；本条按 ADR-0051 把 hook → CoinFeed → PerpsSubscriptionRepository → **真**
 * HyperliquidTransport → SDK client 串起来，断言 **SDK 侧一个 channel 都没开**——即
 * `{"type":"activeAssetCtx","coin":""}` 这一帧根本没上线。壳里 `market?.coin ?? ""`
 * 在 market 未解析那一帧会把空串当真 coin 传进来，HL 判无效直接拒。
 */
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, HyperliquidTransport } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { useAssetCtx, useMarkPrice } from "./useAssetCtx";

function makeHarness() {
  const subscriptionClient = new FakeSubscriptionClient();
  const deps = {
    infoClient: {} as InfoClient,
    ...subscriptionClient.realtime(),
    network: "mainnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
  );
  return { subscriptionClient, wrapper };
}

describe("空 coin 不发 activeAssetCtx 订阅", () => {
  it('useMarkPrice("", ACTIVE_MARKET_DATA_DEMAND) 不向 SDK 开任何 channel', () => {
    const { subscriptionClient, wrapper } = makeHarness();
    renderHook(() => useMarkPrice("", ACTIVE_MARKET_DATA_DEMAND), { wrapper });
    expect(subscriptionClient.opened).toEqual([]);
  });

  it('useAssetCtx("", ACTIVE_MARKET_DATA_DEMAND) 不向 SDK 开任何 channel', () => {
    const { subscriptionClient, wrapper } = makeHarness();
    renderHook(() => useAssetCtx("", ACTIVE_MARKET_DATA_DEMAND), { wrapper });
    expect(subscriptionClient.opened).toEqual([]);
  });

  it("对照组：真 coin 照常开 activeAssetCtx:<coin>", () => {
    const { subscriptionClient, wrapper } = makeHarness();
    renderHook(() => useMarkPrice("ETH", ACTIVE_MARKET_DATA_DEMAND), { wrapper });
    expect(subscriptionClient.opened).toEqual(["activeAssetCtx:ETH"]);
  });
});
