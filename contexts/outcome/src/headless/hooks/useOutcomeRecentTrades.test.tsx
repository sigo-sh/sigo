// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { OutcomeRuntimeProvider } from "../providers/OutcomeRuntimeProvider";
import { useOutcomeRecentTrades } from "./useOutcomeRecentTrades";

function createHarness() {
  const subscriptionClient = new FakeSubscriptionClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <OutcomeRuntimeProvider
      deps={{
        infoClient: {} as InfoClient,
        ...subscriptionClient.realtime(),
        network: "testnet",
        orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
        isOnline: () => true,
      }}
    >
      {children}
    </OutcomeRuntimeProvider>
  );
  return { subscriptionClient, wrapper };
}

describe("useOutcomeRecentTrades", () => {
  it("相同 transaction hash 的成交仍逐行缓存，且保持最新在前", async () => {
    const { subscriptionClient, wrapper } = createHarness();
    const { result } = renderHook(() => useOutcomeRecentTrades("#100"), { wrapper });

    await waitFor(() => expect(subscriptionClient.opened).toEqual(["trades:#100"]));
    act(() => {
      subscriptionClient.push("trades", { coin: "#100" }, [
        { coin: "#100", px: "0.4", sz: "1", side: "B", hash: "0xshared", time: 1 },
        { coin: "#100", px: "0.5", sz: "2", side: "A", hash: "0xshared", time: 2 },
      ]);
    });

    await waitFor(() => expect(result.current).toHaveLength(2));
    expect(result.current.map((trade) => trade.hash)).toEqual(["0xshared", "0xshared"]);
    expect(result.current.map((trade) => trade.px)).toEqual(["0.5", "0.4"]);
  });
});
