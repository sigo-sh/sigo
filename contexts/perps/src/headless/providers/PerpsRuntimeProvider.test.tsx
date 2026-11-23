// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { HyperliquidTransport } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { PerpsRuntimeProvider } from "./PerpsRuntimeProvider";
import { usePerpsRuntime } from "./perpsRuntimeSlot";

describe("PerpsRuntimeProvider", () => {
  it("向 Published hooks 提供测试注入的 deterministic runtime", () => {
    const subscriptionClient = new FakeSubscriptionClient();
    const transport = new HyperliquidTransport();
    const deps = {
      infoClient: {} as InfoClient,
      ...subscriptionClient.realtime(transport),
      network: "mainnet" as const,
      orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
      isOnline: () => true,
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
    );

    const { result } = renderHook(() => usePerpsRuntime(), { wrapper });
    result.current.sub.subscribeAllMids(() => undefined);

    expect(subscriptionClient.opened).toEqual(["allMids"]);
  });
});
